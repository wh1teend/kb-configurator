use std::{
    collections::{BTreeMap, HashSet},
    ffi::{CStr, CString},
    fs, io::{self, Write},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc::Sender},
    time::Instant,
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use toml_edit::{Array, ArrayOfTables, DocumentMut, Item, Table, value};

use crate::protocol_generated::NO_LAYER;

pub const MAX_RULES: usize = 4096;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct App {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub app: String,
    #[serde(default)]
    pub name: String,
    pub layer: u8,
}

#[derive(Serialize)]
pub struct RulesSnapshot {
    pub revision: u64,
    pub rules: Vec<Rule>,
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

struct KeyboardConnection {
    keyboard: Keyboard,
    /// HID connection id from devices::watch, the one carried by hud::Notice.
    connection: u64,
    changes: Option<Sender<LayerChange>>,
    layer_names: Vec<Option<String>>,
}

#[derive(Clone, Copy)]
pub struct LayerChange {
    pub layer: u8,
    pub started: Instant,
    pub source: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status<'a> {
    version: &'static str,
    paused: bool,
    foreground: Option<&'a App>,
    keyboards: Vec<&'a Keyboard>,
    #[serde(with = "time::serde::rfc3339")]
    apps_refreshed_at: OffsetDateTime,
    rules_revision: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppsSnapshot {
    apps: Vec<App>,
    #[serde(with = "time::serde::rfc3339")]
    refreshed_at: OffsetDateTime,
}

#[derive(PartialEq, Eq)]
pub struct TrayState {
    pub app: Option<App>,
    pub assigned: Option<u8>,
    pub enabled: bool,
    pub names: Vec<String>,
}

struct State {
    paused: bool,
    enabled: bool,
    foreground: Option<App>,
    rules: Arc<RulesSnapshot>,
    keyboards: BTreeMap<CString, KeyboardConnection>,
    trace: Option<Sender<LayerChange>>,
    foreground_at: Option<Instant>,
    desired: u8,
}

impl State {
    fn active_layer(&self) -> Option<u8> {
        if self.paused || !self.enabled {
            return None;
        }
        let id = &self.foreground.as_ref()?.id;
        self.rules.rules.iter().find(|rule| rule.app == *id).map(|rule| rule.layer)
    }

    fn update(&mut self, started: Instant, source: &'static str) {
        let layer = self.active_layer().unwrap_or(NO_LAYER);
        if self.desired == layer {
            return;
        }
        self.desired = layer;
        let change = LayerChange { layer, started, source };
        if let Some(trace) = &self.trace {
            let _ = trace.send(change);
        }
        for connection in self.keyboards.values() {
            if let Some(changes) = &connection.changes {
                let _ = changes.send(change);
            }
        }
    }
}

pub struct Layers {
    state: Mutex<State>,
    apps: Mutex<AppsSnapshot>,
    save_guard: Mutex<()>,
    config_path: PathBuf,
}

impl Layers {
    pub fn new(config_path: PathBuf, rules: Vec<Rule>, revision: u64) -> Self {
        Self {
            state: Mutex::new(State {
                paused: false, enabled: true, foreground: None, rules: Arc::new(RulesSnapshot { rules, revision }),
                keyboards: BTreeMap::new(), trace: None, foreground_at: None, desired: NO_LAYER,
            }),
            apps: Mutex::new(AppsSnapshot { apps: Vec::new(), refreshed_at: OffsetDateTime::UNIX_EPOCH }),
            save_guard: Mutex::new(()),
            config_path,
        }
    }

    pub fn set_foreground(&self, app: Option<App>, at: Instant, source: &'static str) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        // A slower synchronous resync must not overwrite a newer native event.
        if state.foreground_at.is_some_and(|latest| latest > at) {
            return false;
        }
        state.foreground_at = Some(at);
        if state.foreground == app {
            return false;
        }
        state.foreground = app;
        state.update(at, source);
        true
    }

    pub fn set_apps(&self, apps: Vec<App>) {
        *self.apps.lock().unwrap_or_else(|err| err.into_inner()) = AppsSnapshot {
            apps, refreshed_at: OffsetDateTime::now_utc(),
        };
    }

    pub fn pause(&self, paused: bool) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        state.paused = paused;
        state.update(Instant::now(), "pause");
    }

    pub fn toggle(&self) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        state.enabled = !state.enabled;
        state.update(Instant::now(), "toggle");
    }

    pub fn tray_state(&self) -> TrayState {
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let app = state.foreground.clone();
        let assigned = app.as_ref().and_then(|app|
            state.rules.rules.iter().find(|rule| rule.app == app.id).map(|rule| rule.layer)
        );
        let keyboards = state.keyboards.values().filter(|entry| entry.keyboard.host_layers);
        let count = keyboards.clone().map(|entry| entry.layer_names.len()).min().unwrap_or_default();
        let names = (0..count).map(|i| {
            keyboards.clone().find_map(|entry| entry.layer_names[i].clone())
                .unwrap_or_else(|| format!("Layer {i}"))
        }).collect();
        TrayState { app, assigned, enabled: state.enabled, names }
    }

    pub fn trace(&self, changes: Sender<LayerChange>) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).trace = Some(changes);
    }

    pub fn keyboard(&self, path: CString, connection: u64, keyboard: Keyboard) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).keyboards
            .insert(path, KeyboardConnection { keyboard, connection, changes: None, layer_names: Vec::new() });
    }

    /// The name this connection's keyboard gives a layer, if it reported one.
    pub fn layer_name(&self, connection: u64, layer: u8) -> Option<String> {
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let entry = state.keyboards.values().find(|entry| entry.connection == connection)?;
        entry.layer_names.get(usize::from(layer))?.clone()
    }

    pub fn subscribe(&self, path: &CStr, changes: Sender<LayerChange>) {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let layer = state.desired;
        if let Some(connection) = state.keyboards.get_mut(path) {
            connection.keyboard.host_layers = true;
            let _ = changes.send(LayerChange { layer, started: Instant::now(), source: "connect" });
            connection.changes = Some(changes);
        }
    }

    pub fn set_keyboard_layers(&self, path: &CStr, names: Vec<Option<String>>) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let Some(entry) = state.keyboards.get_mut(path) else { return false; };
        if entry.layer_names == names { return false; }
        entry.layer_names = names;
        true
    }

    pub fn remove_keyboard(&self, path: &CStr) {
        self.state.lock().unwrap_or_else(|err| err.into_inner()).keyboards.remove(path);
    }

    pub fn status_json(&self) -> serde_json::Result<Vec<u8>> {
        let apps_refreshed_at = self.apps.lock().unwrap_or_else(|err| err.into_inner()).refreshed_at;
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        serde_json::to_vec(&Status {
            version: env!("CARGO_PKG_VERSION"), paused: state.paused, foreground: state.foreground.as_ref(),
            keyboards: state.keyboards.values().map(|entry| &entry.keyboard).collect(),
            apps_refreshed_at,
            rules_revision: state.rules.revision,
        })
    }

    pub fn apps_json(&self) -> serde_json::Result<Vec<u8>> {
        serde_json::to_vec(&*self.apps.lock().unwrap_or_else(|err| err.into_inner()))
    }

    pub fn rules(&self) -> Arc<RulesSnapshot> {
        let state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        Arc::clone(&state.rules)
    }

    pub fn save(&self, expected: u64, rules: Vec<Rule>) -> Result<(bool, Arc<RulesSnapshot>)> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        let current = self.rules();
        if current.revision != expected {
            return Ok((false, current));
        }
        Ok((true, self.save_rules(current.revision, rules)?))
    }

    pub fn assign(&self, app: &App, layer: Option<u8>) -> Result<()> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        let current = self.rules();
        let mut rules = current.rules.clone();
        let position = rules.iter().position(|rule| rule.app == app.id);
        match (position, layer) {
            (Some(index), Some(layer)) if rules[index].layer == layer => return Ok(()),
            (Some(index), Some(layer)) => rules[index].layer = layer,
            (Some(index), None) => { rules.remove(index); }
            (None, Some(layer)) => rules.push(Rule { app: app.id.clone(), name: app.name.clone(), layer }),
            (None, None) => return Ok(()),
        }
        validate(&mut rules)?;
        self.save_rules(current.revision, rules)?;
        Ok(())
    }

    pub fn save_origins(&self, origins: &[String]) -> Result<()> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        self.persist(|document| {
            let mut array = Array::new();
            for origin in origins {
                array.push(origin.as_str());
            }
            document["allowed_origins"] = value(array);
        })
    }

    pub fn save_tray_layer(&self, show: bool) -> Result<()> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        self.persist(|document| { document["tray_layer"] = value(show); })
    }

    pub fn save_hud(&self, settings: &crate::hud::Settings) -> Result<()> {
        let _save = self.save_guard.lock().unwrap_or_else(|err| err.into_inner());
        self.persist(|document| {
            let mut table = Table::new();
            table["enabled"] = value(settings.enabled);
            table["position"] = value(match settings.position {
                crate::hud::Position::Top => "top",
                crate::hud::Position::Center => "center",
                crate::hud::Position::Bottom => "bottom",
            });
            table["size"] = value(f64::from(settings.size));
            table["opacity"] = value(f64::from(settings.opacity));
            table["delayMs"] = value(i64::from(settings.delay_ms));
            let excluded = settings.excluded_layers.iter().copied().map(i64::from).collect::<Array>();
            table["excludedLayers"] = value(excluded);
            document["hud"] = Item::Table(table);
        })
    }

    fn save_rules(&self, current: u64, rules: Vec<Rule>) -> Result<Arc<RulesSnapshot>> {
        let revision = current.checked_add(1).and_then(|n| i64::try_from(n).ok())
            .context("rule revision exhausted")?;
        self.persist(|document| {
            document["app_rules_revision"] = value(revision);
            Self::write_rules(document, &rules);
        }).context("saving app rules to config.toml")?;
        let mut state = self.state.lock().unwrap_or_else(|err| err.into_inner());
        let snapshot = Arc::new(RulesSnapshot { rules, revision: revision as u64 });
        state.rules = Arc::clone(&snapshot);
        state.update(Instant::now(), "rules");
        Ok(snapshot)
    }

    fn write_rules(document: &mut DocumentMut, rules: &[Rule]) {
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
    }

    fn persist(&self, update: impl FnOnce(&mut DocumentMut)) -> Result<()> {
        let original = match fs::read_to_string(&self.config_path) {
            Ok(content) => content,
            Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
            Err(err) => return Err(err.into()),
        };
        let mut document = original.parse::<DocumentMut>()?;
        update(&mut document);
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
        Some(App { id: id.into(), name: id.into() })
    }

    #[test]
    fn app_snapshot_changes_only_when_explicitly_replaced() {
        let layers = Layers::new(PathBuf::new(), Vec::new(), 0);
        layers.set_apps(vec![app("first").unwrap()]);
        let snapshot = layers.apps_json().unwrap();
        layers.set_foreground(app("second"), Instant::now(), "notification");
        assert_eq!(layers.apps_json().unwrap(), snapshot);
        let snapshot: serde_json::Value = serde_json::from_slice(&snapshot).unwrap();
        assert_eq!(snapshot["apps"][0]["id"], "first");
        let status: serde_json::Value = serde_json::from_slice(&layers.status_json().unwrap()).unwrap();
        assert_eq!(status["appsRefreshedAt"], snapshot["refreshedAt"]);
        assert!(OffsetDateTime::parse(snapshot["refreshedAt"].as_str().unwrap(), &time::format_description::well_known::Rfc3339).is_ok());
        layers.set_apps(vec![app("second").unwrap()]);
        let updated: serde_json::Value = serde_json::from_slice(&layers.apps_json().unwrap()).unwrap();
        assert_eq!(updated["apps"][0]["id"], "second");
        let status: serde_json::Value = serde_json::from_slice(&layers.status_json().unwrap()).unwrap();
        assert_eq!(status["appsRefreshedAt"], updated["refreshedAt"]);
    }

    #[test]
    fn follows_matching_focus_and_clears_when_paused_disabled_or_unmatched() {
        let layers = Layers::new(PathBuf::new(), vec![rule("com.example.Editor", 3)], 0);
        let rx = subscribe(&layers);
        assert_eq!(rx.try_recv().unwrap().layer, NO_LAYER);
        layers.set_foreground(app("com.example.Editor"), Instant::now(), "notification");
        assert_eq!(rx.try_recv().unwrap().layer, 3);
        layers.pause(true);
        assert_eq!(rx.try_recv().unwrap().layer, NO_LAYER);
        layers.pause(false);
        assert_eq!(rx.try_recv().unwrap().layer, 3);
        layers.toggle();
        assert_eq!(rx.try_recv().unwrap().layer, NO_LAYER);
        layers.toggle();
        assert_eq!(rx.try_recv().unwrap().layer, 3);
        layers.set_foreground(app("com.example.EditorX"), Instant::now(), "notification");
        assert_eq!(rx.try_recv().unwrap().layer, NO_LAYER);
    }

    fn subscribe(layers: &Layers) -> std::sync::mpsc::Receiver<LayerChange> {
        let (tx, rx) = std::sync::mpsc::channel();
        let path = c"test keyboard";
        layers.keyboard(path.into(), 1, Keyboard { vid: 1, pid: 2, name: String::new(), host_layers: false });
        layers.subscribe(path, tx);
        rx
    }

    #[test]
    fn layer_names_belong_to_their_connection() {
        let layers = Layers::new(PathBuf::new(), Vec::new(), 0);
        let keyboard = || Keyboard { vid: 1, pid: 2, name: String::new(), host_layers: true };
        layers.keyboard(c"left".into(), 7, keyboard());
        layers.keyboard(c"right".into(), 8, keyboard());
        layers.set_keyboard_layers(c"left", vec![Some("Base".into()), Some("Nav".into())]);
        layers.set_keyboard_layers(c"right", vec![Some("Base".into()), Some("Symbols".into()), Some("Media".into())]);
        assert_eq!(layers.layer_name(7, 1).as_deref(), Some("Nav"));
        assert_eq!(layers.layer_name(8, 1).as_deref(), Some("Symbols"));
        assert_eq!(layers.layer_name(8, 2).as_deref(), Some("Media"));
        assert_eq!(layers.layer_name(7, 2), None);
        assert_eq!(layers.layer_name(9, 0), None);
        // The shared catalog for app assignment still merges and trims to the shortest keyboard.
        assert_eq!(layers.tray_state().names, ["Base", "Nav"]);
    }

    #[test]
    fn reports_different_apps_but_only_dispatches_different_layers() {
        let layers = Layers::new(PathBuf::new(), vec![rule("a", 3), rule("b", 3), rule("c", 4)], 0);
        let rx = subscribe(&layers);
        rx.try_recv().unwrap();
        let at = Instant::now();
        assert!(layers.set_foreground(app("a"), at, "notification"));
        let change = rx.try_recv().unwrap();
        assert_eq!(change.layer, 3);
        assert_eq!(change.started, at);
        assert!(layers.set_foreground(app("b"), Instant::now(), "notification"));
        assert!(!layers.set_foreground(app("b"), Instant::now(), "resync"));
        assert!(rx.try_recv().is_err());
        assert!(layers.set_foreground(app("c"), Instant::now(), "notification"));
        assert!(!layers.set_foreground(app("a"), at, "resync"));
        assert_eq!(rx.try_recv().unwrap().layer, 4);
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn rapid_changes_reach_each_keyboard_and_reconnect_uses_current_layer() {
        let layers = Layers::new(PathBuf::new(), vec![rule("a", 1), rule("b", 2)], 0);
        let first = subscribe(&layers);
        let (tx, second) = std::sync::mpsc::channel();
        let path = c"second test keyboard";
        layers.keyboard(path.into(), 2, Keyboard { vid: 1, pid: 2, name: String::new(), host_layers: false });
        layers.subscribe(path, tx);
        for id in ["a", "b", "a"] {
            assert!(layers.set_foreground(app(id), Instant::now(), "notification"));
        }
        for changes in [&first, &second] {
            assert_eq!(changes.try_iter().map(|change| change.layer).collect::<Vec<_>>(), [NO_LAYER, 1, 2, 1]);
        }
        layers.remove_keyboard(path);
        assert!(matches!(second.try_recv(), Err(std::sync::mpsc::TryRecvError::Disconnected)));
        assert_eq!(subscribe(&layers).try_recv().unwrap().layer, 1);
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
    fn concurrent_tray_and_api_writes_conflict_without_losing_tray_edit() {
        use std::{sync::Barrier, thread};

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let layers = Layers::new(path.clone(), vec![rule("initial", 1)], 0);
        let barrier = Barrier::new(2);
        let (api_saved, api_rules) = thread::scope(|scope| {
            let api = scope.spawn(|| {
                barrier.wait();
                layers.save(0, vec![rule("api", 2)]).unwrap()
            });
            barrier.wait();
            layers.assign(&app("tray").unwrap(), Some(3)).unwrap();
            api.join().unwrap()
        });
        let latest = layers.rules();
        assert!(latest.rules.iter().any(|rule| rule.app == "tray" && rule.layer == 3));
        assert_eq!(latest.revision, if api_saved { 2 } else { 1 });
        assert_eq!(api_rules.revision, 1);
        if !api_saved { assert_eq!(api_rules.rules, latest.rules); }
        let persisted = fs::read_to_string(&path).unwrap();
        let (saved, current) = layers.save(0, Vec::new()).unwrap();
        assert!(!saved);
        assert_eq!(current.rules, latest.rules);
        assert_eq!(fs::read_to_string(path).unwrap(), persisted);
    }

    #[test]
    fn replaces_only_rule_table_in_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let original = "# personal settings\napi_port = 41234\n\n[[devices]]\nvid = 0x1234\npid = 0x2234\n";
        fs::write(&path, original).unwrap();
        let layers = Layers::new(path.clone(), Vec::new(), 0);
        let rx = subscribe(&layers);
        rx.try_recv().unwrap();
        layers.set_foreground(app("example"), Instant::now(), "notification");
        assert!(layers.save(0, vec![rule("example", 4)]).unwrap().0);
        assert!(fs::read_to_string(&path).unwrap().contains("[[devices]]\nvid = 0x1234\npid = 0x2234"));
        assert_eq!(rx.try_recv().unwrap().layer, 4);
        assert!(layers.save(1, Vec::new()).unwrap().0);
        let restored = crate::devices::Config::read(&path).unwrap();
        assert!(restored.app_layers.is_empty());
        assert_eq!(restored.app_rules_revision, 2);
        assert_eq!(rx.try_recv().unwrap().layer, NO_LAYER);
    }
}
