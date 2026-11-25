use std::ptr;

use anyhow::{Context, Result, ensure};
use objc2::{AnyThread, MainThreadMarker, rc::Retained};
use objc2_app_kit::{
    NSBackingStoreType, NSBitmapImageRep, NSColor, NSDeviceRGBColorSpace, NSEvent, NSImage,
    NSImageView, NSPanel, NSScreen, NSStatusWindowLevel, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use tiny_skia::Pixmap;

use super::{Monitor, super::Position};

pub struct Window {
    panel: Retained<NSPanel>,
    image: Retained<NSImageView>,
    mtm: MainThreadMarker,
}

impl Window {
    pub fn new() -> Result<Self> {
        let mtm = MainThreadMarker::new().context("the layer overlay needs the main thread")?;
        let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0));
        let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
            mtm.alloc(), frame, NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
            NSBackingStoreType::Buffered, false,
        );
        panel.setBecomesKeyOnlyIfNeeded(true);
        panel.setHidesOnDeactivate(false);
        panel.setCanHide(false);
        panel.setOpaque(false);
        panel.setBackgroundColor(Some(&NSColor::clearColor()));
        panel.setHasShadow(false);
        panel.setIgnoresMouseEvents(true);
        panel.setExcludedFromWindowsMenu(true);
        panel.setLevel(NSStatusWindowLevel);
        panel.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle);
        let image = NSImageView::initWithFrame(mtm.alloc(), frame);
        panel.setContentView(Some(&image));
        Ok(Self { panel, image, mtm })
    }

    pub fn monitor(&mut self) -> Result<Monitor> {
        let mouse = NSEvent::mouseLocation();
        let screens = NSScreen::screens(self.mtm);
        let screen = screens.iter().find(|screen| {
            let rect = screen.frame();
            mouse.x >= rect.origin.x && mouse.x < rect.origin.x + rect.size.width
                && mouse.y >= rect.origin.y && mouse.y < rect.origin.y + rect.size.height
        }).or_else(|| NSScreen::mainScreen(self.mtm)).context("no attached display")?;
        let rect = screen.visibleFrame();
        Ok(Monitor { x: rect.origin.x as i32, y: rect.origin.y as i32,
            width: rect.size.width as u32, height: rect.size.height as u32,
            scale: screen.backingScaleFactor() as f32 })
    }

    pub fn show(&mut self, frame: &Pixmap, monitor: Monitor, position: Position) -> Result<()> {
        let w = isize::try_from(frame.width())?;
        let h = isize::try_from(frame.height())?;
        // Null planes make AppKit allocate its own premultiplied RGBA buffer.
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(), ptr::null_mut(), w, h, 8, 4, true, false,
                NSDeviceRGBColorSpace, w * 4, 32,
            )
        }.context("allocating overlay bitmap")?;
        let data = bitmap.bitmapData();
        ensure!(!data.is_null(), "AppKit did not allocate bitmap storage");
        // The bitmap owns h rows of w*4 bytes and cannot alias the Rust frame.
        unsafe { ptr::copy_nonoverlapping(frame.data().as_ptr(), data, frame.data().len()); }
        let scale = f64::from(monitor.scale);
        let size = NSSize::new(f64::from(frame.width()) / scale, f64::from(frame.height()) / scale);
        bitmap.setSize(size);
        let image = NSImage::initWithSize(NSImage::alloc(), size);
        image.addRepresentation(&bitmap);
        let x = f64::from(monitor.x) + (f64::from(monitor.width) - size.width) / 2.0;
        let dy = f64::from(monitor.height) - size.height;
        let y = f64::from(monitor.y) + match position {
            Position::Top => dy - 24.0,
            Position::Center => dy / 2.0,
            Position::Bottom => 24.0,
        };
        self.panel.setFrame_display(NSRect::new(NSPoint::new(x.round(), y.round()), size), false);
        self.image.setImage(Some(&image));
        self.panel.orderFrontRegardless();
        Ok(())
    }

    pub fn hide(&mut self) { self.panel.orderOut(None); }
}
