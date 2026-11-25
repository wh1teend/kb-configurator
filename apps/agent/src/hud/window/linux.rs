use std::env;

use anyhow::{Context, Result, ensure};
use tiny_skia::Pixmap;
use x11rb::{
    connection::{Connection, RequestConnection},
    protocol::{
        randr::ConnectionExt as _,
        render::{ConnectionExt as _, Directformat, PictType},
        shape::{ConnectionExt as _, SK, SO},
        xproto::{
            Atom, AtomEnum, ChangeWindowAttributesAux, ClipOrdering, ColormapAlloc,
            ConfigureWindowAux, ConnectionExt as _, CreateGCAux, CreateWindowAux, Gcontext,
            ImageFormat, ImageOrder, PixmapWrapper, PropMode, StackMode, WindowClass,
        },
    },
    rust_connection::RustConnection,
};

use super::{Monitor, super::Position};

const WAYLAND_UNSUPPORTED: &str = "the layer overlay is unsupported on Wayland (including XWayland)";
const NO_COMPOSITOR: &str = "the X11 layer overlay requires a running compositor";
const ARGB_DEPTH: u8 = 32;

pub struct Window {
    // A dedicated connection releases its window, colormap and GC on drop.
    display: RustConnection,
    root: u32,
    window: u32,
    gc: Gcontext,
    compositor: Atom,
    randr_monitors: bool,
    image_order: ImageOrder,
    visible: bool,
    upload: Vec<u8>,
}

impl Window {
    pub fn new() -> Result<Self> {
        let wayland = env::var_os("WAYLAND_DISPLAY").is_some()
            || env::var_os("WAYLAND_SOCKET").is_some()
            || env::var_os("XDG_SESSION_TYPE").is_some_and(|session| session == "wayland");
        ensure!(!wayland, "{WAYLAND_UNSUPPORTED}");
        let (display, screen) =
            x11rb::connect(None).context("connecting to X11 for the layer overlay")?;
        ensure!(
            !display.query_extension(b"XWAYLAND")?.reply()?.present,
            "{WAYLAND_UNSUPPORTED}"
        );
        let compositor = display
            .intern_atom(false, format!("_NET_WM_CM_S{screen}").as_bytes())?
            .reply()?
            .atom;
        ensure!(
            display.get_selection_owner(compositor)?.reply()?.owner != x11rb::NONE,
            "{NO_COMPOSITOR}"
        );

        let setup = display.setup();
        let root = setup.roots[screen].root;
        let image_order = setup.image_byte_order;
        ensure!(
            setup.pixmap_formats.iter().any(|f| f.depth == ARGB_DEPTH && f.bits_per_pixel == 32),
            "X11 does not support 32-bit ARGB pixmaps"
        );
        let formats = display
            .render_query_pict_formats()
            .context("X11 RENDER is unavailable")?
            .reply()?;
        let visual = formats.screens.get(screen).into_iter()
            .flat_map(|screen| &screen.depths)
            .filter(|depth| depth.depth == ARGB_DEPTH)
            .flat_map(|depth| &depth.visuals)
            .find(|visual| formats.formats.iter().any(|format| {
                format.id == visual.format && format.depth == ARGB_DEPTH && format.type_ == PictType::DIRECT
                    && matches!(format.direct, Directformat {
                        red_shift: 16, green_shift: 8, blue_shift: 0, alpha_shift: 24,
                        red_mask: 255, green_mask: 255, blue_mask: 255, alpha_mask: 255,
                    })
            }))
            .context("X11 has no ARGB8888 visual for the layer overlay")?
            .visual;
        let shape = display.shape_query_version().context("X11 SHAPE is unavailable")?.reply()?;
        ensure!((shape.major_version, shape.minor_version) >= (1, 1),
            "the X11 layer overlay needs SHAPE 1.1 input regions");
        let randr_monitors = display.randr_query_version(1, 5).ok()
            .and_then(|request| request.reply().ok())
            .is_some_and(|version| (version.major_version, version.minor_version) >= (1, 5));

        let colormap = display.generate_id()?;
        display.create_colormap(ColormapAlloc::NONE, colormap, root, visual)?.check()?;
        let window = display.generate_id()?;
        display.create_window(
            ARGB_DEPTH, window, root, 0, 0, 1, 1, 0, WindowClass::INPUT_OUTPUT, visual,
            &CreateWindowAux::new().colormap(colormap).border_pixel(0).background_pixel(0).override_redirect(1),
        )?.check()?;
        display.shape_rectangles(SO::SET, SK::INPUT, ClipOrdering::UNSORTED, window, 0, 0, &[])?
            .check().context("making the X11 layer overlay click-through")?;
        let window_type = display.intern_atom(false, b"_NET_WM_WINDOW_TYPE")?;
        let notification = display.intern_atom(false, b"_NET_WM_WINDOW_TYPE_NOTIFICATION")?;
        display
            .change_property(
                PropMode::REPLACE, window, window_type.reply()?.atom, AtomEnum::ATOM,
                32, 1, &notification.reply()?.atom.to_ne_bytes(),
            )?
            .check()?;
        let gc = display.generate_id()?;
        display.create_gc(gc, window, &CreateGCAux::new())?.check()?;

        Ok(Self {
            display,
            root,
            window,
            gc,
            compositor,
            randr_monitors,
            image_order,
            visible: false,
            upload: Vec::new(),
        })
    }

    pub fn monitor(&mut self) -> Result<Monitor> {
        let compositor = self.display.get_selection_owner(self.compositor)?;
        let pointer_monitor = if self.randr_monitors {
            let pointer = self.display.query_pointer(self.root)?;
            let monitors = self.display.randr_get_monitors(self.root, true).ok().and_then(|request| request.reply().ok());
            let pointer = pointer.reply()?;
            monitors.filter(|_| pointer.same_screen).and_then(|monitors| {
                monitors.monitors.into_iter().map(|m| Monitor {
                    x: i32::from(m.x), y: i32::from(m.y), width: u32::from(m.width), height: u32::from(m.height), scale: 1.0,
                }).find(|m| {
                    let x = i32::from(pointer.root_x);
                    let y = i32::from(pointer.root_y);
                    (m.x..m.x + m.width as i32).contains(&x) && (m.y..m.y + m.height as i32).contains(&y)
                })
            })
        } else {
            None
        };
        ensure!(compositor.reply()?.owner != x11rb::NONE, "{NO_COMPOSITOR}");
        if let Some(monitor) = pointer_monitor {
            return Ok(monitor);
        }
        let geometry = self.display.get_geometry(self.root)?.reply()?;
        Ok(Monitor { x: 0, y: 0, width: u32::from(geometry.width), height: u32::from(geometry.height), scale: 1.0 })
    }

    pub fn show(&mut self, frame: &Pixmap, monitor: Monitor, position: Position) -> Result<()> {
        let width = u16::try_from(frame.width()).context("X11 layer overlay is too wide")?;
        let height = u16::try_from(frame.height()).context("X11 layer overlay is too tall")?;
        let x = monitor.x + (monitor.width as i32 - i32::from(width)) / 2;
        let free_y = monitor.height as i32 - i32::from(height);
        let y = monitor.y + match position {
            Position::Top => 24.min(free_y.max(0)),
            Position::Center => free_y / 2,
            Position::Bottom => (free_y - 24).max(0),
        };
        let x = i16::try_from(x).context("X11 layer overlay x coordinate is out of range")?;
        let y = i16::try_from(y).context("X11 layer overlay y coordinate is out of range")?;

        let row_bytes = usize::from(width) * 4;
        // PutImage has a 24-byte header; BIG-REQUESTS can add another four bytes.
        let rows_per_request = self.display.maximum_request_bytes().saturating_sub(28) / row_bytes;
        ensure!(rows_per_request > 0, "the X11 server cannot fit an overlay row in one request");
        let rows_per_request = rows_per_request.min(usize::from(height));
        let (pixmap, created) = PixmapWrapper::create_pixmap_and_get_cookie(
            &self.display, ARGB_DEPTH, self.window, width, height,
        )?;
        created.check()?;
        for (strip, rgba) in frame.data().chunks(row_bytes * rows_per_request).enumerate() {
            encode_argb(&mut self.upload, rgba, self.image_order);
            let dst_y = i16::try_from(strip * rows_per_request)
                .context("X11 image upload offset is out of range")?;
            self.display
                .put_image(
                    ImageFormat::Z_PIXMAP, pixmap.pixmap(), self.gc,
                    width, (rgba.len() / row_bytes) as u16, 0, dst_y, 0, ARGB_DEPTH, &self.upload,
                )?
                .check()?;
        }
        ensure!(
            self.display.get_selection_owner(self.compositor)?.reply()?.owner != x11rb::NONE,
            "{NO_COMPOSITOR}"
        );
        // The window background retains the pixmap and repaints exposures without an event loop.
        self.display
            .change_window_attributes(
                self.window,
                &ChangeWindowAttributesAux::new().background_pixmap(pixmap.pixmap()),
            )?
            .check()?;
        drop(pixmap);
        self.display
            .configure_window(
                self.window,
                &ConfigureWindowAux::new()
                    .x(i32::from(x))
                    .y(i32::from(y))
                    .width(u32::from(width))
                    .height(u32::from(height))
                    .stack_mode(StackMode::ABOVE),
            )?
            .check()?;
        if self.visible {
            self.display.clear_area(false, self.window, 0, 0, 0, 0)?.check()?;
        } else {
            self.display.map_window(self.window)?.check()?;
            self.visible = true;
        }
        Ok(())
    }

    pub fn hide(&mut self) {
        if !self.visible {
            return;
        }
        let result = (|| -> Result<()> {
            self.display.unmap_window(self.window)?.check()?;
            self.visible = false;
            self.display
                .change_window_attributes(
                    self.window,
                    &ChangeWindowAttributesAux::new().background_pixel(0),
                )?
                .check()?;
            Ok(())
        })();
        if let Err(err) = result {
            tracing::warn!(%err, "hiding the X11 layer overlay");
        }
    }
}

fn encode_argb(bytes: &mut Vec<u8>, rgba: &[u8], order: ImageOrder) {
    let channels = if order == ImageOrder::LSB_FIRST { [2, 1, 0, 3] } else { [3, 0, 1, 2] };
    bytes.clear();
    bytes.reserve(rgba.len());
    bytes.extend(rgba.chunks_exact(4).flat_map(|pixel| channels.map(|i| pixel[i])));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_premultiplied_argb_in_server_byte_order() {
        let rgba = [0x20, 0x10, 0x08, 0x40, 0, 0, 0, 0];
        let mut encoded = Vec::new();
        encode_argb(&mut encoded, &rgba, ImageOrder::LSB_FIRST);
        assert_eq!(encoded, [0x08, 0x10, 0x20, 0x40, 0, 0, 0, 0]);
        encode_argb(&mut encoded, &rgba, ImageOrder::MSB_FIRST);
        assert_eq!(encoded, [0x40, 0x20, 0x10, 0x08, 0, 0, 0, 0]);
    }
}
