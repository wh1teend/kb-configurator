use std::{
    collections::{BTreeMap, HashSet},
    ffi::{CStr, CString},
    fs, io::{self, Write},
    path::PathBuf,
    sync::{Mutex, atomic::{AtomicU64, Ordering::Relaxed}},
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use toml_edit::{ArrayOfTables, DocumentMut, Item, Table, value};

pub const NO_LAYER: u8 = 0xFF;
const MAX_RULES: usize = 256;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct App {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub app: String,
    #[serde(default)]
    pub name: String,
    pub layer: u8,
}

pub fn validate(rules: &mut [Rule]) -> Result<()> {
    ensure!(rules.len() <= MAX_RULES, "at most {MAX_RULES} rules are allowed");
    let mut seen = HashSet::with_capacity(rules.len());
    for rule in rules {
        ensure!(
            !rule.app.is_empty() && rule.app.len() <= 255 && rule.app.trim() == rule.app
                && !rule.app.chars().any(char::is_control)
                && !rule.app.contains(['/', '\\']),
            "invalid app identifier"
        );
        ensure!(rule.name.len() <= 255 && !rule.name.chars().any(char::is_control), "invalid app name");
        ensure!(rule.layer != NO_LAYER, "layer must be between 0 and 254; remove the rule for no layer");
        ensure!(seen.insert(rule.app.as_str()), "duplicate rule for app {:?}", rule.app);
        if rule.name.trim().is_empty() {
            rule.name.clone_from(&rule.app);
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Keyboard {
    pub vid: u16,
    pub pid: u16,
    pub name: String,
    pub host_layers: bool,
}

#[derive(Serialize)]
pub struct Status<'a> {
    version: &'static str,
    paused: bool,
    foreground: Option<&'a App>,
    keyboards: Vec<&'a Keyboard>,
}

struct State {
    paused: bool,
    enabled: bool,
    foreground: Option<App>,
    apps: Vec<App>,
    rules: Vec<Rule>,
    keyboards: BTreeMap<CString, Keyboard>,
}

impl State {
    fn active_layer(&self) -> Option<u8> {
        if self.paused || !self.enabled {
            return None;
        }
        let id = &self.foreground.as_ref()?.id;
        self.rules.iter().find(|rule| rule.app == *id).map(|rule| rule.layer)
    }
}

pub struct Layers {
    state: Mutex<State>,
    // An epoch distinguishes controls and later focus changes even when the requested layer is unchanged.
    desired: AtomicU64,
    config_path: PathBuf,
}

impl Layers {
    pub fn new(config_path: PathBuf, rules: Vec<Rule>) -> Self {
        Self {
            state: Mutex::new(State {
                paused: false, enabled: true, foreground: None, apps: Vec::new(), rules,
                keyboards: BTreeMap::new(),
            }),
            desired: AtomicU64::new(u64::from(NO_LAYER)),
            config_path,
        }
    }

    fn update(&self, state: &State) {
        let epoch = self.desired.load(Relaxed).wrapping_add(256) & !255;
        self.desired.store(epoch | u64::from(state.active_layer().unwrap_or(NO_LAYER)), Relaxed);
    }

    pub fn requested(&self) -> u64 { self.desired.load(Relaxed) }

    pub fn set_foreground(&self, app: Option<App>) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        if state.foreground != app {
            state.foreground = app;
            self.update(&state);
        }
    }

    pub fn set_apps(&self, apps: Vec<App>) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).apps = apps;
    }

    pub fn pause(&self, paused: bool) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        state.paused = paused;
        self.update(&state);
    }

    pub fn toggle(&self) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        state.enabled = !state.enabled;
        self.update(&state);
    }

    pub fn summary(&self) -> (String, bool) {
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let name = state.foreground.as_ref().map_or("No foreground app", |app| app.name.as_str());
        let text = match state.active_layer() {
            Some(layer) => format!("{name} — layer {layer}"),
            None => format!("{name} — no app layer"),
        };
        (text, state.enabled)
    }

    pub fn keyboard(&self, path: CString, keyboard: Keyboard) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).keyboards.insert(path, keyboard);
    }

    pub fn set_supported(&self, path: &CStr) {
        if let Some(keyboard) = self.state.lock().unwrap_or_else(|err| err.into_inner()).keyboards.get_mut(path) {
            keyboard.host_layers = true;
        }
    }

    pub fn remove_keyboard(&self, path: &CStr) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).keyboards.remove(path);
    }

    pub fn status_json(&self) -> serde_json::Result<Vec<u8>> {
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        serde_json::to_vec(&Status {
            version: env!("CARGO_PKG_VERSION"), paused: state.paused, foreground: state.foreground.as_ref(),
            keyboards: state.keyboards.values().collect(),
        })
    }

    pub fn apps_json(&self) -> serde_json::Result<Vec<u8>> {
        serde_json::to_vec(&self.state.lock().unwrap_or_else(|err| err.into_inner()).apps)
    }

    pub fn rules_json(&self) -> serde_json::Result<Vec<u8>> {
        serde_json::to_vec(&self.state.lock().unwrap_or_else(|err| err.into_inner()).rules)
    }

    pub fn save(&self, rules: Vec<Rule>) -> Result<Vec<u8>> {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let json = serde_json::to_vec(&rules)?;
        self.persist(&rules).context("saving app rules to config.toml")?;
        state.rules = rules;
        self.update(&state);
        Ok(json)
    }

    fn persist(&self, rules: &[Rule]) -> Result<()> {
        let original = match fs::read_to_string(&self.config_path) {
            Ok(content) => content,
            Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
            Err(err) => return Err(err.into()),
        };
        let mut document = original.parse::<DocumentMut>()?;
        if rules.is_empty() {
            document.remove("app_layers");
        } else {
            let mut array = ArrayOfTables::new();
            for rule in rules {
                let mut table = Table::new();
                table["app"] = value(&rule.app);
                table["name"] = value(&rule.name);
                table["layer"] = value(i64::from(rule.layer));
                array.push(table);
            }
            document["app_layers"] = Item::ArrayOfTables(array);
        }
        let parent = self.config_path.parent().context("missing config directory")?;
        fs::create_dir_all(parent)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent)?;
        write!(temp, "{document}")?;
        temp.as_file().sync_all()?;
        temp.persist(&self.config_path).map_err(|err| err.error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(app: &str, layer: u8) -> Rule {
        Rule { app: app.into(), name: String::new(), layer }
    }

    fn app(id: &str) -> Option<App> {
        Some(App { id: id.into(), name: id.into(), path: None })
    }

    #[test]
    fn follows_matching_focus_and_clears_when_paused_disabled_or_unmatched() {
        let layers = Layers::new(PathBuf::new(), vec![rule("com.example.Editor", 3)]);
        layers.set_foreground(app("com.example.Editor"));
        assert_eq!(layers.requested() as u8, 3);
        layers.pause(true);
        assert_eq!(layers.requested() as u8, NO_LAYER);
        layers.pause(false);
        assert_eq!(layers.requested() as u8, 3);
        layers.toggle();
        assert_eq!(layers.requested() as u8, NO_LAYER);
        layers.toggle();
        layers.set_foreground(app("com.example.EditorX"));
        assert_eq!(layers.requested() as u8, NO_LAYER);
    }

    #[test]
    fn rejects_duplicate_invalid_and_reserved_rules() {
        assert!(validate(&mut [rule("editor.exe", 1), rule("editor.exe", 2)]).is_err());
        assert!(validate(&mut [rule("../editor", 1)]).is_err());
        assert!(validate(&mut [rule("editor", NO_LAYER)]).is_err());
        let mut rules = [rule("editor", 0)];
        validate(&mut rules).unwrap();
        assert_eq!(rules[0].name, "editor");
    }

    #[test]
    fn replaces_only_rule_table_in_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let original = "# personal settings\napi_port = 41234\n\n[[devices]]\nvid = 0x1234\npid = 0x2234\n";
        fs::write(&path, original).unwrap();
        let layers = Layers::new(path.clone(), Vec::new());
        layers.set_foreground(app("example"));
        layers.save(vec![rule("example", 4)]).unwrap();
        assert!(fs::read_to_string(&path).unwrap().starts_with(original));
        assert_eq!(layers.requested() as u8, 4);
        layers.save(Vec::new()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap().trim_end(), original.trim_end());
        assert_eq!(layers.requested() as u8, NO_LAYER);
    }
}
