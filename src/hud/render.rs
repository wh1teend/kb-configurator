use std::collections::BTreeMap;

use anyhow::{Context, Result};
use cosmic_text::{Align, Attrs, Buffer, Color, Ellipsize, EllipsizeHeightLimit, FontSystem, Metrics, Shaping, SwashCache, Weight, Wrap};
use tiny_skia::{FillRule, Paint, PathBuilder, Pixmap, Transform};

use super::{Key, Layer, Layout, Legend, Settings, color, window::Monitor};

pub struct Renderer { fonts: FontSystem, cache: SwashCache, text: Buffer }

impl Renderer {
    pub fn new() -> Self {
        let mut fonts = FontSystem::new();
        let mut text = Buffer::new(&mut fonts, Metrics::new(12.0, 16.0));
        text.set_wrap(Wrap::None);
        text.set_ellipsize(Ellipsize::End(EllipsizeHeightLimit::Lines(1)));
        Self { fonts, cache: SwashCache::new(), text }
    }

    pub fn draw(&mut self, layout: &Layout, layer: &Layer, settings: &Settings, monitor: Monitor) -> Result<Pixmap> {
        let mut x_min = f32::INFINITY;
        let mut y_min = f32::INFINITY;
        let mut x_max = f32::NEG_INFINITY;
        let mut y_max = f32::NEG_INFINITY;
        for key in &layout.keys {
            let rotation = Rotation::from_key(key);
            for (x, y) in [(key.x, key.y), (key.x + key.w, key.y), (key.x, key.y + key.h), (key.x + key.w, key.y + key.h)] {
                let (x, y) = rotation.point(x, y);
                x_min = x_min.min(x); x_max = x_max.max(x);
                y_min = y_min.min(y); y_max = y_max.max(y);
            }
        }
        let scale = monitor.scale;
        let unit = (44.0 * settings.size)
            .min((monitor.width as f32 * 0.90) / (x_max - x_min + 1.0))
            .min((monitor.height as f32 * 0.50) / (y_max - y_min + 1.75)) * scale;
        let margin = 0.42 * unit;
        let header = 1.25 * unit;
        let grid_w = (x_max - x_min) * unit;
        let content_w = grid_w.max((142.0 * scale).min(monitor.width as f32 * scale * 0.6));
        let width = (content_w + margin * 2.0).ceil() as u32;
        let height = ((y_max - y_min) * unit + header + margin).ceil() as u32;
        let mut frame = Pixmap::new(width, height).context("allocating layer overlay bitmap")?;
        let accent = color(&layer.color).context("invalid HUD layer accent")?;
        let pane = (0.0, 0.0, width as f32, height as f32);
        rounded(&mut frame, pane, 13.0 * scale, [62, 73, 85, 255], Transform::identity());
        rounded(&mut frame, (scale, scale, pane.2 - 2.0 * scale, pane.3 - 2.0 * scale), 12.0 * scale,
            [21, 29, 37, 255], Transform::identity());
        let marker = 0.22 * unit;
        rounded(&mut frame, (margin, margin + 0.12 * unit, marker, marker), marker * 0.25,
            [accent[0], accent[1], accent[2], 255], Transform::identity());
        let level = format!("Layer {:02}", layer.index);
        let title = if layer.name.trim().is_empty() { level.as_str() } else { layer.name.as_str() };
        let style = Glyph { color: [239, 244, 248], weight: Weight::SEMIBOLD, align: Align::Left };
        let label_x = margin + marker + 0.18 * unit;
        self.label(&mut frame, title, (label_x, margin, content_w - (label_x - margin) - 1.6 * unit, 0.43 * unit), style);
        self.label(&mut frame, &level, (margin, margin + 0.08 * unit, content_w, 0.27 * unit),
            Glyph { color: [165, 183, 198], weight: Weight::MEDIUM, align: Align::Right });
        let ox = margin + (content_w - grid_w) / 2.0 - x_min * unit;
        let oy = header - y_min * unit;
        for key in &layout.keys {
            let rotation = Rotation::from_key(key);
            let transform = Transform::from_rotate_at(key.r, ox + key.rx * unit, oy + key.ry * unit);
            let gap = 0.045 * unit;
            let x = ox + key.x * unit + gap;
            let y = oy + key.y * unit + gap;
            let w = key.w * unit - 2.0 * gap;
            let h = key.h * unit - 2.0 * gap;
            let radius = 0.105 * unit;
            let legend = layer.legends.get(&key.id).filter(|legend| !legend.label.is_empty() || legend.sub.as_deref().is_some_and(|s| !s.is_empty()));
            let outline = if legend.is_some() { [72, 87, 101, 255] } else { [48, 61, 72, 255] };
            rounded(&mut frame, (x, y, w, h), radius, outline, transform);
            let border = scale.min((w.min(h)) / 4.0);
            let fill = if legend.is_some() { [36, 49, 60, 255] } else { [27, 37, 46, 255] };
            rounded(&mut frame, (x + border, y + border, w - 2.0 * border, h - 2.0 * border), radius - border, fill, transform);
            if let Some(legend) = legend {
                let (cx, cy) = rotation.point(key.x + key.w * 0.5, key.y + key.h * 0.5);
                let cx = ox + cx * unit;
                let cy = oy + cy * unit;
                let font = (0.30 * unit).min(w.min(h) * 0.42);
                let sub = legend.sub.as_deref().filter(|s| !s.is_empty());
                let half_h = if sub.is_some() { font * 0.95 } else { font * 0.62 };
                // Fit the horizontal text strip inside the rotated key, leaving an inset.
                let (sin, cos) = (rotation.sin.abs(), rotation.cos.abs());
                let inset = border + 0.022 * unit;
                let half_w = ((w * 0.5 - inset - half_h * sin) / cos.max(1e-5))
                    .min((h * 0.5 - inset - half_h * cos) / sin.max(1e-5));
                let text_w = (half_w * 2.0).max(0.0);
                let y = cy - half_h;
                self.label(&mut frame, &legend.label, (cx - text_w / 2.0, y, text_w, font),
                    Glyph { color: [241, 246, 250], weight: Weight::SEMIBOLD, align: Align::Center });
                if let Some(sub) = sub {
                    self.label(&mut frame, sub, (cx - text_w / 2.0, y + font * 1.0, text_w, font * 0.77),
                        Glyph { color: [179, 199, 214], weight: Weight::NORMAL, align: Align::Center });
                }
            }
        }
        if settings.opacity < 1.0 {
            let alpha = (255.0 * settings.opacity).round() as u16;
            for byte in frame.data_mut() { *byte = ((u16::from(*byte) * alpha + 127) / 255) as u8; }
        }
        Ok(frame)
    }

    fn label(&mut self, frame: &mut Pixmap, text: &str, (x, y, width, size): (f32, f32, f32, f32), style: Glyph) {
        if text.is_empty() || width < 2.0 || size < 4.0 { return; }
        self.text.set_metrics(Metrics::new(size, size * 1.22));
        self.text.set_size(Some(width), None);
        self.text.set_text(text, &Attrs::new().weight(style.weight), Shaping::Advanced, Some(style.align));
        let x = x.round() as i32;
        let y = y.round() as i32;
        let width = width.ceil() as i32;
        let stride = frame.width() as usize;
        let bitmap_h = frame.height() as i32;
        let pixels = frame.data_mut();
        let [r, g, b] = style.color;
        self.text.draw(&mut self.fonts, &mut self.cache, Color::rgb(r, g, b), |dx, dy, w, h, color| {
            let [r, g, b, a] = color.as_rgba();
            let alpha = u16::from(a);
            for row in (y + dy).max(0)..(y + dy + h as i32).min(bitmap_h) {
                for col in (x + dx).max(x).max(0)..(x + dx + w as i32).min(x + width).min(stride as i32) {
                    let p = (row as usize * stride + col as usize) * 4;
                    for (out, source) in pixels[p..p + 4].iter_mut().zip([r, g, b, 255]) {
                        *out = ((u16::from(source) * alpha + u16::from(*out) * (255 - alpha) + 127) / 255) as u8;
                    }
                }
            }
        });
    }
}

struct Glyph { color: [u8; 3], weight: Weight, align: Align }

struct Rotation { x: f32, y: f32, sin: f32, cos: f32 }

impl Rotation {
    fn from_key(key: &Key) -> Self {
        let (sin, cos) = key.r.to_radians().sin_cos();
        Self { x: key.rx, y: key.ry, sin, cos }
    }

    fn point(&self, x: f32, y: f32) -> (f32, f32) {
        let dx = x - self.x;
        let dy = y - self.y;
        (self.x + dx * self.cos - dy * self.sin, self.y + dx * self.sin + dy * self.cos)
    }
}

fn rounded(frame: &mut Pixmap, (l, t, w, h): (f32, f32, f32, f32), radius: f32, rgba: [u8; 4], transform: Transform) {
    let r = radius.clamp(0.0, w.min(h) * 0.5);
    let (x, y) = (l + w, t + h);
    let mut path = PathBuilder::new();
    path.move_to(l + r, t);
    path.line_to(x - r, t); path.quad_to(x, t, x, t + r);
    path.line_to(x, y - r); path.quad_to(x, y, x - r, y);
    path.line_to(l + r, y); path.quad_to(l, y, l, y - r);
    path.line_to(l, t + r); path.quad_to(l, t, l + r, t);
    path.close();
    if let Some(path) = path.finish() {
        let mut paint = Paint::default();
        paint.set_color_rgba8(rgba[0], rgba[1], rgba[2], rgba[3]);
        frame.fill_path(&path, &paint, FillRule::Winding, transform, None);
    }
}

pub fn demo_layout() -> Layout {
    let mut keys = Vec::new();
    for half in 0..2 {
        for row in 0..3 {
            for col in 0usize..5 {
                let x = col as f32 + half as f32 * 6.4;
                let y = row as f32 + [0.38, 0.12, 0.0, 0.10, 0.32][if half == 0 { col } else { 4 - col }];
                keys.push(Key { id: format!("{half}-{row}-{col}"), x, y, w: 1.0, h: 1.0, r: 0.0, rx: 0.0, ry: 0.0 });
            }
        }
    }
    for (id, x, r) in [("thumb-l1", 3.0, -16.0), ("thumb-l2", 4.15, -28.0), ("thumb-r1", 6.25, 28.0), ("thumb-r2", 7.4, 16.0)] {
        keys.push(Key { id: id.into(), x, y: 3.40, w: 1.0, h: 1.1, r, rx: x + 0.5, ry: 3.95 });
    }
    let legends = |pairs: &[(&str, &str, Option<&str>)]| pairs.iter().map(|&(id, label, sub)|
        (id.into(), Legend { label: label.into(), sub: sub.map(str::to_owned) })
    ).collect::<BTreeMap<_, _>>();
    let layers = vec![
        Layer { index: 1, name: "Navigation".into(), color: "#efbe72".into(), legends: legends(&[
            ("0-0-1", "Home", None), ("0-0-2", "End", None), ("0-1-1", "PgUp", None), ("0-1-2", "PgDn", None),
            ("1-0-2", "↑", None), ("1-1-1", "←", None), ("1-1-2", "↓", None), ("1-1-3", "→", None),
            ("0-2-1", "Undo", Some("⌘ Z")), ("0-2-2", "Redo", None), ("thumb-l2", "Esc", None), ("thumb-r1", "Enter", None),
        ]) },
        Layer { index: 2, name: "Symbols & numbers".into(), color: "#70cca9".into(), legends: legends(&[
            ("0-0-0", "{", None), ("0-0-1", "}", None), ("0-0-2", "[", None), ("0-0-3", "]", None),
            ("0-1-0", "!", None), ("0-1-1", "@", None), ("0-1-2", "#", None), ("0-1-3", "$", None),
            ("1-0-1", "7", None), ("1-0-2", "8", None), ("1-0-3", "9", None), ("1-1-1", "4", None),
            ("1-1-2", "5", None), ("1-1-3", "6", None), ("1-2-1", "1", None), ("1-2-2", "2", None),
            ("1-2-3", "3", None), ("thumb-r1", "0", None), ("thumb-r2", "·", None), ("thumb-l2", "€", None),
        ]) },
    ];
    Layout { vid: 0xA8F8, pid: 0xD300, name: "Demonstration keyboard".into(), keys, layers }
}
