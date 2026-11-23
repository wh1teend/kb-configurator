use std::{sync::Arc, time::{Duration, Instant}};

use crate::{Event, Notify, layers::{App, Layers}};

const RESYNC: Duration = Duration::from_secs(2);

#[derive(Clone)]
struct Focus {
    layers: Arc<Layers>,
    notify: Notify,
}

impl Focus {
    fn record(&self, app: Option<App>, at: Instant, source: &'static str) {
        if self.layers.set_foreground(app, at, source) {
            (self.notify)(Event::ForegroundChanged);
        }
    }
}

pub struct Watcher {
    platform: platform::Apps,
    focus: Focus,
    next_poll: Instant,
}

impl Watcher {
    pub fn new(layers: Arc<Layers>, notify: Notify) -> Self {
        let focus = Focus { layers, notify };
        let platform = platform::Apps::new(focus.clone());
        let watcher = Self { platform, focus, next_poll: Instant::now() };
        watcher.refresh_apps();
        watcher
    }

    pub fn tick(&mut self) -> Instant {
        let now = Instant::now();
        if now >= self.next_poll {
            self.focus.record(self.platform.foreground(), now, "resync");
            self.next_poll = Instant::now() + RESYNC;
        }
        self.next_poll
    }

    pub fn refresh_apps(&self) {
        let mut apps = self.platform.running();
        apps.sort_unstable_by(|a, b| a.id.cmp(&b.id).then_with(|| a.path.cmp(&b.path)));
        apps.dedup_by(|a, b| a.id == b.id);
        self.focus.layers.set_apps(apps);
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
mod platform {
    use std::{ptr::NonNull, time::Instant};

    use block2::RcBlock;
    use objc2::{rc::{Retained, autoreleasepool}, runtime::ProtocolObject};
    use objc2_app_kit::{
        NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace,
        NSWorkspaceApplicationKey, NSWorkspaceDidActivateApplicationNotification,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSObjectProtocol, NSOperationQueue};

    use super::{App, Focus};

    pub struct Apps {
        workspace: Retained<NSWorkspace>,
        center: Retained<NSNotificationCenter>,
        observer: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    }

    impl Apps {
        pub fn new(focus: Focus) -> Self {
            let workspace = NSWorkspace::sharedWorkspace();
            let center = workspace.notificationCenter();
            let block = RcBlock::new(move |notification: NonNull<NSNotification>| {
                let at = Instant::now();
                autoreleasepool(|_| {
                    // SAFETY: Cocoa passes a live notification to this block; the key is static.
                    let info = unsafe { notification.as_ref().userInfo() };
                    let running = info.and_then(|info| info.objectForKey(unsafe { NSWorkspaceApplicationKey }.as_ref()));
                    focus.record(running.as_deref().and_then(|item| item.downcast_ref()).and_then(app), at, "notification");
                });
            });
            // SAFETY: The sendable block captures only the thread-safe focus state; delivery is on the main queue.
            let observer = unsafe {
                center.addObserverForName_object_queue_usingBlock(
                    Some(NSWorkspaceDidActivateApplicationNotification), None,
                    Some(&NSOperationQueue::mainQueue()), &block,
                )
            };
            Self { workspace, center, observer }
        }

        pub fn foreground(&self) -> Option<App> {
            autoreleasepool(|_| self.workspace.frontmostApplication().as_deref().and_then(app))
        }

        pub fn running(&self) -> Vec<App> {
            autoreleasepool(|_| self.workspace.runningApplications().iter()
                .filter(|item| item.activationPolicy() == NSApplicationActivationPolicy::Regular)
                .filter_map(|item| app(&item)).collect())
        }
    }

    impl Drop for Apps {
        fn drop(&mut self) {
            // SAFETY: This token came from, and is still registered with, this notification center.
            unsafe { self.center.removeObserver(self.observer.as_ref()) };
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
    use std::{
        cell::RefCell, collections::HashSet, ffi::OsString, io, os::windows::ffi::OsStringExt,
        path::Path, ptr::null_mut, sync::mpsc::sync_channel, thread::{self, JoinHandle}, time::Instant,
    };

    use tracing::warn;

    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        System::Threading::{GetCurrentThreadId, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        UI::{
            Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
            WindowsAndMessaging::{
                DispatchMessageW, EVENT_SYSTEM_FOREGROUND, EnumWindows, GetForegroundWindow,
                GetMessageW, GetWindowThreadProcessId, IsWindowVisible, MSG, PM_NOREMOVE,
                PeekMessageW, PostThreadMessageW, WINEVENT_OUTOFCONTEXT, WM_QUIT,
            },
        },
    };

    use super::{App, Focus};

    pub struct Apps {
        _watcher: Option<Hook>,
    }

    impl Apps {
        pub fn new(focus: Focus) -> Self {
            Self {
                _watcher: Hook::start(focus).inspect_err(|err| warn!(%err, "foreground hook unavailable; using periodic resync")).ok(),
            }
        }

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

    thread_local! {
        static FOCUS: RefCell<Option<Focus>> = const { RefCell::new(None) };
    }

    struct Hook {
        thread_id: u32,
        thread: Option<JoinHandle<()>>,
    }

    impl Hook {
        fn start(focus: Focus) -> io::Result<Self> {
            let (ready, registered) = sync_channel(1);
            let thread = thread::Builder::new().name("win-foreground".into()).spawn(move || {
                FOCUS.with(|state| *state.borrow_mut() = Some(focus));
                let mut message = MSG::default();
                // SAFETY: The worker owns this queue; peeking creates it before we publish its ID.
                unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE) };
                // SAFETY: The callback remains valid and will run on this non-injecting hook thread.
                let handle = unsafe {
                    SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND,
                        null_mut(), Some(foreground_changed), 0, 0, WINEVENT_OUTOFCONTEXT)
                };
                if handle.is_null() {
                    let _ = ready.send(Err(io::Error::last_os_error()));
                    return;
                }
                // SAFETY: The worker has a live queue and publishes its own thread ID.
                let thread_id = unsafe { GetCurrentThreadId() };
                if ready.send(Ok(thread_id)).is_ok() {
                    // SAFETY: message is writable; GetMessage dispatches thread-affine hooks.
                    unsafe {
                        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                            DispatchMessageW(&message);
                        }
                    }
                }
                // SAFETY: This thread installed and owns the live hook handle.
                unsafe { UnhookWinEvent(handle) };
            })?;
            let thread_id = registered.recv().map_err(io::Error::other)??;
            Ok(Self { thread_id, thread: Some(thread) })
        }
    }

    impl Drop for Hook {
        fn drop(&mut self) {
            // SAFETY: The ID was published only after the worker created its message queue.
            let posted = unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0) };
            if let Some(thread) = self.thread.take() && (posted != 0 || thread.is_finished()) {
                let _ = thread.join();
            }
        }
    }

    unsafe extern "system" fn foreground_changed(
        _: HWINEVENTHOOK, _: u32, window: HWND, _: i32, _: i32, _: u32, _: u32,
    ) {
        let at = Instant::now();
        if let Some(focus) = FOCUS.with(|state| state.borrow().clone()) {
            focus.record(owner(window).and_then(app), at, "notification");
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
    use std::{
        collections::HashSet, env, fs, net::Shutdown,
        os::{fd::AsFd, unix::net::UnixStream}, thread::{self, JoinHandle}, time::Instant,
    };

    use anyhow::Result;
    use tracing::{info, warn};
    use nix::{errno::Errno, poll::{PollFd, PollFlags, PollTimeout, poll}};
    use x11rb::{
        connection::Connection,
        protocol::{Event, xproto::{Atom, AtomEnum, ChangeWindowAttributesAux, ConnectionExt, EventMask, Window}},
        rust_connection::RustConnection,
    };

    use super::{App, Focus};

    pub struct Apps {
        x11: Option<X11>,
        _watcher: Option<X11Watch>,
    }

    impl Apps {
        pub fn new(focus: Focus) -> Self {
            if env::var_os("XDG_SESSION_TYPE").is_some_and(|s| s == "wayland")
                || env::var_os("WAYLAND_DISPLAY").is_some() || env::var_os("WAYLAND_SOCKET").is_some()
            {
                info!("Per-app layers are not supported on Wayland");
                return Self { x11: None, _watcher: None };
            }
            let x11 = X11::new().inspect_err(|err| warn!(%err, "per-app layers could not connect to X11")).ok();
            let watcher = x11.as_ref().and_then(|_| X11Watch::start(focus)
                .inspect_err(|err| warn!(%err, "X11 foreground events unavailable; using periodic resync")).ok());
            Self { x11, _watcher: watcher }
        }

        pub fn foreground(&self) -> Option<App> {
            self.x11.as_ref()?.foreground()
        }

        pub fn running(&self) -> Vec<App> {
            let Some(x) = &self.x11 else { return Vec::new(); };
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

    struct X11Watch {
        stop: UnixStream,
        thread: Option<JoinHandle<()>>,
    }

    impl X11Watch {
        fn start(focus: Focus) -> Result<Self> {
            let x = X11::new()?;
            x.conn.change_window_attributes(x.root, &ChangeWindowAttributesAux::new().event_mask(EventMask::PROPERTY_CHANGE))?.check()?;
            let (stop, worker) = UnixStream::pair()?;
            let thread = thread::Builder::new().name("x11-foreground".into()).spawn(move || {
                if let Err(err) = watch(&x, &worker, &focus) {
                    warn!(%err, "X11 foreground watcher stopped");
                }
            })?;
            Ok(Self { stop, thread: Some(thread) })
        }
    }

    impl Drop for X11Watch {
        fn drop(&mut self) {
            let _ = self.stop.shutdown(Shutdown::Both);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    fn watch(x: &X11, stop: &UnixStream, focus: &Focus) -> Result<()> {
        let mut sockets = [
            PollFd::new(stop.as_fd(), PollFlags::POLLIN),
            PollFd::new(x.conn.stream().as_fd(), PollFlags::POLLIN),
        ];
        loop {
            // x11rb may have buffered events while reading a property reply.
            while let Some(event) = x.conn.poll_for_event()? {
                if let Event::PropertyNotify(event) = event
                    && event.window == x.root && event.atom == x.active
                {
                    let at = Instant::now();
                    focus.record(x.foreground(), at, "notification");
                }
            }
            match poll(&mut sockets, PollTimeout::NONE) {
                Err(Errno::EINTR) => continue,
                result => { result?; }
            }
            if sockets[0].revents().is_some_and(|events| !events.is_empty()) {
                return Ok(());
            }
            anyhow::ensure!(!sockets[1].revents().unwrap_or_else(PollFlags::empty).intersects(
                PollFlags::POLLHUP | PollFlags::POLLERR | PollFlags::POLLNVAL
            ), "X11 disconnected");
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

        fn foreground(&self) -> Option<App> {
            let reply = self.conn.get_property(false, self.root, self.active, AtomEnum::WINDOW, 0, 1).ok()?.reply().ok()?;
            let xid = reply.value32()?.next()?;
            if xid == 0 { return None; }
            app(self.pid(xid)?)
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
