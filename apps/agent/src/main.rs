#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod api;
mod apps;
mod devices;
mod event_loop;
mod host_layers;
mod hud;
mod input;
mod layers;
mod login;
mod protocol_generated;
mod sites;
mod report;
mod tray;
#[cfg(target_os = "linux")]
mod x11_input;

use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    sync::{Arc, mpsc::{Receiver, SyncSender, channel, sync_channel}},
};
use std::time::Instant;

use anyhow::{Context, Result};
use directories::BaseDirs;
use tracing::{Level, error, warn};
use tracing_subscriber::{filter::Targets, fmt::writer::MakeWriterExt, prelude::*};

use devices::{Config, Watch};
use input::TextInput;
use layers::Layers;
const APP_NAME: &str = env!("CARGO_PKG_NAME");
const LEGACY_NAME: &str = "text-slots-helper";
const HELP: &str = concat!("Usage: ", env!("CARGO_PKG_NAME"), " [--headless | --print | --hud-demo]\n\
    No arguments: run in the system tray and type received text.\n\
    --headless: type received text without a tray.\n\
    --print: print received text to stdout without typing or starting a tray.\n\
    --hud-demo: cycle a sample layer overlay without a keyboard or typing.");

type Notify = Arc<dyn Fn(Event) + Send + Sync>;

enum Event {
    Input,
    ForegroundChanged,
    AppsChanged,
    AskSite(String),
    TrustChanged,
    RulesChanged,
    KeyboardLayersChanged,
    HudLayer(hud::Notice),
    HudChanged,
    RefreshApps(tokio::sync::oneshot::Sender<()>),
    Connected(usize),
    Menu(tray_icon::menu::MenuEvent),
    Quit,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Tray,
    Headless,
    Print,
    HudDemo,
}

fn attach_console() {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};
        // SAFETY: This only attaches to our parent's console, if one exists.
        unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
    }
}

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let first = args.next();
    let extra = args.next().is_some();
    if first.is_some() {
        attach_console();
    }
    let mode = match (first.as_deref().and_then(|arg| arg.to_str()), extra) {
        (None, false) if first.is_none() => Mode::Tray,
        (Some("--headless"), false) => Mode::Headless,
        (Some("--print"), false) => Mode::Print,
        (Some("--hud-demo"), false) => Mode::HudDemo,
        (Some("--help" | "-h"), false) => {
            println!("{HELP}");
            return ExitCode::SUCCESS;
        }
        _ => {
            eprintln!("{HELP}");
            return ExitCode::from(2);
        }
    };

    match run(mode) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            error!(error = %format_args!("{err:#}"), "helper stopped");
            if !tracing::enabled!(tracing::Level::ERROR) {
                eprintln!("{APP_NAME}: {err:#}");
            }
            ExitCode::FAILURE
        }
    }
}

fn migrate_config(root: &Path) -> Result<PathBuf> {
    use io::ErrorKind::{AlreadyExists, NotFound};

    let dir = root.join(APP_NAME);
    let destination = dir.join("config.toml");
    if dir.try_exists()? {
        return Ok(destination);
    }
    let mut source = match fs::File::open(root.join(LEGACY_NAME).join("config.toml")) {
        Ok(file) => file,
        Err(err) if err.kind() == NotFound => return Ok(destination),
        Err(err) => return Err(err.into()),
    };
    let mut temp = tempfile::NamedTempFile::new_in(root)?;
    io::copy(&mut source, &mut temp)?;
    temp.as_file().sync_all()?;
    match fs::create_dir(&dir) {
        Ok(()) => {
            if let Err(err) = temp.persist_noclobber(&destination)
                && err.error.kind() != AlreadyExists
            {
                let _ = fs::remove_dir(&dir);
                return Err(err.error.into());
            }
        }
        Err(err) if err.kind() == AlreadyExists => {}
        Err(err) => return Err(err.into()),
    }
    Ok(destination)
}

#[cfg(test)]
mod migration_tests {
    use super::*;

    #[test]
    fn copies_legacy_config_once_without_modifying_the_source() -> Result<()> {
        let root = tempfile::tempdir()?;
        let old = root.path().join(LEGACY_NAME);
        fs::create_dir(&old)?;
        let legacy = old.join("config.toml");
        let original = "# saved settings\nallowed_origins = [\"https://example.com\"]\napp_rules_revision = 4\n\
            [[app_layers]]\napp = \"editor\"\nname = \"Editor\"\nlayer = 2\n";
        fs::write(&legacy, original)?;
        let new = migrate_config(root.path())?;
        assert_eq!(fs::read_to_string(&new)?, original);
        let config = Config::read(&new)?;
        assert_eq!(config.allowed_origins, ["https://example.com"]);
        assert_eq!(config.app_layers[0].layer, 2);
        assert_eq!(config.app_rules_revision, 4);
        fs::write(&new, "api_port = 47510\n")?;
        assert_eq!(migrate_config(root.path())?, new);
        assert_eq!(fs::read_to_string(&new)?, "api_port = 47510\n");
        assert_eq!(fs::read_to_string(legacy)?, original);
        Ok(())
    }

    #[test]
    fn an_existing_empty_new_directory_is_not_migrated() -> Result<()> {
        let root = tempfile::tempdir()?;
        let old = root.path().join(LEGACY_NAME);
        fs::create_dir(&old)?;
        fs::write(old.join("config.toml"), "api_port = 47510\n")?;
        fs::create_dir(root.path().join(APP_NAME))?;
        assert!(!migrate_config(root.path())?.try_exists()?);
        Ok(())
    }
}

fn run(mode: Mode) -> Result<()> {
    let dirs = BaseDirs::new().context("cannot locate platform directories")?;
    let config_path = migrate_config(dirs.config_dir()).context("migrating the previous helper config")?;
    let log_dir: PathBuf = if cfg!(target_os = "macos") {
        dirs.home_dir().join("Library/Logs").join(APP_NAME)
    } else {
        dirs.state_dir()
            .unwrap_or_else(|| dirs.data_local_dir())
            .join(APP_NAME)
            .join("logs")
    };
    fs::create_dir_all(&log_dir).context("creating the log directory")?;
    let appender = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix(APP_NAME)
        .filename_suffix("log")
        .max_log_files(7)
        .build(&log_dir)
        .context("opening the log")?;
    let log = tracing_subscriber::fmt::layer().with_ansi(false);
    let subscriber = tracing_subscriber::registry()
        .with(Targets::new().with_target(module_path!(), Level::INFO));
    if mode == Mode::Tray {
        subscriber
            .with(log.with_writer(appender))
            .try_init()
            .context("installing the log subscriber")?;
    } else {
        subscriber
            .with(log.with_writer(appender.and(io::stderr)))
            .try_init()
            .context("installing the log subscriber")?;
    }

    let mut config = devices::Config::read(&config_path)?;
    if !matches!(mode, Mode::Print | Mode::HudDemo)
        && let Err(err) = login::migrate()
    {
        warn!(error = %format_args!("{err:#}"), "could not migrate Start at login");
    }
    if mode == Mode::Print {
        let (text_tx, text_rx) = sync_channel(64);
        return run_print(config, text_tx, text_rx);
    }
    let layout_path = config_path.with_file_name("hud-layouts");
    let layers = Arc::new(layers::Layers::new(config_path, std::mem::take(&mut config.app_layers), config.app_rules_revision));
    let hud = Arc::new(hud::Store::open(layout_path, std::mem::take(&mut config.hud), Arc::clone(&layers)));
    if mode == Mode::HudDemo {
        let build = move |_| Ok(hud::Demo::new(hud));
        #[cfg(not(target_os = "linux"))]
        return event_loop::native(build);
        #[cfg(target_os = "linux")]
        return event_loop::channel(build);
    }
    if env::var_os("TEXT_SLOTS_TRACE_LAYERS").is_some_and(|v| v == "1")
    {
        let (tx, rx) = channel::<layers::LayerChange>();
        std::thread::Builder::new().name("mock-layer-writer".into()).spawn(move || {
            while let Ok(change) = rx.recv() {
                let _ = host_layers::dispatch(change, change.layer, None, true);
            }
        }).context("starting the mock layer writer")?;
        layers.trace(tx);
    }
    let (text_tx, text_rx) = sync_channel(64);
    match mode {
        Mode::Tray => tray::run(config, layers, hud, log_dir, text_tx, text_rx),
        Mode::Headless => {
            let build = move |notify| Headless::new(config, layers, hud, text_tx, text_rx, notify);
            #[cfg(target_os = "macos")]
            return event_loop::native(build);
            #[cfg(not(target_os = "macos"))]
            event_loop::channel(build)
        }
        Mode::Print | Mode::HudDemo => unreachable!("handled before starting the helper"),
    }
}

struct Headless {
    _api: api::Server,
    _watch: Watch,
    apps: apps::Watcher,
    input: TextInput,
    texts: Receiver<String>,
}

impl Headless {
    fn new(mut config: Config, layers: Arc<Layers>, hud: Arc<hud::Store>, text_tx: SyncSender<String>, texts: Receiver<String>, notify: Notify) -> Result<Self> {
        let apps = apps::Watcher::new(Arc::clone(&layers), Arc::clone(&notify));
        let api = api::Server::start(config.api_port, std::mem::take(&mut config.allowed_origins), Arc::clone(&layers), hud, Arc::clone(&notify))?;
        let input = TextInput::new(&config);
        let watch = Watch::start(config, Some(layers), text_tx, move |event| notify(event))?;
        Ok(Self { _api: api, _watch: watch, apps, input, texts })
    }
}

impl event_loop::App for Headless {
    fn tick(&mut self) -> Instant {
        self.apps.tick()
    }

    fn event(&mut self, event: Event) -> bool {
        match event {
            Event::Input => {
                if let Ok(text) = self.texts.try_recv() {
                    self.input.type_text(&text);
                }
            }
            Event::AppsChanged => self.apps.apps_changed(),
            Event::AskSite(origin) => self._api.sites.prompt(origin),
            Event::RefreshApps(done) => {
                self.apps.refresh_apps();
                let _ = done.send(());
            }
            _ => {}
        }
        true
    }
}

fn run_print(config: Config, text_tx: SyncSender<String>, texts: Receiver<String>) -> Result<()> {
    let (tx, events) = channel();
    let notify: Notify = Arc::new(move |event| { let _ = tx.send(event); });
    event_loop::install_shutdown(&notify)?;
    let _watch = Watch::start(config, None, text_tx, move |event| notify(event))?;
    loop {
        match events.recv().context("HID event channel closed")? {
            Event::Quit => return Ok(()),
            Event::Input => {
                let text = texts.try_recv().context("missing queued HID text")?;
                let mut stdout = io::stdout().lock();
                if let Err(err) = writeln!(stdout, "{text}").and_then(|()| stdout.flush()) {
                    if err.kind() == io::ErrorKind::BrokenPipe {
                        return Ok(());
                    }
                    return Err(err).context("printing received text");
                }
            }
            _ => {}
        }
    }
}
