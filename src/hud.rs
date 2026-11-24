mod render;
mod window;

use std::{collections::{BTreeMap, HashSet}, fs, io::{self, Read, Write}, path::PathBuf, sync::{Arc, Mutex}, time::{Duration, Instant}};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use tracing::warn;

use crate::{layers::Layers, report::REPORT_SIZE};

pub const LAYOUT_MAX_BYTES: usize = 2 * 1024 * 1024;
const DISPLAY_POLL: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Position {
    Top,
    Center,
    #[default]
    Bottom,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    pub position: Position,
    pub size: f32,
    pub opacity: f32,
    pub delay_ms: u16,
    pub excluded_layers: Vec<u8>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: true, position: Position::Bottom, size: 1.0, opacity: 0.94, delay_ms: 150, excluded_layers: Vec::new() }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<()> {
        ensure!((0.5..=2.0).contains(&self.size), "size must be from 0.5 through 2");
        ensure!((0.2..=1.0).contains(&self.opacity), "opacity must be from 0.2 through 1");
        ensure!(self.delay_ms <= 2000, "delayMs must be from 0 through 2000");
        ensure!(self.excluded_layers.iter().all(|&index| index < 32), "excludedLayers must contain indexes 0 through 31");
        Ok(())
    }
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct SettingsPatch {
    pub enabled: Option<bool>,
    pub position: Option<Position>,
    size: Option<f32>,
    opacity: Option<f32>,
    delay_ms: Option<u16>,
    excluded_layers: Option<Vec<u8>>,
}

impl SettingsPatch {
    pub fn enabled(enabled: bool) -> Self { Self { enabled: Some(enabled), ..Self::default() } }

    pub fn position(position: Position) -> Self { Self { position: Some(position), ..Self::default() } }

    fn apply(self, settings: &Settings) -> Settings {
        let mut result = Settings {
            enabled: self.enabled.unwrap_or(settings.enabled),
            position: self.position.unwrap_or(settings.position),
            size: self.size.unwrap_or(settings.size),
            opacity: self.opacity.unwrap_or(settings.opacity),
            delay_ms: self.delay_ms.unwrap_or(settings.delay_ms),
            excluded_layers: self.excluded_layers.unwrap_or_else(|| settings.excluded_layers.clone()),
        };
        result.excluded_layers.sort_unstable();
        result.excluded_layers.dedup();
        result
    }
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Keyboard(pub u16, pub u16);

impl Keyboard {
    fn filename(self) -> String { format!("{:04x}-{:04x}.json", self.0, self.1) }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    pub vid: u16,
    pub pid: u16,
    pub name: String,
    pub keys: Vec<Key>,
    pub layers: Vec<Layer>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub id: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    #[serde(default)]
    pub r: f32,
    #[serde(default)]
    pub rx: f32,
    #[serde(default)]
    pub ry: f32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layer {
    pub index: u8,
    pub name: String,
    pub color: String,
    pub legends: BTreeMap<String, Legend>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Legend {
    pub label: String,
    #[serde(default)]
    pub sub: Option<String>,
}

impl Layout {
    fn id(&self) -> Keyboard { Keyboard(self.vid, self.pid) }

    pub fn validate(&self) -> Result<()> {
        let text = |value: &str, max| value.len() <= max && !value.chars().any(char::is_control);
        ensure!(self.vid != 0, "vid must be a USB vendor ID");
        ensure!(text(&self.name, 255) && !self.name.trim().is_empty(), "invalid keyboard name");
        ensure!((1..=192).contains(&self.keys.len()), "layout must contain 1–192 keys");
        ensure!((1..=32).contains(&self.layers.len()), "layout must contain 1–32 layers");
        let mut keys = HashSet::with_capacity(self.keys.len());
        for key in &self.keys {
            ensure!(text(&key.id, 128) && !key.id.is_empty() && keys.insert(key.id.as_str()), "invalid or duplicate key id");
            ensure!([key.x, key.y, key.rx, key.ry].into_iter().all(|n| (-128.0..=128.0).contains(&n))
                && (0.125..=32.0).contains(&key.w) && (0.125..=32.0).contains(&key.h)
                && (-360.0..=360.0).contains(&key.r), "invalid geometry for {}", key.id);
        }
        let mut seen = 0u32;
        for layer in &self.layers {
            ensure!(layer.index < 32 && (seen & (1 << layer.index)) == 0, "invalid or duplicate layer index");
            seen |= 1 << layer.index;
            ensure!(text(&layer.name, 128) && color(&layer.color).is_some(), "invalid layer name or color");
            for (id, legend) in &layer.legends {
                ensure!(keys.contains(id.as_str()), "legend refers to unknown key {id}");
                ensure!(text(&legend.label, 256) && legend.sub.as_ref().is_none_or(|s| text(s, 256)), "invalid legend for {id}");
            }
        }
        Ok(())
    }
}

fn color(value: &str) -> Option<[u8; 3]> {
    let hex = value.strip_prefix('#')?;
    if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    let rgb = u32::from_str_radix(hex, 16).ok()?;
    match hex.len() {
        3 => Some([((rgb >> 8) as u8 & 15) * 17, ((rgb >> 4) as u8 & 15) * 17, (rgb as u8 & 15) * 17]),
        6 => Some([(rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8]),
        _ => None,
    }
}

#[derive(Serialize)]
struct StoredLayout<'a> { vid: u16, pid: u16, name: &'a str }

#[derive(Serialize)]
struct Status<'a> { settings: &'a Settings, layouts: Vec<StoredLayout<'a>> }

pub struct Store {
    path: PathBuf,
    layers: Arc<Layers>,
    settings: Mutex<Arc<Settings>>,
    layouts: Mutex<BTreeMap<Keyboard, Arc<Layout>>>,
}

impl Store {
    pub fn open(path: PathBuf, settings: Settings, layers: Arc<Layers>) -> Self {
        let mut layouts = BTreeMap::new();
        match fs::read_dir(&path) {
            Ok(entries) => for entry in entries.flatten() {
                if entry.path().extension().is_none_or(|ext| ext != "json") { continue; }
                let result = (|| -> Result<Layout> {
                    ensure!(entry.file_type()?.is_file(), "layout entry must be a regular file");
                    let mut bytes = Vec::new();
                    fs::File::open(entry.path())?.take((LAYOUT_MAX_BYTES + 1) as u64).read_to_end(&mut bytes)?;
                    ensure!(bytes.len() <= LAYOUT_MAX_BYTES, "layout file exceeds 2 MiB");
                    let layout: Layout = serde_json::from_slice(&bytes)?;
                    layout.validate()?;
                    ensure!(entry.file_name() == layout.id().filename().as_str(), "layout name does not match VID/PID");
                    Ok(layout)
                })();
                match result {
                    Ok(layout) => { layouts.insert(layout.id(), Arc::new(layout)); }
                    Err(err) => warn!(%err, path = %entry.path().display(), "ignoring invalid stored HUD layout"),
                }
            },
            Err(err) if err.kind() != io::ErrorKind::NotFound => warn!(%err, "could not read HUD layouts"),
            Err(_) => {}
        }
        Self { path, layers, settings: Mutex::new(Arc::new(settings)), layouts: Mutex::new(layouts) }
    }

    pub fn settings(&self) -> Arc<Settings> {
        self.settings.lock().unwrap_or_else(|err| err.into_inner()).clone()
    }

    pub fn update(&self, patch: SettingsPatch) -> Result<Result<Arc<Settings>>> {
        let mut settings = self.settings.lock().unwrap_or_else(|err| err.into_inner());
        let next = patch.apply(&settings);
        if let Err(err) = next.validate() { return Ok(Err(err)); }
        if next != **settings {
            self.layers.save_hud(&next)?;
            *settings = Arc::new(next);
        }
        Ok(Ok(settings.clone()))
    }

    pub fn save(&self, layout: Layout, bytes: &[u8]) -> Result<()> {
        let id = layout.id();
        let mut layouts = self.layouts.lock().unwrap_or_else(|err| err.into_inner());
        fs::create_dir_all(&self.path)?;
        let mut file = tempfile::NamedTempFile::new_in(&self.path)?;
        file.write_all(bytes)?;
        file.as_file().sync_all()?;
        file.persist(self.path.join(id.filename())).map_err(|err| err.error)?;
        layouts.insert(id, Arc::new(layout));
        Ok(())
    }

    pub fn status_json(&self) -> serde_json::Result<Vec<u8>> {
        let settings = self.settings.lock().unwrap_or_else(|err| err.into_inner());
        let layouts = self.layouts.lock().unwrap_or_else(|err| err.into_inner());
        serde_json::to_vec(&Status { settings: &settings, layouts: layouts.values().map(|layout| StoredLayout {
            vid: layout.vid, pid: layout.pid, name: &layout.name,
        }).collect() })
    }

    fn layout(&self, id: Keyboard) -> Option<Arc<Layout>> {
        self.layouts.lock().unwrap_or_else(|err| err.into_inner()).get(&id).cloned()
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct LayerEvent { pub seq: u8, pub state: u32, pub default_state: u32, pub highest: u8 }

impl LayerEvent {
    pub fn parse(report: &[u8]) -> Option<Self> {
        if report.len() != REPORT_SIZE { return None; }
        let [0xA7, b'L', seq, a, b, c, d, e, f, g, h, highest @ 0..=31, ..] = *report else { return None; };
        Some(Self { seq, state: u32::from_le_bytes([a, b, c, d]), default_state: u32::from_le_bytes([e, f, g, h]), highest })
    }

    fn overlay(self) -> Option<u8> {
        let active = self.state & !self.default_state;
        active.checked_ilog2().map(|layer| layer as u8)
    }
}

#[derive(Clone, Copy)]
pub struct Notice {
    pub connection: u64,
    pub keyboard: Keyboard,
    pub event: Option<LayerEvent>,
    pub at: Instant,
}

struct Active { keyboard: Keyboard, layer: u8, since: Instant }

#[derive(Default)]
struct Activity(BTreeMap<u64, Active>);

impl Activity {
    fn record(&mut self, notice: Notice) {
        let Some(layer) = notice.event.and_then(LayerEvent::overlay) else {
            self.0.remove(&notice.connection);
            return;
        };
        if self.0.get(&notice.connection).is_some_and(|active| active.layer == layer) { return; }
        self.0.insert(notice.connection, Active { keyboard: notice.keyboard, layer, since: notice.at });
    }

    fn select(&self, settings: &Settings, now: Instant) -> (Option<&Active>, Option<Instant>) {
        let Some(active) = self.0.values().max_by_key(|active| active.since) else { return (None, None); };
        if !settings.enabled || settings.excluded_layers.contains(&active.layer) { return (None, None); }
        let deadline = active.since + Duration::from_millis(u64::from(settings.delay_ms));
        if now >= deadline { (Some(active), None) } else { (None, Some(deadline)) }
    }
}

pub struct Hud {
    store: Arc<Store>,
    activity: Activity,
    native: Option<window::Window>,
    renderer: Option<render::Renderer>,
    shown: Option<(Arc<Layout>, u8, Position, f32, f32, window::Monitor)>,
    poll: Option<Instant>,
    demo: Option<Arc<Layout>>,
    native_failed: bool,
}

impl Hud {
    pub fn new(store: Arc<Store>) -> Self {
        Self { store, activity: Activity::default(), native: None, renderer: None, shown: None, poll: None, demo: None, native_failed: false }
    }

    pub fn record(&mut self, notice: Notice) {
        self.activity.record(notice);
        self.poll = None;
        self.tick();
    }

    pub fn changed(&mut self) {
        self.poll = None;
        self.tick();
    }

    pub fn tick(&mut self) -> Option<Instant> {
        let now = Instant::now();
        if self.poll.is_some_and(|poll| now < poll) { return self.poll; }
        let settings = self.store.settings();
        let (active, deadline) = self.activity.select(&settings, now);
        let visible = active.and_then(|active| {
            let id = active.keyboard;
            let layout = self.demo.as_ref().filter(|layout| id == layout.id()).cloned().or_else(|| self.store.layout(id))?;
            layout.layers.iter().any(|layer| layer.index == active.layer).then_some((layout, active.layer))
        });
        let result = match visible {
            Some((layout, layer)) if !self.native_failed => self.show(layout, layer, &settings),
            _ => { self.hide(); Ok(false) }
        };
        self.poll = match result {
            Ok(true) => Some(now + DISPLAY_POLL),
            Ok(false) => deadline,
            Err(err) => {
                warn!(%err, "layer overlay unavailable");
                self.hide();
                self.native_failed = true;
                None
            }
        };
        self.poll
    }

    fn show(&mut self, layout: Arc<Layout>, index: u8, settings: &Settings) -> Result<bool> {
        if self.native.is_none() { self.native = Some(window::Window::new()?); }
        let native = self.native.as_mut().context("creating native HUD")?;
        let monitor = native.monitor()?;
        if self.shown.as_ref().is_some_and(|(old, layer, position, size, opacity, screen)|
            Arc::ptr_eq(old, &layout) && *layer == index && *position == settings.position && *size == settings.size
                && *opacity == settings.opacity && *screen == monitor
        ) { return Ok(true); }
        let layer = layout.layers.iter().find(|layer| layer.index == index).context("missing HUD layer")?;
        let renderer = self.renderer.get_or_insert_with(render::Renderer::new);
        let frame = renderer.draw(&layout, layer, settings, monitor)?;
        native.show(&frame, monitor, settings.position)?;
        self.shown = Some((layout, index, settings.position, settings.size, settings.opacity, monitor));
        Ok(true)
    }

    fn hide(&mut self) {
        if self.shown.take().is_some() && let Some(native) = &mut self.native { native.hide(); }
    }
}

pub struct Demo { hud: Hud, next: Instant, sequence: u8 }

impl Demo {
    pub fn new(store: Arc<Store>) -> Self {
        let mut hud = Hud::new(store);
        hud.demo = Some(Arc::new(render::demo_layout()));
        Self { hud, next: Instant::now(), sequence: 0 }
    }
}

impl crate::event_loop::App for Demo {
    fn tick(&mut self) -> Instant {
        let now = Instant::now();
        if now >= self.next {
            let step = usize::from(self.sequence) % 8;
            let layer = [1, 1, 1, 0, 2, 2, 2, 0][step];
            let mut packet = [0u8; REPORT_SIZE];
            packet[..3].copy_from_slice(&[0xA7, b'L', self.sequence]);
            packet[3..7].copy_from_slice(&(1u32 << layer).to_le_bytes());
            packet[7] = 1;
            packet[11] = layer;
            self.hud.record(Notice { connection: 0, keyboard: Keyboard(0xA8F8, 0xD300), event: LayerEvent::parse(&packet), at: now });
            self.sequence = self.sequence.wrapping_add(1);
            self.next = now + Duration::from_secs(1);
        }
        self.hud.tick().unwrap_or(self.next).min(self.next)
    }

    fn event(&mut self, _: crate::Event) -> bool { true }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(layer: u8) -> LayerEvent { LayerEvent { seq: 0, state: 1 << layer, default_state: 1, highest: layer } }

    #[test]
    fn decodes_l_event_little_endian_and_ignores_default_bits() {
        let mut report = [0u8; REPORT_SIZE];
        report[..12].copy_from_slice(&[0xA7, b'L', 255, 0, 0x02, 0, 0x80, 0, 0, 0, 0x80, 31]);
        let event = LayerEvent::parse(&report).unwrap();
        assert_eq!(event, LayerEvent { seq: 255, state: 0x8000_0200, default_state: 0x8000_0000, highest: 31 });
        assert_eq!(event.overlay(), Some(9));
        assert!(LayerEvent::parse(&report[..31]).is_none());
        report[11] = 32;
        assert!(LayerEvent::parse(&report).is_none());
        report[1] = b'U';
        assert!(LayerEvent::parse(&report).is_none());
    }

    #[test]
    fn waits_for_stable_layers_without_debouncing_hide_or_restarting_on_duplicates() {
        let mut activity = Activity::default();
        let settings = Settings::default();
        let now = Instant::now();
        let notice = |layer, elapsed| Notice { connection: 1, keyboard: Keyboard(1, 2), event: Some(event(layer)), at: now + Duration::from_millis(elapsed) };
        let view = |activity: &Activity, elapsed| activity.select(&settings, now + Duration::from_millis(elapsed)).0.map(|active| active.layer);
        activity.record(notice(2, 0));
        activity.record(notice(2, 100));
        assert_eq!(view(&activity, 149), None);
        assert_eq!(view(&activity, 150), Some(2));
        activity.record(notice(3, 151));
        assert_eq!(view(&activity, 151), None);
        assert_eq!(view(&activity, 301), Some(3));
        activity.record(notice(0, 302));
        assert_eq!(view(&activity, 302), None);
    }

    #[test]
    fn hides_excluded_layers_and_disconnects() {
        let mut activity = Activity::default();
        let settings = Settings { excluded_layers: vec![3], delay_ms: 0, ..Settings::default() };
        let now = Instant::now();
        let mut notice = Notice { connection: 1, keyboard: Keyboard(1, 2), event: Some(event(3)), at: now };
        activity.record(notice);
        assert!(activity.select(&settings, now).0.is_none());
        notice.event = Some(event(2));
        activity.record(notice);
        assert!(activity.select(&settings, now).0.is_some());
        notice.event = None;
        activity.record(notice);
        assert!(activity.select(&settings, now).0.is_none());
    }

    #[test]
    fn rejects_duplicate_ids_invalid_geometry_and_unknown_legends() {
        let mut layout = render::demo_layout();
        layout.validate().unwrap();
        layout.keys[0].w = f32::NAN;
        assert!(layout.validate().is_err());
        layout.keys[0].w = 1.0;
        layout.layers[0].legends.insert("bad".into(), Legend { label: "X".into(), sub: None });
        assert!(layout.validate().is_err());
        layout.layers[0].legends.remove("bad");
        layout.keys[1].id = layout.keys[0].id.clone();
        assert!(layout.validate().is_err());
    }
}
