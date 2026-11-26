use enigo::{Enigo, Keyboard, Settings};
#[cfg(target_os = "linux")]
use tracing::info;
use tracing::warn;

pub struct TextInput(Option<PlatformInput>);

#[cfg(not(target_os = "linux"))]
type PlatformInput = Enigo;

#[cfg(target_os = "linux")]
enum PlatformInput {
    Wayland(Enigo),
    X11(crate::x11_input::X11Input),
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Backend {
    #[default]
    Auto,
    X11,
    Wayland,
}

impl TextInput {
    pub fn new(_config: &crate::devices::Config) -> Self {
        #[cfg(target_os = "macos")]
        if !macos_accessibility_client::accessibility::application_is_trusted_with_prompt() {
            warn!("Allow BastardAgent (or the terminal running bastard-agent) in System Settings → Privacy & Security → Accessibility to enable typing");
            return Self(None);
        }
        #[cfg(target_os = "linux")]
        let input = connect(_config.input_backend);
        #[cfg(not(target_os = "linux"))]
        let input = connect();
        Self(input)
    }

    pub fn type_text(&mut self, text: &str) {
        #[cfg(target_os = "macos")]
        if self.0.is_none()
            && macos_accessibility_client::accessibility::application_is_trusted()
        {
            self.0 = connect();
        }
        if let Some(input) = &mut self.0 {
            if text.contains('\0') {
                warn!("Text injection does not support a NUL character; ignored the slot");
            } else if let Err(err) = type_text(input, text) {
                warn!(%err, "OS text input failed");
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn type_text(input: &mut PlatformInput, text: &str) -> enigo::InputResult<()> {
    input.text(text)
}

#[cfg(target_os = "linux")]
fn type_text(input: &mut PlatformInput, text: &str) -> anyhow::Result<()> {
    match input {
        PlatformInput::Wayland(input) => Ok(input.text(text)?),
        PlatformInput::X11(input) => input.type_text(text),
    }
}

#[cfg(target_os = "macos")]
fn type_text(input: &mut Enigo, text: &str) -> enigo::InputResult<()> {
    use enigo::{Direction::Click, Key};

    let mut start = 0;
    let mut units = 0;
    for (offset, ch) in text.char_indices() {
        let control = match ch {
            '\n' | '\r' => Some(Key::Return),
            '\t' => Some(Key::Tab),
            _ => None,
        };
        // Keep surrogate pairs intact and avoid Enigo prefixing a leading newline with U+200B.
        if control.is_some() || units + ch.len_utf16() > 20 {
            input.text(&text[start..offset])?;
            start = offset;
            units = 0;
        }
        if let Some(key) = control {
            input.key(key, Click)?;
            start = offset + ch.len_utf8();
        } else {
            units += ch.len_utf16();
        }
    }
    input.text(&text[start..])
}

#[cfg(not(target_os = "linux"))]
fn connect() -> Option<Enigo> {
    let settings = Settings {
        open_prompt_to_get_permissions: false,
        ..Settings::default()
    };
    Enigo::new(&settings)
        .inspect_err(|err| warn!(%err, "OS text input unavailable"))
        .ok()
}

#[cfg(target_os = "linux")]
fn connect(backend: Backend) -> Option<PlatformInput> {
    use std::env;

    let wayland_session = env::var_os("WAYLAND_DISPLAY").is_some()
        || env::var_os("WAYLAND_SOCKET").is_some()
        || env::var_os("XDG_SESSION_TYPE").is_some_and(|kind| kind == "wayland");
    if backend == Backend::Wayland || (backend == Backend::Auto && wayland_session) {
        if let Some(input) = connect_wayland() {
            return Some(PlatformInput::Wayland(input));
        }
        if backend == Backend::Wayland {
            return None;
        }
        warn!("Trying XWayland (X11 apps only)");
    }
    crate::x11_input::X11Input::new()
        .inspect(|_| info!("Using X11 text input"))
        .inspect_err(|err| warn!(%err, "OS text input unavailable; use --print to inspect HID events"))
        .ok()
        .map(PlatformInput::X11)
}

#[cfg(target_os = "linux")]
fn connect_wayland() -> Option<Enigo> {
    if !wayland_has_virtual_keyboard() {
        return None;
    }
    Enigo::new(&Settings::default())
        .inspect(|_| info!("Using Wayland text input"))
        .inspect_err(|err| warn!(%err, "Wayland text input unavailable"))
        .ok()
}

#[cfg(target_os = "linux")]
fn wayland_has_virtual_keyboard() -> bool {
    use wayland_client::{
        Connection, Dispatch, QueueHandle,
        globals::{GlobalListContents, registry_queue_init},
        protocol::wl_registry::{Event, WlRegistry},
    };

    // An inherited compositor socket is single-use, so leave it for the real connection.
    if std::env::var_os("WAYLAND_SOCKET").is_some() {
        return true;
    }

    struct Probe;
    impl Dispatch<WlRegistry, GlobalListContents> for Probe {
        fn event(
            _: &mut Self,
            _: &WlRegistry,
            _: Event,
            _: &GlobalListContents,
            _: &Connection,
            _: &QueueHandle<Self>,
        ) {
        }
    }

    let Ok(connection) = Connection::connect_to_env() else {
        warn!("No Wayland connection");
        return false;
    };
    let Ok((globals, _)) = registry_queue_init::<Probe>(&connection) else {
        warn!("Could not read Wayland protocols");
        return false;
    };
    let virtual_keyboard = globals.contents().with_list(|globals| {
        globals.iter().any(|global| global.interface == "zwp_virtual_keyboard_manager_v1")
    });
    if !virtual_keyboard {
        warn!("Wayland compositor has no virtual keyboard protocol");
    }
    virtual_keyboard
}
