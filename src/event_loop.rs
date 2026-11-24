use std::{sync::Arc, time::Instant};

use anyhow::{Context, Result};

use crate::{Event, Notify};

pub trait App {
    fn tick(&mut self) -> Instant;
    fn event(&mut self, event: Event) -> bool;
}

pub fn install_shutdown(notify: &Notify) -> Result<()> {
    let notify = Arc::clone(notify);
    ctrlc::set_handler(move || notify(Event::Quit)).context("installing the shutdown handler")
}

#[cfg(not(target_os = "macos"))]
pub fn channel<A: App>(build: impl FnOnce(Notify) -> Result<A>) -> Result<()> {
    use std::sync::mpsc::{self, RecvTimeoutError};

    let (tx, rx) = mpsc::channel();
    let notify: Notify = Arc::new(move |event| { let _ = tx.send(event); });
    install_shutdown(&notify)?;
    let mut app = build(notify)?;
    loop {
        let deadline = app.tick();
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Event::Quit) => return Ok(()),
            Ok(event) => {
                if !app.event(event) { return Ok(()); }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => anyhow::bail!("event channel closed"),
        }
    }
}

#[cfg(not(target_os = "linux"))]
pub fn native<A: App>(build: impl FnOnce(Notify) -> Result<A>) -> Result<()> {
    use winit::{
        application::ApplicationHandler,
        event::{StartCause, WindowEvent},
        event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
        window::WindowId,
    };

    struct Shell<F, A> {
        setup: Option<F>,
        app: Option<A>,
        error: Option<anyhow::Error>,
    }

    impl<F: FnOnce() -> Result<A>, A: App> ApplicationHandler<Event> for Shell<F, A> {
        fn new_events(&mut self, event_loop: &ActiveEventLoop, cause: StartCause) {
            if cause == StartCause::Init && let Some(setup) = self.setup.take() {
                match setup() {
                    Ok(app) => self.app = Some(app),
                    Err(err) => {
                        self.error = Some(err);
                        event_loop.exit();
                    }
                }
            }
            if let Some(app) = &mut self.app {
                event_loop.set_control_flow(ControlFlow::WaitUntil(app.tick()));
            }
        }

        fn resumed(&mut self, _: &ActiveEventLoop) {}

        fn window_event(&mut self, _: &ActiveEventLoop, _: WindowId, _: WindowEvent) {}

        fn user_event(&mut self, event_loop: &ActiveEventLoop, event: Event) {
            if matches!(event, Event::Quit) || self.app.as_mut().is_some_and(|app| !app.event(event)) {
                self.app = None;
                event_loop.exit();
            }
        }
        fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
            if let Some(app) = &mut self.app {
                event_loop.set_control_flow(ControlFlow::WaitUntil(app.tick()));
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
    let event_loop = builder.build().context("starting the native event loop")?;
    let proxy = event_loop.create_proxy();
    let notify: Notify = Arc::new(move |event| { let _ = proxy.send_event(event); });
    install_shutdown(&notify)?;
    let mut shell = Shell {
        setup: Some(move || build(notify)),
        app: None,
        error: None,
    };
    event_loop.run_app(&mut shell).context("running the native event loop")?;
    shell.error.map_or(Ok(()), Err)
}
