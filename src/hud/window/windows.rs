use std::{
    io,
    mem::{MaybeUninit, size_of},
    ptr::{null, null_mut},
    slice,
};

use anyhow::{Context, Result, ensure};
use tiny_skia::Pixmap;
use windows_sys::{
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM},
        Graphics::Gdi::{
            AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION,
            CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject,
            GetMonitorInfoW, HBITMAP, HDC, HGDIOBJ, MONITOR_DEFAULTTONEAREST, MONITORINFO,
            MonitorFromPoint, SelectObject,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, GetCursorPos, HTTRANSPARENT,
                HWND_TOPMOST, MA_NOACTIVATE, PA_NOACTIVATE, RegisterClassW, SWP_HIDEWINDOW,
                SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
                SetWindowPos, ULW_ALPHA, USER_DEFAULT_SCREEN_DPI, UnregisterClassW,
                UpdateLayeredWindow, WM_DPICHANGED, WM_MOUSEACTIVATE, WM_NCHITTEST,
                WM_POINTERACTIVATE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
                WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
            },
        },
    },
    core::PCWSTR,
    w,
};

use super::{Monitor, super::Position};

const CLASS_NAME: PCWSTR = w!("BastardAgentLayerHud");

pub struct Window {
    instance: HINSTANCE,
    hwnd: HWND,
    dc: HDC,
    stock_bitmap: HGDIOBJ,
    surface: Option<Surface>,
}

impl Window {
    pub fn new() -> Result<Self> {
        let instance = unsafe { GetModuleHandleW(null()) };
        checked(!instance.is_null(), "GetModuleHandleW for HUD")?;
        let class = WNDCLASSW {
            hInstance: instance,
            lpszClassName: CLASS_NAME,
            lpfnWndProc: Some(window_proc),
            ..Default::default()
        };
        checked(unsafe { RegisterClassW(&class) } != 0, "RegisterClassW for HUD")?;

        let mut window = Self {
            instance,
            hwnd: null_mut(),
            dc: null_mut(),
            stock_bitmap: null_mut(),
            surface: None,
        };
        window.hwnd = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOPMOST
                    | WS_EX_TOOLWINDOW,
                CLASS_NAME,
                null(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                null_mut(),
                null_mut(),
                instance,
                null(),
            )
        };
        checked(!window.hwnd.is_null(), "CreateWindowExW for HUD")?;
        window.dc = unsafe { CreateCompatibleDC(null_mut()) };
        checked(!window.dc.is_null(), "CreateCompatibleDC for HUD")?;
        Ok(window)
    }

    pub fn monitor(&mut self) -> Result<Monitor> {
        let mut cursor = POINT::default();
        checked(unsafe { GetCursorPos(&mut cursor) } != 0, "GetCursorPos for HUD")?;
        let monitor = unsafe { MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST) };
        ensure!(!monitor.is_null(), "no monitor near the cursor");
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        checked(unsafe { GetMonitorInfoW(monitor, &mut info) } != 0, "GetMonitorInfoW for HUD")?;
        let work = info.rcWork;
        let width = work.right - work.left;
        let height = work.bottom - work.top;
        ensure!(width > 0 && height > 0, "cursor monitor has no usable work area");

        // Winit makes the process per-monitor DPI aware before the HUD is created.
        let (mut dpi, mut dpi_y) = (0, 0);
        let scale = if unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y) } == 0
            && dpi != 0
        {
            dpi as f32 / USER_DEFAULT_SCREEN_DPI as f32
        } else {
            1.0
        };
        Ok(Monitor { x: work.left, y: work.top, width: width as u32, height: height as u32, scale })
    }

    pub fn show(&mut self, frame: &Pixmap, monitor: Monitor, position: Position) -> Result<()> {
        let size = SIZE { cx: frame.width().try_into()?, cy: frame.height().try_into()? };
        let surface = match &mut self.surface {
            Some(surface) if surface.size.cx == size.cx && surface.size.cy == size.cy => surface,
            slot => {
                let surface = Surface::new(self.dc, size)?;
                let previous = unsafe { SelectObject(self.dc, surface.bitmap) };
                ensure!(!previous.is_null(), "SelectObject failed for HUD bitmap");
                if self.stock_bitmap.is_null() {
                    self.stock_bitmap = previous;
                }
                slot.insert(surface)
            }
        };
        let (pixels, _) = frame.data().as_chunks::<4>();
        // SAFETY: The live top-down 32-bit DIB has the same dimensions as the frame,
        // no row padding, and no outstanding access from the previous synchronous upload.
        let bitmap = unsafe { slice::from_raw_parts_mut(surface.pixels, pixels.len()) };
        for (dst, &[r, g, b, a]) in bitmap.iter_mut().zip(pixels) {
            dst.write([b, g, r, a]);
        }

        let destination = placement(monitor, size, position);
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: u8::MAX,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        checked(
            unsafe {
                UpdateLayeredWindow(
                    self.hwnd,
                    null_mut(),
                    &destination,
                    &size,
                    self.dc,
                    &POINT::default(),
                    0,
                    &blend,
                    ULW_ALPHA,
                )
            } != 0,
            "UpdateLayeredWindow for HUD",
        )?;
        checked(
            unsafe {
                SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                    SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE)
            } != 0,
            "showing the HUD without activation",
        )
    }

    pub fn hide(&mut self) {
        if unsafe {
            SetWindowPos(self.hwnd, null_mut(), 0, 0, 0, 0,
                SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER)
        } == 0
        {
            tracing::warn!(err = %io::Error::last_os_error(), "could not hide the layer HUD");
        }
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            if !self.dc.is_null() {
                if !self.stock_bitmap.is_null() {
                    SelectObject(self.dc, self.stock_bitmap);
                }
                DeleteDC(self.dc);
            }
            if !self.hwnd.is_null() {
                DestroyWindow(self.hwnd);
            }
            UnregisterClassW(CLASS_NAME, self.instance);
        }
    }
}

struct Surface {
    size: SIZE,
    bitmap: HBITMAP,
    pixels: *mut MaybeUninit<[u8; 4]>,
}

impl Surface {
    fn new(dc: HDC, size: SIZE) -> Result<Self> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size.cx,
                biHeight: -size.cy,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = null_mut();
        let bitmap = unsafe { CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0) };
        checked(!bitmap.is_null(), "CreateDIBSection for HUD")?;
        let surface = Self { size, bitmap, pixels: pixels.cast() };
        ensure!(!surface.pixels.is_null(), "HUD bitmap has no pixel storage");
        Ok(surface)
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe { DeleteObject(self.bitmap) };
    }
}

fn checked(ok: bool, operation: &'static str) -> Result<()> {
    if ok { Ok(()) } else { Err(io::Error::last_os_error()).context(operation) }
}

fn placement(monitor: Monitor, size: SIZE, position: Position) -> POINT {
    let free_y = monitor.height as i32 - size.cy;
    let padding = ((24.0 * monitor.scale).round() as i32).min((free_y / 2).max(0));
    POINT {
        x: monitor.x + (monitor.width as i32 - size.cx) / 2,
        y: monitor.y + match position {
            Position::Top => padding,
            Position::Center => free_y / 2,
            Position::Bottom => free_y - padding,
        },
    }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_NCHITTEST => HTTRANSPARENT as LRESULT,
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_POINTERACTIVATE => PA_NOACTIVATE as LRESULT,
        // Placement and rasterization use the cursor monitor's DPI, polled by the HUD.
        WM_DPICHANGED => 0,
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_the_hud_within_a_scaled_secondary_work_area() {
        let monitor = Monitor { x: -1920, y: -100, width: 1920, height: 1000, scale: 1.5 };
        let size = SIZE { cx: 720, cy: 240 };
        let points = [Position::Top, Position::Center, Position::Bottom].map(|position| {
            let point = placement(monitor, size, position);
            (point.x, point.y)
        });
        assert_eq!(points, [(-1320, -64), (-1320, 280), (-1320, 624)]);
    }
}
