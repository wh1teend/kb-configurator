use std::time::{Duration, Instant};

use crate::layers::{App, Layers};

pub const POLL: Duration = Duration::from_millis(250);
const LIST_PERIOD: Duration = Duration::from_secs(2);

pub struct Poller {
    platform: platform::Apps,
    next_list: Instant,
}

impl Poller {
    pub fn new() -> Self {
        Self { platform: platform::Apps::new(), next_list: Instant::now() }
    }

    pub fn poll(&mut self, layers: &Layers) {
        layers.set_foreground(self.platform.foreground());
        let now = Instant::now();
        if now >= self.next_list {
            let mut apps = self.platform.running();
            apps.sort_unstable_by(|a, b| a.id.cmp(&b.id).then_with(|| a.path.cmp(&b.path)));
            apps.dedup_by(|a, b| a.id == b.id);
            layers.set_apps(apps);
            self.next_list = now + LIST_PERIOD;
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl App {
    fn from_exe(path: &std::path::Path) -> Option<Self> {
        let name = path.file_name()?.to_str()?;
        Some(Self { id: name.to_lowercase(), name: name.to_owned(), path: Some(path.display().to_string()) })
    }
}

#[cfg(target_os = "macos")]
pub fn pump_headless_run_loop() {
    use objc2_foundation::{NSDate, NSDefaultRunLoopMode, NSRunLoop};

    objc2::rc::autoreleasepool(|_| {
        // SAFETY: AppKit's main run loop runs on the main thread; this is a Foundation constant.
        let mode = unsafe { NSDefaultRunLoopMode };
        NSRunLoop::currentRunLoop().runMode_beforeDate(mode, &NSDate::date());
    });
}

#[cfg(target_os = "macos")]
mod platform {
    use objc2::rc::{Retained, autoreleasepool};
    use objc2_app_kit::{NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace};

    use super::App;

    pub struct Apps(Retained<NSWorkspace>);

    impl Apps {
        pub fn new() -> Self { Self(NSWorkspace::sharedWorkspace()) }

        pub fn foreground(&self) -> Option<App> {
            autoreleasepool(|_| self.0.frontmostApplication().as_deref().and_then(app))
        }

        pub fn running(&self) -> Vec<App> {
            autoreleasepool(|_| self.0.runningApplications().iter()
                .filter(|item| item.activationPolicy() == NSApplicationActivationPolicy::Regular)
                .filter_map(|item| app(&item)).collect())
        }
    }

    fn app(item: &NSRunningApplication) -> Option<App> {
        let id = item.bundleIdentifier()?.to_string();
        let name = item.localizedName().map_or_else(|| id.clone(), |name| name.to_string());
        let path = item.bundleURL().and_then(|url| url.path()).map(|path| path.to_string());
        Some(App { id, name, path })
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::{collections::HashSet, ffi::OsString, os::windows::ffi::OsStringExt, path::Path};

    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        UI::WindowsAndMessaging::{EnumWindows, GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible},
    };

    use super::App;

    pub struct Apps;

    impl Apps {
        pub fn new() -> Self { Self }

        pub fn foreground(&self) -> Option<App> {
            // SAFETY: This Win32 query is thread-safe and takes no arguments.
            owner(unsafe { GetForegroundWindow() }).and_then(app)
        }

        pub fn running(&self) -> Vec<App> {
            unsafe extern "system" fn visitor(window: HWND, data: LPARAM) -> i32 {
                // SAFETY: EnumWindows synchronously passes the original set pointer to this callback.
                let pids = unsafe { &mut *(data as *mut HashSet<u32>) };
                // SAFETY: The enumerator supplies a top-level window handle.
                if unsafe { IsWindowVisible(window) } != 0 && let Some(pid) = owner(window) {
                    pids.insert(pid);
                }
                1
            }
            let mut pids = HashSet::new();
            // SAFETY: pids lives through the entire synchronous callback sequence.
            unsafe { EnumWindows(Some(visitor), (&mut pids as *mut HashSet<u32>) as LPARAM) };
            pids.into_iter().filter_map(app).collect()
        }
    }

    fn owner(window: HWND) -> Option<u32> {
        let mut pid = 0;
        // SAFETY: The writable pointer points to a live DWORD; invalid windows simply fail.
        let thread = unsafe { GetWindowThreadProcessId(window, &mut pid) };
        (thread != 0 && pid != 0).then_some(pid)
    }

    fn app(pid: u32) -> Option<App> {
        // SAFETY: Open a non-inheritable process query handle without requesting write privileges.
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if handle.is_null() { return None; }
        let mut buffer = [0u16; 32768];
        let mut len = buffer.len() as u32;
        // SAFETY: The handle is owned; the writable buffer holds len UTF-16 units.
        let success = unsafe { QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut len) };
        // SAFETY: handle is not null and has not yet been closed.
        unsafe { CloseHandle(handle) };
        if success == 0 { return None; }
        let path = OsString::from_wide(&buffer[..len as usize]);
        App::from_exe(Path::new(&path))
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::{collections::HashSet, env, fs};

    use anyhow::Result;
    use tracing::{info, warn};
    use x11rb::{connection::Connection, protocol::xproto::{Atom, AtomEnum, ConnectionExt, Window}, rust_connection::RustConnection};

    use super::App;

    pub struct Apps(Option<X11>);

    impl Apps {
        pub fn new() -> Self {
            if env::var_os("XDG_SESSION_TYPE").is_some_and(|s| s == "wayland")
                || env::var_os("WAYLAND_DISPLAY").is_some() || env::var_os("WAYLAND_SOCKET").is_some()
            {
                info!("Per-app layers are not supported on Wayland");
                return Self(None);
            }
            Self(X11::new().inspect_err(|err| warn!(%err, "per-app layers could not connect to X11")).ok())
        }

        pub fn foreground(&self) -> Option<App> {
            let x = self.0.as_ref()?;
            let xid = x.property(x.root, x.active, AtomEnum::WINDOW, 1)?.into_iter().next()?;
            app(x.pid(xid)?)
        }

        pub fn running(&self) -> Vec<App> {
            let Some(x) = &self.0 else { return Vec::new(); };
            let Some(clients) = x.property(x.root, x.clients, AtomEnum::WINDOW, 16384) else { return Vec::new(); };
            let mut pids = HashSet::new();
            let mut apps = Vec::new();
            for cookie in clients.into_iter().filter_map(|xid| x.conn.get_property(false, xid, x.pid, AtomEnum::CARDINAL, 0, 1).ok()).collect::<Vec<_>>() {
                if let Ok(reply) = cookie.reply() && let Some(pid) = reply.value32().and_then(|mut values| values.next())
                    && pids.insert(pid) && let Some(app) = app(pid)
                {
                    apps.push(app);
                }
            }
            apps
        }
    }

    struct X11 {
        conn: RustConnection,
        root: Window,
        active: Atom,
        pid: Atom,
        clients: Atom,
    }

    impl X11 {
        fn new() -> Result<Self> {
            let (conn, screen) = x11rb::connect(None)?;
            let root = conn.setup().roots[screen].root;
            let active = conn.intern_atom(false, b"_NET_ACTIVE_WINDOW")?.reply()?.atom;
            let pid = conn.intern_atom(false, b"_NET_WM_PID")?.reply()?.atom;
            let clients = conn.intern_atom(false, b"_NET_CLIENT_LIST")?.reply()?.atom;
            Ok(Self { conn, root, active, pid, clients })
        }

        fn pid(&self, xid: Window) -> Option<u32> {
            let reply = self.conn.get_property(false, xid, self.pid, AtomEnum::CARDINAL, 0, 1).ok()?.reply().ok()?;
            reply.value32()?.next()
        }

        fn property(&self, xid: Window, name: Atom, ty: AtomEnum, limit: u32) -> Option<Vec<u32>> {
            let reply = self.conn.get_property(false, xid, name, ty, 0, limit).ok()?.reply().ok()?;
            Some(reply.value32()?.collect())
        }
    }

    fn app(pid: u32) -> Option<App> {
        App::from_exe(&fs::read_link(format!("/proc/{pid}/exe")).ok()?)
    }
}
