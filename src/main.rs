#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod devices;
mod input;
mod login;
mod report;
mod tray;
#[cfg(target_os = "linux")]
mod x11_input;

use std::{
    env, fs,
    io::{self, Write},
    path::PathBuf,
    process::ExitCode,
    sync::mpsc::{channel, sync_channel},
};

use anyhow::{Context, Result, bail};
use directories::BaseDirs;
use tracing::{Level, error};
use tracing_subscriber::{filter::Targets, fmt::writer::MakeWriterExt, prelude::*};

const APP_NAME: &str = "text-slots-helper";
const HELP: &str = "Usage: text-slots-helper [--headless | --print]\n\
    No arguments: run in the system tray and type received text.\n\
    --headless: type received text without a tray.\n\
    --print: print received text to stdout without typing or starting a tray.";

enum Event {
    Input,
    Connected(usize),
    Menu(tray_icon::menu::MenuEvent),
    Quit,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Tray,
    Headless,
    Print,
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

fn run(mode: Mode) -> Result<()> {
    let dirs = BaseDirs::new().context("cannot locate platform directories")?;
    let config_path = dirs.config_dir().join(APP_NAME).join("config.toml");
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
        .with(Targets::new().with_target("text_slots_helper", Level::INFO));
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

    let config = devices::Config::read(&config_path)?;
    let (text_tx, text_rx) = sync_channel(64);
    if mode == Mode::Tray {
        return tray::run(config, log_dir, text_tx, text_rx);
    }

    let mut input = (mode == Mode::Headless).then(|| input::TextInput::new(&config));
    let (tx, rx) = channel();
    let quit = tx.clone();
    ctrlc::set_handler(move || {
        let _ = quit.send(Event::Quit);
    })
    .context("installing the shutdown handler")?;
    let _watcher = devices::Watch::start(config, text_tx, move |event| {
        let _ = tx.send(event);
    })?;

    for event in rx {
        match event {
            Event::Input => {
                let text = text_rx.try_recv().context("missing queued HID text")?;
                if let Some(input) = &mut input {
                    input.type_text(&text);
                } else {
                    let mut stdout = io::stdout().lock();
                    if let Err(err) = writeln!(stdout, "{text}").and_then(|()| stdout.flush()) {
                        if err.kind() == io::ErrorKind::BrokenPipe {
                            return Ok(());
                        }
                        return Err(err).context("printing received text");
                    }
                }
            }
            Event::Quit => return Ok(()),
            Event::Connected(_) | Event::Menu(_) => {}
        }
    }
    bail!("HID event channel closed")
}
