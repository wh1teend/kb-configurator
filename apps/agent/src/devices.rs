use std::{
    collections::{HashMap, HashSet},
    ffi::CString,
    fs, io,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::Relaxed},
        mpsc::{SyncSender, TrySendError},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use anyhow::{Context, Result};
use hidapi::{DeviceInfo, HidApi, HidDevice};
use serde::Deserialize;
use tracing::{debug, info, warn};

use crate::{
    Event, api,
    host_layers::{self, Catalog, Command, LayerSync, Reply},
    hud,
    layers::{self, Keyboard, LayerChange, Layers, Rule},
    protocol_generated::{HELPER_API_PORT, NO_LAYER, RAW_HID_USAGE, RAW_HID_USAGE_PAGE, REPORT_SIZE},
    report::Reports,
};

const DEFAULT_VENDOR: u16 = 0xA8F8;
const RESCAN: Duration = Duration::from_secs(2);

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    devices: Vec<ExtraDevice>,
    pub api_port: u16,
    pub allowed_origins: Vec<String>,
    pub app_layers: Vec<Rule>,
    pub app_rules_revision: u64,
    pub hud: hud::Settings,
    /// Show the current layer name next to the tray icon (macOS menu bar).
    pub tray_layer: bool,
    #[cfg(target_os = "linux")]
    pub input_backend: crate::input::Backend,
}


impl Default for Config {
    fn default() -> Self {
        Self {
            devices: Vec::new(),
            api_port: HELPER_API_PORT,
            allowed_origins: api::default_origins(),
            app_layers: Vec::new(),
            app_rules_revision: 0,
            hud: Default::default(),
            tray_layer: true,
            #[cfg(target_os = "linux")]
            input_backend: Default::default(),
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExtraDevice {
    vid: u16,
    pid: u16,
}

impl Config {
    pub fn read(path: &Path) -> Result<Self> {
        let contents = match fs::read_to_string(path) {
            Ok(contents) => contents,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(err) => return Err(err).with_context(|| format!("reading {}", path.display())),
        };
        let mut config: Self = toml::from_str(&contents)
            .with_context(|| format!("parsing {}", path.display()))?;
        layers::validate(&mut config.app_layers)
            .with_context(|| format!("validating app_layers in {}", path.display()))?;
        config.hud.validate().with_context(|| format!("validating hud in {}", path.display()))?;
        Ok(config)
    }

    fn accepts(&self, device: &DeviceInfo) -> bool {
        device.usage_page() == RAW_HID_USAGE_PAGE
            && device.usage() == RAW_HID_USAGE
            && (device.vendor_id() == DEFAULT_VENDOR
                || self.devices.iter().any(|extra| {
                    extra.vid == device.vendor_id() && extra.pid == device.product_id()
                }))
    }
}

pub struct Watch {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Watch {
    pub fn start(
        config: Config,
        layers: Option<Arc<Layers>>,
        texts: SyncSender<String>,
        notify: impl Fn(Event) + Send + Sync + 'static,
    ) -> Result<Self> {
        let api = HidApi::new().context("initializing HID access")?;
        let stop = Arc::new(AtomicBool::new(false));
        let watch_stop = Arc::clone(&stop);
        let thread = thread::Builder::new()
            .name("hid-discovery".into())
            .spawn(move || watch(api, &config, &watch_stop, texts, layers.as_ref(), Arc::new(notify)))
            .context("starting HID discovery thread")?;
        Ok(Self { stop, thread: Some(thread) })
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.thread().unpark();
            if thread.join().is_err() {
                warn!("HID discovery thread panicked");
            }
        }
    }
}

struct Reader {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

fn watch(
    mut api: HidApi,
    config: &Config,
    stop: &AtomicBool,
    texts: SyncSender<String>,
    layers: Option<&Arc<Layers>>,
    notify: Arc<impl Fn(Event) + Send + Sync + 'static>,
) {
    let mut readers: HashMap<CString, Reader> = HashMap::new();
    let mut failed = HashSet::new();
    let mut latest_count = None;
    let mut scan_error = false;
    let mut connection = 0u64;
    info!("Scanning for Text Slots keyboards every 2 seconds");
    while !stop.load(Relaxed) {
        let scanned = latest_count.is_none() || match api.refresh_devices() {
            Ok(()) => {
                scan_error = false;
                true
            }
            Err(err) => {
                if !scan_error {
                    warn!(%err, "HID rescan failed");
                    scan_error = true;
                }
                false
            }
        };
        readers.retain(|path, reader| {
            let missing = scanned && !api.device_list().any(|dev| dev.path() == path.as_c_str());
            if missing {
                reader.stop.store(true, Relaxed);
            }
            !reader.thread.is_finished()
        });
        if scanned {
            failed.retain(|path: &CString| api.device_list().any(|dev| dev.path() == path.as_c_str()));
            for device in api.device_list().filter(|dev| config.accepts(dev)) {
                if readers.contains_key(device.path()) {
                    continue;
                }
                connection = connection.wrapping_add(1);
                let new_reader = device
                    .open_device(&api)
                    .context("opening shared HID interface")
                    .and_then(|handle| {
                        let app_layers = layers.map(|layers| {
                            let name = device.product_string().map_or_else(
                                || format!("Keyboard {:04x}:{:04x}", device.vendor_id(), device.product_id()),
                                str::to_owned,
                            );
                            KeyboardRegistration {
                                layers: Arc::clone(layers),
                                path: device.path().to_owned(),
                                connection,
                                keyboard: Keyboard {
                                    vid: device.vendor_id(), pid: device.product_id(), name, host_layers: false,
                                },
                            }
                        });
                        start_reader(handle, texts.clone(), app_layers, Arc::clone(&notify))
                    });
                match new_reader {
                    Ok(reader) => {
                        failed.remove(device.path());
                        readers.insert(device.path().to_owned(), reader);
                    }
                    Err(err) if !failed.contains(device.path()) => {
                        warn!(vid = device.vendor_id(), pid = device.product_id(),
                            error = %format_args!("{err:#}"), "cannot connect to keyboard");
                        failed.insert(device.path().to_owned());
                    }
                    Err(_) => {}
                }
            }
        }
        let count = readers.values().filter(|reader| !reader.stop.load(Relaxed)).count();
        if latest_count != Some(count) {
            info!(connected_keyboards = count, "HID scan complete");
            notify(Event::Connected(count));
            latest_count = Some(count);
        }
        thread::park_timeout(RESCAN);
    }
    for reader in readers.values() {
        reader.stop.store(true, Relaxed);
    }
    for reader in readers.into_values() {
        if reader.thread.join().is_err() {
            warn!("HID reader thread panicked");
        }
    }
}

struct KeyboardRegistration {
    layers: Arc<Layers>,
    path: CString,
    connection: u64,
    keyboard: Keyboard,
}

struct ConnectedKeyboard {
    layers: Arc<Layers>,
    path: CString,
}

impl Drop for ConnectedKeyboard {
    fn drop(&mut self) {
        self.layers.remove_keyboard(&self.path);
    }
}

fn start_reader(
    device: HidDevice,
    texts: SyncSender<String>,
    app_layers: Option<KeyboardRegistration>,
    notify: Arc<impl Fn(Event) + Send + Sync + 'static>,
) -> Result<Reader> {
    let stop = Arc::new(AtomicBool::new(false));
    let reader_stop = Arc::clone(&stop);
    let thread = thread::Builder::new()
        .name("hid-reader".into())
        .spawn(move || {
            let mut reports = Reports::default();
            let mut bytes = [0; REPORT_SIZE + 1];
            let mut full = false;
            let mut event_source = None;
            let keyboard = app_layers.map(|registration| {
                event_source = Some((registration.connection, hud::Keyboard(registration.keyboard.vid, registration.keyboard.pid)));
                registration.layers.keyboard(registration.path.clone(), registration.connection, registration.keyboard);
                ConnectedKeyboard { layers: registration.layers, path: registration.path }
            });
            let mut read = |bytes: &mut [u8], timeout| {
                let size = device.read_timeout(bytes, timeout)?;
                if let Some(text) = reports.push(&bytes[..size], Instant::now()) {
                    match texts.try_send(text.to_owned()) {
                        Ok(()) => {
                            full = false;
                            notify(Event::Input);
                        }
                        Err(TrySendError::Full(_)) => {
                            if !full {
                                warn!("input queue full; dropping HID text");
                                full = true;
                            }
                        }
                        Err(TrySendError::Disconnected(_)) => {}
                    }
                }
                Ok(size)
            };
            let (mut catalog, accepts_events) = match keyboard.as_ref() {
                Some(_) => match Command::Info.exchange(&device, &mut read) {
                    Ok(Some(Reply::Supported { visible, name_max, events, .. })) => (Some(Catalog::new(visible, name_max)), events),
                    Ok(_) => (None, false),
                    Err(err) => {
                        debug!(%err, "could not probe keyboard for app layers");
                        (None, false)
                    }
                },
                None => (None, false),
            };
            let event_source = event_source.filter(|_| accepts_events);
            let publish = |event| {
                if let Some((connection, keyboard)) = event_source {
                    notify(Event::HudLayer(hud::Notice { connection, keyboard, event, at: Instant::now() }));
                }
            };
            if accepts_events && let Err(err) = Command::Events(true).write(&device) {
                debug!(%err, "could not subscribe to layer events; retrying on next poll");
            }
            let trace = std::env::var_os("TEXT_SLOTS_TRACE_LAYERS").is_some_and(|v| v == "1");
            let changes = keyboard.as_ref().zip(catalog.as_ref()).map(|(keyboard, catalog)| {
                let (tx, rx) = std::sync::mpsc::channel();
                keyboard.layers.subscribe(&keyboard.path, tx);
                if keyboard.layers.set_keyboard_layers(&keyboard.path, vec![None; usize::from(catalog.visible)]) {
                    notify(Event::KeyboardLayersChanged);
                }
                rx
            });
            let mut queued = None;
            let mut layer_sync = LayerSync::default();
            let mut pending_set: Option<(u8, Instant)> = None;
            let mut pending_get = None;
            let mut observed = None;
            let mut last_requested = None;
            let mut last_visible = catalog.as_ref().map(|catalog| catalog.visible);
            let mut next_probe = Instant::now() + RESCAN;
            let mut failed = false;
            while !reader_stop.load(Relaxed) {
                let mut change = queued.take().or_else(|| changes.as_ref()?.try_recv().ok());
                if let Some(change) = change { last_requested = Some(change.layer); }
                let visible = catalog.as_ref().map(|catalog| catalog.visible);
                if visible != last_visible && change.is_none() {
                    change = last_requested.map(|layer| LayerChange { layer, started: Instant::now(), source: "catalog" });
                }
                last_visible = visible;
                let requested = change.zip(visible).map(|(change, visible)| host_layers::for_keyboard(change.layer, visible));
                if let Some(layer) = layer_sync.next(requested, observed.take()) {
                    let change = change.unwrap_or_else(|| LayerChange {
                        layer, started: Instant::now(), source: "reconcile",
                    });
                    if let Err(err) = host_layers::dispatch(change, layer, Some(&device), trace) {
                        warn!(%err, "sending app layer failed");
                        failed = true;
                        break;
                    }
                    pending_set = Some((layer, Instant::now() + host_layers::ACK_WAIT));
                    // An earlier GET cannot describe the state after this SET.
                    pending_get = None;
                } else if catalog.is_some() && Instant::now() >= next_probe {
                    next_probe = Instant::now() + RESCAN;
                    // Firmware disables reporting on suspend even if the HID handle survives.
                    if accepts_events && let Err(err) = Command::Events(true).write(&device) {
                        debug!(%err, "layer event subscription refresh failed");
                        publish(None);
                    }
                    // Don't wait for a GET reply: new foreground SETs keep their normal priority.
                    pending_get = match Command::Get.write(&device) {
                        Ok(()) => Some(Instant::now() + host_layers::ACK_WAIT),
                        Err(err) => {
                            // A suspended keyboard may keep its HID handle but reject I/O until resume.
                            debug!(%err, "app layer probe failed; retrying on next poll");
                            None
                        }
                    };
                } else if let Some((keyboard, catalog)) = keyboard.as_ref().zip(catalog.as_mut())
                    && let Some(names) = catalog.tick(&device)
                    && keyboard.layers.set_keyboard_layers(&keyboard.path, names)
                {
                    notify(Event::KeyboardLayersChanged);
                }
                let size = match read(&mut bytes, if changes.is_some() { 0 } else { 100 }) {
                    Ok(size) => size,
                    Err(err) => {
                        info!(%err, "HID read ended; discovery will reopen the keyboard if present");
                        failed = true;
                        break;
                    }
                };
                if accepts_events && let Some(event) = hud::LayerEvent::parse(&bytes[..size]) {
                    publish(Some(event));
                }
                if let Some(catalog) = &mut catalog { catalog.record(&bytes[..size]); }
                if let Some((layer, deadline)) = pending_set {
                    if let Some(reply) = Command::Set(layer).reply(&bytes[..size]) {
                        pending_set = None;
                        if reply == Reply::Rejected && layer != NO_LAYER {
                            debug!(layer, "keyboard rejected app layer; clearing its previous app layer");
                            pending_get = None;
                            if let Err(err) = Command::Set(NO_LAYER).write(&device) {
                                warn!(%err, "clearing rejected app layer failed");
                            } else {
                                layer_sync.cleared();
                            }
                        }
                    } else if Instant::now() >= deadline {
                        warn!(layer, "keyboard did not acknowledge app layer");
                        pending_set = None;
                    }
                }
                if let Some(deadline) = pending_get {
                    if Instant::now() >= deadline {
                        pending_get = None;
                    } else if let Some(Reply::HostLayer(layer)) = Command::Get.reply(&bytes[..size]) {
                        pending_get = None;
                        observed = Some(layer);
                    }
                }
                // Wait on the command channel, never on a USB read, when a device handles app layers.
                if size == 0 && let Some(changes) = &changes {
                    queued = changes.recv_timeout(Duration::from_millis(8)).ok();
                }
            }
            if accepts_events {
                if !failed && let Err(err) = Command::Events(false).write(&device) {
                    debug!(%err, "could not unsubscribe from layer events");
                }
                publish(None);
            }
            if catalog.is_some() && !failed
                && let Err(err) = Command::Set(NO_LAYER).write(&device)
            {
                debug!(%err, "could not clear app layer on keyboard close");
            }
            drop(keyboard);
            if catalog.is_some() { notify(Event::KeyboardLayersChanged); }
        })
        .context("starting HID reader thread")?;
    Ok(Reader { stop, thread })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hexadecimal_device_ids_and_rejects_overflow() {
        let config: Config = toml::from_str("[[devices]]\nvid = 0x1209\npid = 0x1234").unwrap();
        assert_eq!(config.devices.len(), 1);
        assert_eq!((config.devices[0].vid, config.devices[0].pid), (0x1209, 0x1234));
        assert!(toml::from_str::<Config>("[[devices]]\nvid = 0x10000\npid = 0x1234").is_err());
    }
}
