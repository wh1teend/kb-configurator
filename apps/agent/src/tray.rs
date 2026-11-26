use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, mpsc::{Receiver, SyncSender}},
    time::Instant,
};

use anyhow::{Context, Result};
use tracing::warn;
use tray_icon::{
    Icon, TrayIcon, TrayIconBuilder,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
};

use crate::{
    APP_NAME, Event, Notify, api, apps,
    devices::{Config, Watch},
    event_loop,
    hud::{self, Position, SettingsPatch},
    input::TextInput,
    layers::{Layers, TrayState},
    login::Login,
    sites::PairingStatus,
};

struct Tray {
    _api: api::Server,
    _watch: Watch,
    icon: TrayIcon,
    connected: MenuItem,
    app_layers: CheckMenuItem,
    hud_enabled: CheckMenuItem,
    hud_positions: [(CheckMenuItem, Position); 3],
    layer_title: CheckMenuItem,
    show_layer: bool,
    /// Highest active layer per HID connection, with when it last changed; the newest one is shown.
    layers_by_connection: BTreeMap<u64, (u8, Instant)>,
    assignment: Submenu,
    choices: Vec<(CheckMenuItem, Option<u8>)>,
    trusted: Submenu,
    sites: Vec<(MenuItem, String)>,
    allow_site: MenuItem,
    pairing: Option<PairingStatus>,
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
    hud: hud::Hud,
    hud_store: Arc<hud::Store>,
    summary: Option<TrayState>,
}

impl Tray {
    fn new(
        mut config: Config,
        log_dir: PathBuf,
        layers: Arc<Layers>,
        hud_store: Arc<hud::Store>,
        text_tx: SyncSender<String>,
        texts: Receiver<String>,
        notify: Notify,
    ) -> Result<Self> {
        let login = Login::new().and_then(|login| Ok((login.enabled()?, login)))
            .inspect_err(|err| warn!(%err, "login startup unavailable")).ok();
        // Status header, then what is used day to day, then rarely touched settings in a submenu.
        let title = MenuItem::new(concat!("BastardAgent ", env!("CARGO_PKG_VERSION")), false, None);
        let connected = MenuItem::new("No keyboard connected", false, None);
        let assignment = Submenu::new("Layer for app", false);
        let app_layers = CheckMenuItem::new("Per-app layers", true, true, None);
        let hud_settings = hud_store.settings();
        let hud_menu = Submenu::new("Layer overlay", true);
        let hud_enabled = CheckMenuItem::new("Show overlay", true, hud_settings.enabled, None);
        let hud_positions = [
            ("Bottom center", Position::Bottom), ("Top center", Position::Top), ("Center", Position::Center),
        ].map(|(label, position)| (CheckMenuItem::new(label, true, hud_settings.position == position, None), position));
        hud_menu.append_items(&[&hud_enabled, &PredefinedMenuItem::separator()])?;
        for (item, _) in &hud_positions { hud_menu.append(item)?; }
        let show_layer = config.tray_layer;
        let layer_title = CheckMenuItem::new("Show layer in menu bar", true, show_layer, None);
        let pause = MenuItem::new("Pause", true, None);
        let settings = Submenu::new("Settings", true);
        let login_item = CheckMenuItem::new(
            "Start at login", login.is_some(), login.as_ref().is_some_and(|(enabled, _)| *enabled), None,
        );
        let trusted = Submenu::new("Trusted sites", false);
        let allow_site = MenuItem::new("Allow a new site…", true, None);
        let refresh_apps = MenuItem::new("Refresh app list", true, None);
        let open_log = MenuItem::new("Open log folder", true, None);
        settings.append_items(&[
            &login_item, &PredefinedMenuItem::separator(),
            &allow_site, &trusted, &PredefinedMenuItem::separator(),
            &refresh_apps, &open_log,
        ])?;
        let quit = MenuItem::new("Quit BastardAgent", true, None);
        let menu = Menu::with_items(&[
            &title, &connected, &PredefinedMenuItem::separator(),
            &assignment, &app_layers, &PredefinedMenuItem::separator(),
            &hud_menu, &layer_title, &PredefinedMenuItem::separator(),
            &pause, &settings, &PredefinedMenuItem::separator(),
            &quit,
        ])?;
        let builder = TrayIconBuilder::new()
            .with_id(APP_NAME)
            .with_tooltip(APP_NAME)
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
        let api = api::Server::start(config.api_port, std::mem::take(&mut config.allowed_origins), Arc::clone(&layers), Arc::clone(&hud_store), Arc::clone(&notify))?;
        let input = TextInput::new(&config);
        let watch = Watch::start(config, Some(Arc::clone(&layers)), text_tx, move |event| notify(event))?;
        let mut tray = Self {
            _api: api, _watch: watch, icon,
            connected, app_layers, refresh_apps, pause, login_item, open_log, quit,
            hud_enabled, hud_positions, layer_title, show_layer, layers_by_connection: BTreeMap::new(),
            hud: hud::Hud::new(Arc::clone(&hud_store)), hud_store,
            assignment, choices: Vec::new(), trusted, sites: Vec::new(),
            allow_site, pairing: None,
            login: login.map(|(_, login)| login), log_dir, paused: false, texts, input,
            layers, apps, summary: None,
        };
        tray.refresh_menu();
        tray.refresh_trusted();
        Ok(tray)
    }

    fn refresh_menu(&mut self) {
        let summary = self.layers.tray_state();
        if self.summary.as_ref() == Some(&summary) { return; }
        let name = summary.app.as_ref().map_or("No app", |app| app.name.as_str()).replace('&', "&&");
        self.app_layers.set_checked(summary.enabled);
        self.assignment.set_text(summary.app.as_ref().map_or_else(|| "Layer for app".into(), |_| format!("Layer for {name}")));
        self.assignment.set_enabled(summary.app.is_some());
        while self.assignment.remove_at(0).is_some() {}
        self.choices.clear();
        if summary.app.is_some() {
            let labels = std::iter::once((None, "None".to_owned())).chain(
                summary.names.iter().enumerate().map(|(layer, name)| (Some(layer as u8), name.replace('&', "&&")))
            );
            for (layer, label) in labels {
                let item = CheckMenuItem::new(label, true, summary.assigned == layer, None);
                match self.assignment.append(&item) {
                    Ok(()) => self.choices.push((item, layer)),
                    Err(err) => warn!(%err, "adding tray layer choice failed"),
                }
            }
        }
        self.summary = Some(summary);
    }

    fn refresh_title(&self) {
        // Name from the catalog of the connection that reported the layer, not the merged one.
        let current = self.layers_by_connection.iter().max_by_key(|(_, (_, since))| *since);
        let title = current.filter(|_| self.show_layer).map(|(&connection, &(layer, _))| {
            self.layers.layer_name(connection, layer).unwrap_or_else(|| format!("Layer {layer}"))
        });
        self.icon.set_title(title);
    }

    fn refresh_trusted(&mut self) {
        while self.trusted.remove_at(0).is_some() {}
        self.sites.clear();
        for origin in self._api.sites.allowed() {
            let item = MenuItem::new(format!("Remove {origin}"), true, None);
            match self.trusted.append(&item) {
                Ok(()) => self.sites.push((item, origin)),
                Err(err) => warn!(%err, "adding trusted site to tray failed"),
            }
        }
        self.trusted.set_enabled(!self.sites.is_empty());
    }

    fn refresh_pairing(&mut self) -> PairingStatus {
        let status = self._api.sites.pairing();
        if self.pairing != Some(status) {
            self.allow_site.set_text(match status {
                PairingStatus::Closed => "Allow a new site…",
                PairingStatus::Waiting(_) => "Waiting for a site… (cancel)",
                PairingStatus::Asking => "Confirm the site in the dialog",
            });
            self.allow_site.set_enabled(status != PairingStatus::Asking);
            self.pairing = Some(status);
        }
        status
    }

    fn refresh_hud(&mut self) {
        let settings = self.hud_store.settings();
        self.hud_enabled.set_checked(settings.enabled);
        for (item, position) in &self.hud_positions { item.set_checked(*position == settings.position); }
        self.hud.changed();
    }

    fn change_hud(&mut self, patch: SettingsPatch) {
        if let Err(err) = self.hud_store.update(patch).and_then(|result| result) {
            warn!(%err, "saving layer overlay preferences failed");
        }
        self.refresh_hud();
    }

}

impl event_loop::App for Tray {
    fn tick(&mut self) -> Instant {
        let next = self.apps.tick();
        let next = self.hud.tick().map_or(next, |hud| hud.min(next));
        if let PairingStatus::Waiting(deadline) = self.refresh_pairing() {
            next.min(deadline)
        } else {
            next
        }
    }

    fn event(&mut self, event: Event) -> bool {
        match event {
            Event::Quit => return false,
            Event::ForegroundChanged | Event::RulesChanged => self.refresh_menu(),
            Event::KeyboardLayersChanged => {
                self.refresh_menu();
                self.refresh_title();
            }
            Event::HudLayer(notice) => {
                // None ends only that connection's report (it disconnected or stopped reporting).
                let changed = match notice.event.map(|event| event.highest) {
                    Some(layer) if self.layers_by_connection.get(&notice.connection).is_some_and(|(old, _)| *old == layer) => false,
                    Some(layer) => { self.layers_by_connection.insert(notice.connection, (layer, notice.at)); true }
                    None => self.layers_by_connection.remove(&notice.connection).is_some(),
                };
                if changed { self.refresh_title(); }
                self.hud.record(notice);
            }
            Event::HudChanged => self.refresh_hud(),
            Event::AppsChanged => self.apps.apps_changed(),
            Event::TrustChanged => {
                self.refresh_pairing();
                self.refresh_trusted();
            }
            Event::AskSite(origin) => self._api.sites.prompt(origin),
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
                if count == 0 && !self.layers_by_connection.is_empty() {
                    self.layers_by_connection.clear();
                    self.refresh_title();
                }
                let status = match count {
                    0 => "No keyboard connected".to_owned(),
                    1 => "1 keyboard connected".to_owned(),
                    _ => format!("{count} keyboards connected"),
                };
                self.connected.set_text(&status);
                if let Err(err) = self.icon.set_tooltip(Some(format!("BastardAgent — {status}"))) {
                    warn!(%err, "updating tray tooltip failed");
                }
            }
            Event::Menu(menu) if menu.id == *self.quit.id() => return false,
            Event::Menu(menu) if menu.id == *self.refresh_apps.id() => self.apps.refresh_apps(),
            Event::Menu(menu) if menu.id == *self.allow_site.id() => {
                self._api.sites.toggle_pairing();
                self.refresh_pairing();
            }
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
            Event::Menu(menu) if menu.id == *self.layer_title.id() => {
                self.show_layer = !self.show_layer;
                self.layer_title.set_checked(self.show_layer);
                if let Err(err) = self.layers.save_tray_layer(self.show_layer) {
                    warn!(%err, "saving the menu bar layer preference failed");
                }
                self.refresh_title();
            }
            Event::Menu(menu) if menu.id == *self.hud_enabled.id() => {
                self.change_hud(SettingsPatch::enabled(!self.hud_store.settings().enabled));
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
            Event::Menu(menu) => {
                if let Some((_, position)) = self.hud_positions.iter().find(|(item, _)| *item.id() == menu.id) {
                    self.change_hud(SettingsPatch::position(*position));
                } else if let Some((_, layer)) = self.choices.iter().find(|(item, _)| *item.id() == menu.id)
                    && let Some(app) = self.summary.as_ref().and_then(|summary| summary.app.as_ref())
                {
                    if let Err(err) = self.layers.assign(app, *layer) {
                        warn!(%err, "saving tray rule failed");
                    }
                    // Native menu items optimistically toggle even if persistence fails.
                    self.summary = None;
                    self.refresh_menu();
                } else if let Some((_, origin)) = self.sites.iter().find(|(item, _)| *item.id() == menu.id) {
                    if let Err(err) = self._api.sites.remove(origin) {
                        warn!(%err, "removing trusted site failed");
                    }
                    self.refresh_trusted();
                }
            }
        }
        true
    }
}

// The logo as a 64x64 alpha mask (assets/make-tray-icon.sh).
const LOGO: &[u8; 64 * 64] = include_bytes!("tray-icon.a8");

fn make_icon() -> Result<Icon> {
    let mut rgba = Vec::with_capacity(LOGO.len() * 4);
    for (i, &ink) in LOGO.iter().enumerate() {
        if cfg!(target_os = "macos") {
            // Template image: macOS tints the alpha for light and dark menu bars.
            rgba.extend_from_slice(&[0, 0, 0, ink]);
        } else {
            // White logo on a blue disc, readable on light and dark panels.
            let (x, y) = ((i % 64) as f32 - 31.5, (i / 64) as f32 - 31.5);
            let disc = if x * x + y * y <= 31.5 * 31.5 { 255 } else { 0 };
            let blend = |base: u8| (u16::from(base) + (255 - u16::from(base)) * u16::from(ink) / 255) as u8;
            rgba.extend_from_slice(&[blend(31), blend(84), blend(133), disc.max(ink)]);
        }
    }
    Ok(Icon::from_rgba(rgba, 64, 64)?)
}

pub fn run(config: Config, layers: Arc<Layers>, hud: Arc<hud::Store>, log_dir: PathBuf, text_tx: SyncSender<String>, texts: Receiver<String>) -> Result<()> {
    let build = move |notify| Tray::new(config, log_dir, layers, hud, text_tx, texts, notify);
    #[cfg(not(target_os = "linux"))]
    return event_loop::native(build);
    #[cfg(target_os = "linux")]
    event_loop::channel(build)
}
