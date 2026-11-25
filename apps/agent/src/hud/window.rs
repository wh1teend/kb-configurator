#[cfg_attr(target_os = "macos", path = "window/macos.rs")]
#[cfg_attr(target_os = "windows", path = "window/windows.rs")]
#[cfg_attr(target_os = "linux", path = "window/linux.rs")]
mod platform;

pub use platform::Window;

#[derive(Clone, Copy, PartialEq)]
pub struct Monitor {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f32,
}
