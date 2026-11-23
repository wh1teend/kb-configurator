use std::{
    path::PathBuf,
    sync::{Arc, mpsc::{Receiver, SyncSender}},
    time::Instant,
};

use anyhow::{Context, Result};
use tracing::warn;
use tray_icon::{
    Icon, TrayIcon, TrayIconBuilder,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuItem},
};

use crate::{
    APP_NAME, Event, Notify, api, apps,
    devices::{Config, Watch},
    event_loop,
    input::TextInput,
    layers::Layers,
    login::Login,
};

const TITLE: &str = "Text Slots";

struct Tray {
    _api: api::Server,
    _watch: Watch,
    icon: TrayIcon,
    connected: MenuItem,
    foreground: MenuItem,
    app_layers: CheckMenuItem,
    refresh_apps: MenuItem,
    pause: MenuItem,
    login_item: CheckMenuItem,
    open_log: MenuItem,
    quit: MenuItem,
    login: Option<Login>,
    log_dir: PathBuf,
    paused: bool,
    texts: Receiver<String>,
    input: TextInput,
    layers: Arc<Layers>,
    apps: apps::Watcher,
    summary: Option<(String, bool)>,
}

impl Tray {
    fn new(
        mut config: Config,
        log_dir: PathBuf,
        layers: Arc<Layers>,
        text_tx: SyncSender<String>,
        texts: Receiver<String>,
        notify: Notify,
    ) -> Result<Self> {
        let login = Login::new().and_then(|login| Ok((login.enabled()?, login)))
            .inspect_err(|err| warn!(%err, "login startup unavailable")).ok();
        let connected = MenuItem::new("0 keyboards connected", false, None);
        let foreground = MenuItem::new("No foreground app", false, None);
        let app_layers = CheckMenuItem::new("Per-app layers", true, true, None);
        let refresh_apps = MenuItem::new("Refresh app list", true, None);
        let pause = MenuItem::new("Pause", true, None);
        let login_item = CheckMenuItem::new(
            "Start at login", login.is_some(), login.as_ref().is_some_and(|(enabled, _)| *enabled), None,
        );
        let open_log = MenuItem::new("Open log folder", true, None);
        let quit = MenuItem::new("Quit", true, None);
        let menu = Menu::with_items(&[
            &connected, &foreground, &app_layers, &refresh_apps, &pause, &login_item, &open_log, &quit,
        ])?;
        let builder = TrayIconBuilder::new()
            .with_id(APP_NAME)
            .with_title(TITLE)
            .with_tooltip(TITLE)
            .with_menu(Box::new(menu));
        #[cfg(target_os = "macos")]
        let builder = builder.with_icon_templated(make_icon()?);
        #[cfg(not(target_os = "macos"))]
        let builder = builder.with_icon(make_icon()?);
        let icon = builder
            .build()
            .context("creating the system tray (use --headless if no tray is available)")?;
        let menu = Arc::clone(&notify);
        MenuEvent::set_event_handler(Some(move |event| menu(Event::Menu(event))));
        let apps = apps::Watcher::new(Arc::clone(&layers), Arc::clone(&notify));
        let api = api::Server::start(config.api_port, std::mem::take(&mut config.allowed_origins), Arc::clone(&layers), Arc::clone(&notify))?;
        let input = TextInput::new(&config);
        let watch = Watch::start(config, Some(Arc::clone(&layers)), text_tx, move |event| notify(event))?;
        Ok(Self {
            _api: api, _watch: watch, icon,
            connected, foreground, app_layers, refresh_apps, pause, login_item, open_log, quit,
            login: login.map(|(_, login)| login), log_dir, paused: false, texts, input,
            layers, apps, summary: None,
        })
    }

    fn refresh_menu(&mut self) {
        let summary = self.layers.summary();
        if self.summary.as_ref() != Some(&summary) {
            self.foreground.set_text(summary.0.replace('&', "&&"));
            self.app_layers.set_checked(summary.1);
            self.summary = Some(summary);
        }
    }

}

impl event_loop::App for Tray {
    fn tick(&mut self) -> Instant {
        let next = self.apps.tick();
        self.refresh_menu();
        next
    }

    fn event(&mut self, event: Event) -> bool {
        match event {
            Event::Quit => return false,
            Event::ForegroundChanged => self.refresh_menu(),
            Event::RefreshApps(done) => {
                self.apps.refresh_apps();
                let _ = done.send(());
            }
            Event::Input => {
                match self.texts.try_recv() {
                    Ok(text) if !self.paused => self.input.type_text(&text),
                    Ok(_) => {}
                    Err(err) => warn!(%err, "missing queued HID text"),
                }
            }
            Event::Connected(count) => {
                let noun = if count == 1 { "keyboard" } else { "keyboards" };
                let status = format!("{count} {noun} connected");
                self.connected.set_text(&status);
                if let Err(err) = self.icon.set_tooltip(Some(format!("{TITLE} — {status}"))) {
                    warn!(%err, "updating tray tooltip failed");
                }
            }
            Event::Menu(menu) if menu.id == *self.quit.id() => return false,
            Event::Menu(menu) if menu.id == *self.refresh_apps.id() => self.apps.refresh_apps(),
            Event::Menu(menu) if menu.id == *self.pause.id() => {
                self.paused = !self.paused;
                self.layers.pause(self.paused);
                self.pause.set_text(if self.paused { "Resume" } else { "Pause" });
                self.refresh_menu();
            }
            Event::Menu(menu) if menu.id == *self.app_layers.id() => {
                self.layers.toggle();
                self.refresh_menu();
            }
            Event::Menu(menu) if menu.id == *self.login_item.id() => {
                if let Some(login) = &self.login {
                    // Menu backends may toggle the check before notifying us.
                    match login.enabled() {
                        Ok(previous) => match login.set_enabled(!previous) {
                            Ok(()) => self.login_item.set_checked(!previous),
                            Err(err) => {
                                self.login_item.set_checked(previous);
                                warn!(%err, "updating login startup failed");
                            }
                        },
                        Err(err) => {
                            self.login_item.set_enabled(false);
                            warn!(%err, "cannot read login startup status");
                        }
                    }
                }
            }
            Event::Menu(menu) if menu.id == *self.open_log.id() => {
                if let Err(err) = open::that(&self.log_dir) {
                    warn!(%err, "opening log folder failed");
                }
            }
            Event::Menu(_) => {}
        }
        true
    }
}

fn make_icon() -> Result<Icon> {
    let mut rgba = Vec::with_capacity(16 * 16 * 4);
    for y in 0..16 {
        for x in 0..16 {
            let ink = ((3..=5).contains(&y) && (3..=12).contains(&x))
                || ((6..=12).contains(&y) && (7..=8).contains(&x));
            if cfg!(target_os = "macos") {
                rgba.extend_from_slice(&[0, 0, 0, if ink { 255 } else { 0 }]);
            } else {
                let color = if ink { [255, 255, 255, 255] }
                    else if (1..=14).contains(&x) && (1..=14).contains(&y) { [31, 84, 133, 255] }
                    else { [0, 0, 0, 0] };
                rgba.extend_from_slice(&color);
            }
        }
    }
    Ok(Icon::from_rgba(rgba, 16, 16)?)
}

pub fn run(config: Config, layers: Arc<Layers>, log_dir: PathBuf, text_tx: SyncSender<String>, texts: Receiver<String>) -> Result<()> {
    let build = move |notify| Tray::new(config, log_dir, layers, text_tx, texts, notify);
    #[cfg(not(target_os = "linux"))]
    return event_loop::native(build);
    #[cfg(target_os = "linux")]
    event_loop::channel(build)
}
