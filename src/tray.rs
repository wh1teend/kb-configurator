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
    APP_NAME, Event, apps,
    devices::{Config, Watch},
    input::TextInput,
    layers::Layers,
    login::Login,
};

const TITLE: &str = "Text Slots";

struct Tray {
    _watch: Watch,
    icon: TrayIcon,
    connected: MenuItem,
    foreground: MenuItem,
    app_layers: CheckMenuItem,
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
    apps: apps::Poller,
    next_poll: Instant,
    last_summary: Option<u64>,
}

impl Tray {
    fn new(
        config: Config,
        log_dir: PathBuf,
        layers: Arc<Layers>,
        text_tx: SyncSender<String>,
        texts: Receiver<String>,
        notify: impl Fn(Event) + Send + Sync + Clone + 'static,
    ) -> Result<Self> {
        let login = Login::new().and_then(|login| Ok((login.enabled()?, login)))
            .inspect_err(|err| warn!(%err, "login startup unavailable")).ok();
        let connected = MenuItem::new("0 keyboards connected", false, None);
        let foreground = MenuItem::new("No foreground app", false, None);
        let app_layers = CheckMenuItem::new("Per-app layers", true, true, None);
        let pause = MenuItem::new("Pause", true, None);
        let login_item = CheckMenuItem::new(
            "Start at login", login.is_some(), login.as_ref().is_some_and(|(enabled, _)| *enabled), None,
        );
        let open_log = MenuItem::new("Open log folder", true, None);
        let quit = MenuItem::new("Quit", true, None);
        let menu = Menu::with_items(&[
            &connected, &foreground, &app_layers, &pause, &login_item, &open_log, &quit,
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
        let signal = notify.clone();
        ctrlc::set_handler(move || signal(Event::Quit)).context("installing the shutdown handler")?;
        let input = TextInput::new(&config);
        let mut apps = apps::Poller::new();
        apps.poll(&layers);
        let watch = Watch::start(config, Some(Arc::clone(&layers)), text_tx, notify)?;
        Ok(Self {
            _watch: watch, icon,
            connected, foreground, app_layers, pause, login_item, open_log, quit,
            login: login.map(|(_, login)| login), log_dir, paused: false, texts, input,
            layers, apps, next_poll: Instant::now() + apps::POLL, last_summary: None,
        })
    }

    fn poll_apps(&mut self) {
        if Instant::now() >= self.next_poll {
            self.apps.poll(&self.layers);
            self.next_poll = Instant::now() + apps::POLL;
        }
        let requested = self.layers.requested();
        if self.last_summary != Some(requested) {
            let (name, enabled) = self.layers.summary();
            self.foreground.set_text(name.replace('&', "&&"));
            self.app_layers.set_checked(enabled);
            self.last_summary = Some(requested);
        }
    }

    fn handle(&mut self, event: Event) -> bool {
        match event {
            Event::Quit => return false,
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
            Event::Menu(menu) if menu.id == *self.pause.id() => {
                self.paused = !self.paused;
                self.layers.pause(self.paused);
                self.pause.set_text(if self.paused { "Resume" } else { "Pause" });
            }
            Event::Menu(menu) if menu.id == *self.app_layers.id() => {
                self.layers.toggle();
                self.poll_apps();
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

#[cfg(target_os = "linux")]
pub fn run(config: Config, layers: Arc<Layers>, log_dir: PathBuf, text_tx: SyncSender<String>, texts: Receiver<String>) -> Result<()> {
    use std::sync::mpsc::RecvTimeoutError;

    let (tx, rx) = std::sync::mpsc::channel();
    let notify = move |event| { let _ = tx.send(event); };
    let menu = notify.clone();
    MenuEvent::set_event_handler(Some(move |event| menu(Event::Menu(event))));
    let mut tray = Tray::new(config, log_dir, layers, text_tx, texts, notify)?;
    loop {
        tray.poll_apps();
        match rx.recv_timeout(tray.next_poll.saturating_duration_since(Instant::now())) {
            Ok(event) => {
                if !tray.handle(event) { break; }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub fn run(config: Config, layers: Arc<Layers>, log_dir: PathBuf, text_tx: SyncSender<String>, texts: Receiver<String>) -> Result<()> {
    use winit::{
        application::ApplicationHandler,
        event::{StartCause, WindowEvent},
        event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
        window::WindowId,
    };

    struct App<F> {
        setup: Option<F>,
        tray: Option<Tray>,
        error: Option<anyhow::Error>,
    }

    impl<F: FnOnce() -> Result<Tray>> ApplicationHandler<Event> for App<F> {
        fn new_events(&mut self, event_loop: &ActiveEventLoop, cause: StartCause) {
            if cause == StartCause::Init && let Some(setup) = self.setup.take() {
                match setup() {
                    Ok(tray) => self.tray = Some(tray),
                    Err(err) => {
                        self.error = Some(err);
                        event_loop.exit();
                    }
                }
            }
            if let Some(tray) = &mut self.tray {
                tray.poll_apps();
                event_loop.set_control_flow(ControlFlow::WaitUntil(tray.next_poll));
            }
        }

        fn resumed(&mut self, _: &ActiveEventLoop) {}

        fn window_event(&mut self, _: &ActiveEventLoop, _: WindowId, _: WindowEvent) {}

        fn user_event(&mut self, event_loop: &ActiveEventLoop, event: Event) {
            if let Some(tray) = &mut self.tray && !tray.handle(event) {
                self.tray = None;
                event_loop.exit();
            }
        }
    }

    let mut builder = EventLoop::<Event>::with_user_event();
    #[cfg(target_os = "macos")]
    {
        use winit::platform::macos::{ActivationPolicy, EventLoopBuilderExtMacOS};
        builder.with_activation_policy(ActivationPolicy::Accessory)
            .with_default_menu(false)
            .with_activate_ignoring_other_apps(false);
    }
    let event_loop = builder.build().context("starting the system tray event loop")?;
    let proxy = event_loop.create_proxy();
    let notify = move |event| { let _ = proxy.send_event(event); };
    let menu = notify.clone();
    MenuEvent::set_event_handler(Some(move |event| menu(Event::Menu(event))));
    let mut app = App {
        setup: Some(move || Tray::new(config, log_dir, layers, text_tx, texts, notify)),
        tray: None,
        error: None,
    };
    event_loop.run_app(&mut app).context("running the system tray")?;
    app.error.map_or(Ok(()), Err)
}
