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
use tracing::{info, warn};

use crate::{Event, report::{REPORT_SIZE, Reports}};

const DEFAULT_VENDOR: u16 = 0xA8F8;
const USAGE_PAGE: u16 = 0xFF60;
const USAGE: u16 = 0x61;
const RESCAN: Duration = Duration::from_secs(2);

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    devices: Vec<ExtraDevice>,
    #[cfg(target_os = "linux")]
    pub input_backend: crate::input::Backend,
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
        toml::from_str(&contents).with_context(|| format!("parsing {}", path.display()))
    }

    fn accepts(&self, device: &DeviceInfo) -> bool {
        device.usage_page() == USAGE_PAGE
            && device.usage() == USAGE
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
        texts: SyncSender<String>,
        notify: impl Fn(Event) + Send + Sync + 'static,
    ) -> Result<Self> {
        let api = HidApi::new().context("initializing HID access")?;
        let stop = Arc::new(AtomicBool::new(false));
        let watch_stop = Arc::clone(&stop);
        let thread = thread::Builder::new()
            .name("hid-discovery".into())
            .spawn(move || watch(api, &config, &watch_stop, texts, Arc::new(notify)))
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
    notify: Arc<impl Fn(Event) + Send + Sync + 'static>,
) {
    let mut readers: HashMap<CString, Reader> = HashMap::new();
    let mut failed = HashSet::new();
    let mut latest_count = None;
    let mut scan_error = false;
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
                let new_reader = device
                    .open_device(&api)
                    .context("opening shared HID interface")
                    .and_then(|handle| start_reader(handle, texts.clone(), Arc::clone(&notify)));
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

fn start_reader(
    device: HidDevice,
    texts: SyncSender<String>,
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
            while !reader_stop.load(Relaxed) {
                match device.read_timeout(&mut bytes, 100) {
                    Ok(0) => {}
                    Ok(size) => {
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
                                Err(TrySendError::Disconnected(_)) => break,
                            }
                        }
                    }
                    Err(err) => {
                        info!(%err, "HID read ended; discovery will reopen the keyboard if present");
                        break;
                    }
                }
            }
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
