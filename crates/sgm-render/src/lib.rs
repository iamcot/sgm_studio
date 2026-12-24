//! Turns an SGM Studio document into pixels.
//!
//! The same code renders the preview and the exported file, on desktop and in WebAssembly, so
//! what the user sees is what they export. It is a CPU renderer (tiny-skia + cosmic-text);
//! a GPU path can come later behind the same API.

use cosmic_text::{Attrs, Buffer, Family, FontSystem, Metrics, Shaping, SwashCache, Weight};
use sgm_core::{
    path::{parse_path, Segment},
    Adjust, Color, Content, Crop, Document, FontWeight, Frame, Image, ImageFit, ImageMask, Layer,
    Motion, Shape, ShapeKind, Text, TextAlign, Vector,
};
use std::collections::HashMap;
use tiny_skia::{
    FillRule, Paint, PathBuilder, Pixmap, PixmapPaint, Rect, Stroke as SkStroke, Transform,
};

pub mod brush;
pub mod export;
pub mod project;

/// Family name inside the bundled font files.
pub const DEFAULT_FAMILY: &str = "Be Vietnam Pro";

const FONT_REGULAR: &[u8] = include_bytes!("../../../assets/fonts/BeVietnamPro-Regular.ttf");
const FONT_BOLD: &[u8] = include_bytes!("../../../assets/fonts/BeVietnamPro-Bold.ttf");
const FONT_EXTRA_BOLD: &[u8] = include_bytes!("../../../assets/fonts/BeVietnamPro-ExtraBold.ttf");

/// More bundled families (SIL Open Font License), all with Vietnamese letters. Layers pick
/// one by name in `Text::font`; anything else falls back to [`DEFAULT_FAMILY`].
pub const FAMILIES: &[&str] = &[
    DEFAULT_FAMILY,
    "Nunito",
    "Playfair Display",
    "Dancing Script",
];
const EXTRA_FONTS: &[&[u8]] = &[
    include_bytes!("../../../assets/fonts/Nunito-Regular.ttf"),
    include_bytes!("../../../assets/fonts/Nunito-ExtraBold.ttf"),
    include_bytes!("../../../assets/fonts/PlayfairDisplay-Regular.ttf"),
    include_bytes!("../../../assets/fonts/PlayfairDisplay-Bold.ttf"),
    include_bytes!("../../../assets/fonts/DancingScript-Bold.ttf"),
];

#[derive(Debug, thiserror::Error)]
pub enum RenderError {
    #[error("could not decode image {0:?}: {1}")]
    BadImage(String, String),
    #[error("could not encode the file: {0}")]
    Encode(String),
    #[error("output size {0}x{1} is too large")]
    TooLarge(u32, u32),
    #[error("scale {0} must be a number above 0")]
    BadScale(f32),
}

pub struct Renderer {
    fonts: FontSystem,
    glyphs: SwashCache,
    assets: HashMap<String, Pixmap>,
    /// Cropped and colour-adjusted images, so a re-render doesn't redo the work.
    prepared: HashMap<String, Pixmap>,
}

impl Default for Renderer {
    fn default() -> Self {
        Self::new()
    }
}

impl Renderer {
    /// A renderer with the bundled Vietnamese fonts and no system fonts, so output is the same
    /// on every platform.
    pub fn new() -> Self {
        let mut db = cosmic_text::fontdb::Database::new();
        for data in [FONT_REGULAR, FONT_BOLD, FONT_EXTRA_BOLD]
            .iter()
            .chain(EXTRA_FONTS)
        {
            db.load_font_data(data.to_vec());
        }
        Self {
            fonts: FontSystem::new_with_locale_and_db("vi-VN".to_string(), db),
            glyphs: SwashCache::new(),
            assets: HashMap::new(),
            prepared: HashMap::new(),
        }
    }

    /// Adds an extra font (TTF or OTF).
    pub fn add_font(&mut self, data: Vec<u8>) {
        self.fonts.db_mut().load_font_data(data);
    }

    /// Stores a PNG under `id`, for image layers whose `asset` is that id.
    pub fn add_png_asset(&mut self, id: &str, png: &[u8]) -> Result<(), RenderError> {
        let pixmap =
            Pixmap::decode_png(png).map_err(|e| RenderError::BadImage(id.into(), e.to_string()))?;
        self.insert_asset(id, pixmap);
        Ok(())
    }

    fn insert_asset(&mut self, id: &str, pixmap: Pixmap) {
        let prefix = format!("{id}|");
        self.prepared.retain(|k, _| !k.starts_with(&prefix));
        self.assets.insert(id.to_string(), pixmap);
    }

    /// Every stored image id.
    pub fn asset_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.assets.keys().cloned().collect();
        ids.sort();
        ids
    }

    pub fn has_asset(&self, id: &str) -> bool {
        self.assets.contains_key(id)
    }

    /// Width and height in pixels of a stored image.
    pub fn asset_size(&self, id: &str) -> Option<(u32, u32)> {
        self.assets.get(id).map(|p| (p.width(), p.height()))
    }

    /// Straight RGBA pixels of a stored image.
    pub fn asset_rgba(&self, id: &str) -> Option<(u32, u32, Vec<u8>)> {
        let p = self.assets.get(id)?;
        Some((p.width(), p.height(), demultiply(p)))
    }

    /// Stores straight RGBA pixels under `id`.
    pub fn add_rgba_asset(
        &mut self,
        id: &str,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<(), RenderError> {
        let bad = || RenderError::BadImage(id.into(), "wrong size".into());
        if rgba.len() != (width as usize) * (height as usize) * 4 {
            return Err(bad());
        }
        let mut pixmap = Pixmap::new(width, height).ok_or_else(bad)?;
        for (dst, px) in pixmap.pixels_mut().iter_mut().zip(rgba.as_chunks::<4>().0) {
            *dst = tiny_skia::ColorU8::from_rgba(px[0], px[1], px[2], px[3]).premultiply();
        }
        self.insert_asset(id, pixmap);
        Ok(())
    }

    /// PNG bytes of a stored image, to save it with the document.
    pub fn asset_png(&self, id: &str) -> Option<Vec<u8>> {
        self.assets.get(id)?.encode_png().ok()
    }

    /// Renders the document at `scale` (1.0 = canvas size in pixels).
    pub fn render(&mut self, doc: &Document, scale: f32) -> Result<Pixmap, RenderError> {
        self.render_frame(doc, scale, None, false)
    }

    /// One moment `t` of a video: only layers whose time covers `t` are drawn. With
    /// `transparent` the background is left clear, so the layers can go over a video frame.
    pub fn render_frame(
        &mut self,
        doc: &Document,
        scale: f32,
        t: Option<u64>,
        transparent: bool,
    ) -> Result<Pixmap, RenderError> {
        // A window squeezed to nothing asks for scale 0; drawing text at size 0 would panic.
        if !(scale.is_finite() && scale > 0.0) {
            return Err(RenderError::BadScale(scale));
        }
        let w = ((doc.width as f32) * scale).round().max(1.0) as u32;
        let h = ((doc.height as f32) * scale).round().max(1.0) as u32;
        let mut canvas = Pixmap::new(w, h).ok_or(RenderError::TooLarge(w, h))?;
        if !transparent {
            canvas.fill(sk_color(doc.background));
        }
        let end = doc.timeline_ms();
        for layer in doc
            .layers
            .iter()
            .filter(|l| l.visible && l.opacity > 0.0 && l.shows_at(t))
        {
            let motion = match t {
                Some(t) => layer.motion_at(t, end),
                None => Motion::STILL,
            };
            if motion.alpha <= 0.0 || motion.scale <= 0.0 {
                continue;
            }
            if motion.reveal < 1.0 {
                if let Content::Text(text) = &layer.content {
                    let n = text.text.chars().count();
                    // Whole letters only, never half of one.
                    let shown = ((n as f32) * motion.reveal) as usize;
                    if shown == 0 {
                        continue;
                    }
                    let mut typed = layer.clone();
                    if let Content::Text(tt) = &mut typed.content {
                        tt.text = text.text.chars().take(shown).collect();
                    }
                    self.draw_layer_moving(&mut canvas, &typed, scale, motion);
                    continue;
                }
            }
            self.draw_layer_moving(&mut canvas, layer, scale, motion);
        }
        if let Some(cap) = t.and_then(|t| doc.caption_at(t)) {
            self.draw_caption(&mut canvas, doc, &cap.text, cap.position, scale);
        }
        Ok(canvas)
    }

    pub fn render_png(&mut self, doc: &Document, scale: f32) -> Result<Vec<u8>, RenderError> {
        self.render(doc, scale)?
            .encode_png()
            .map_err(|e| RenderError::Encode(e.to_string()))
    }

    /// Straight (not premultiplied) RGBA bytes, the layout an HTML canvas `ImageData` wants.
    pub fn render_rgba(&mut self, doc: &Document, scale: f32) -> Result<Vec<u8>, RenderError> {
        let pixmap = self.render(doc, scale)?;
        Ok(demultiply(&pixmap))
    }

    /// `render_frame` as straight RGBA bytes.
    pub fn render_frame_rgba(
        &mut self,
        doc: &Document,
        scale: f32,
        t: Option<u64>,
        transparent: bool,
    ) -> Result<Vec<u8>, RenderError> {
        let pixmap = self.render_frame(doc, scale, t, transparent)?;
        Ok(demultiply(&pixmap))
    }

    /// Draws a layer with an animation's fade, offset and scale applied on top.
    fn draw_layer_moving(
        &mut self,
        canvas: &mut Pixmap,
        layer: &Layer,
        scale: f32,
        motion: Motion,
    ) {
        let f = layer.frame;
        let lw = (f.w * scale).ceil().max(1.0) as u32;
        let mut lh = (f.h * scale).ceil().max(1.0) as u32;
        // Text grows downwards past its frame instead of being cut off, like most design tools.
        let mut text_layout = None;
        // Room above the first line: stacked Vietnamese accents (Ề, Ẫ…) can rise above it.
        let mut top = 0.0f32;
        if let Content::Text(t) = &layer.content {
            let buffer = self.layout_text(t, lw as f32, scale);
            let height = buffer_height(&buffer);
            let lift = arc_lift(t, lw as f32, scale);
            top = (t.font_size * scale * 0.4).ceil();
            lh = lh.max((height + lift).ceil() as u32) + top as u32;
            text_layout = Some((buffer, lift));
        }
        let Some(mut local) = Pixmap::new(lw, lh) else {
            return;
        };
        match &layer.content {
            Content::Shape(s) => draw_shape(&mut local, s, scale),
            Content::Text(t) => {
                if let Some((mut buffer, lift)) = text_layout {
                    if t.curve != 0.0 {
                        self.draw_text_curved(&mut local, &buffer, t, lift, top);
                    } else {
                        self.draw_text(&mut local, &mut buffer, t.color, top as i32);
                    }
                }
            }
            Content::Image(i) => self.draw_image(&mut local, i, scale),
            Content::Vector(v) => draw_vector(&mut local, v),
        }

        // Effects that reach past the frame: outlines and the shadow. Give them room.
        let outline = match &layer.content {
            Content::Image(i) => i.outline,
            Content::Text(t) => t.stroke,
            _ => None,
        }
        .filter(|o| o.width > 0.0);
        let shadow = layer.shadow;
        let mut pad = outline.map(|o| o.width * scale).unwrap_or(0.0);
        if let Some(sh) = shadow {
            pad += (sh.x.abs().max(sh.y.abs()) + sh.blur * 2.0) * scale;
        }
        let pad = if pad > 0.0 { pad.ceil() + 1.0 } else { 0.0 };
        if pad > 0.0 {
            let p = pad as u32;
            let Some(mut padded) = Pixmap::new(lw + 2 * p, lh + 2 * p) else {
                return;
            };
            padded.draw_pixmap(
                p as i32,
                p as i32,
                local.as_ref(),
                &PixmapPaint::default(),
                Transform::identity(),
                None,
            );
            if let Some(o) = outline {
                add_outline(&mut padded, o.color, o.width * scale);
            }
            if let Some(sh) = shadow {
                add_shadow(&mut padded, sh, scale);
            }
            local = padded;
        }

        let cx = (f.x + f.w / 2.0) * scale;
        let cy = (f.y + f.h / 2.0) * scale;
        let (sx, sy) = (
            if layer.flip_x { -1.0 } else { 1.0 },
            if layer.flip_y { -1.0 } else { 1.0 },
        );
        let transform = Transform::from_translate(f.x * scale - pad, f.y * scale - pad - top)
            .post_translate(-cx, -cy)
            .post_scale(sx, sy)
            .post_translate(cx, cy)
            .post_concat(rotate_at(layer.rotation, cx, cy))
            .post_translate(-cx, -cy)
            .post_scale(motion.scale, motion.scale)
            .post_translate(cx + motion.dx * scale, cy + motion.dy * scale);
        let paint = PixmapPaint {
            opacity: (layer.opacity * motion.alpha).clamp(0.0, 1.0),
            quality: tiny_skia::FilterQuality::Bilinear,
            ..PixmapPaint::default()
        };
        canvas.draw_pixmap(0, 0, local.as_ref(), &paint, transform, None);
    }

    /// Draws one subtitle line in the document's caption style, centred across the frame.
    fn draw_caption(
        &mut self,
        canvas: &mut Pixmap,
        doc: &Document,
        words: &str,
        position: Option<f32>,
        scale: f32,
    ) {
        if words.trim().is_empty() || doc.is_hidden(sgm_core::Track::Captions) {
            return;
        }
        let style = doc.caption_style.clone().unwrap_or_default();
        let (w, h) = (doc.width as f32, doc.height as f32);
        let font_size = (style.size * w).max(4.0);
        let text = Text {
            text: words.to_string(),
            font_size,
            color: style.color,
            stroke: style.stroke.filter(|s| s.width > 0.0),
            curve: 0.0,
            letter_spacing: 0.0,
            font: style.font.clone(),
            weight: if style.bold {
                FontWeight::ExtraBold
            } else {
                FontWeight::Regular
            },
            align: TextAlign::Center,
            line_height: 1.2,
        };
        let max_w = w * 0.86;
        let (tw, th) = self.measure_text_size(&text, max_w);
        let at = position.unwrap_or(style.position).clamp(0.0, 1.0);
        let y = (at * h - th / 2.0).clamp(0.0, (h - th).max(0.0));
        if let Some(bg) = style.background {
            let pad = font_size * 0.35;
            let bw = tw + pad * 2.0;
            let shape = Layer::new(
                "caption-box",
                Frame::new((w - bw) / 2.0, y - pad * 0.6, bw, th + pad * 1.2),
                Content::Shape(Shape {
                    shape: ShapeKind::Rect,
                    fill: bg,
                    corner_radius: font_size * 0.3,
                    stroke: None,
                }),
            );
            self.draw_layer_moving(canvas, &shape, scale, Motion::STILL);
        }
        let layer = Layer::new(
            "caption",
            Frame::new((w - max_w) / 2.0, y, max_w, th),
            Content::Text(text),
        );
        self.draw_layer_moving(canvas, &layer, scale, Motion::STILL);
    }

    /// Widest line and total height, in canvas pixels, of `t` laid out `width` wide.
    pub fn measure_text_size(&mut self, t: &Text, width: f32) -> (f32, f32) {
        let buffer = self.layout_text(t, width, 1.0);
        let wide = buffer
            .layout_runs()
            .map(|run| run.line_w)
            .fold(0.0, f32::max);
        (wide, buffer_height(&buffer))
    }

    /// Height in canvas pixels that `t` needs when laid out in a box `width` wide.
    pub fn measure_text_height(&mut self, t: &Text, width: f32) -> f32 {
        let buffer = self.layout_text(t, width, 1.0);
        buffer_height(&buffer)
    }

    fn layout_text(&mut self, t: &Text, width_px: f32, scale: f32) -> Buffer {
        let size = t.font_size * scale;
        let metrics = Metrics::new(size, size * t.line_height);
        let mut buffer = Buffer::new(&mut self.fonts, metrics);
        buffer.set_size(Some(width_px), None);
        let weight = match t.weight {
            FontWeight::Regular => Weight::NORMAL,
            FontWeight::Bold => Weight::BOLD,
            FontWeight::ExtraBold => Weight::EXTRA_BOLD,
        };
        let family = if FAMILIES.contains(&t.font.as_str()) {
            t.font.as_str()
        } else {
            DEFAULT_FAMILY
        };
        let attrs = Attrs::new()
            .family(Family::Name(family))
            .weight(weight)
            .letter_spacing(t.letter_spacing);
        let align = match t.align {
            TextAlign::Left => cosmic_text::Align::Left,
            TextAlign::Center => cosmic_text::Align::Center,
            TextAlign::Right => cosmic_text::Align::Right,
        };
        buffer.set_text(&t.text, &attrs, Shaping::Advanced, Some(align));
        buffer.shape_until_scroll(&mut self.fonts, false);
        buffer
    }

    fn draw_text(&mut self, target: &mut Pixmap, buffer: &mut Buffer, c: Color, top: i32) {
        let color = cosmic_text::Color::rgba(c.r, c.g, c.b, c.a);
        let (tw, th) = (target.width() as i32, target.height() as i32);
        let data = target.data_mut();
        buffer.draw(&mut self.fonts, &mut self.glyphs, color, |x, y, w, h, c| {
            let y = y + top;
            for py in y..y + h as i32 {
                for px in x..x + w as i32 {
                    if px >= 0 && py >= 0 && px < tw && py < th {
                        blend_pixel(data, ((py * tw + px) * 4) as usize, c);
                    }
                }
            }
        });
    }

    /// Draws laid-out text bent along an arc (see [`Text::curve`]). Each glyph is turned to
    /// follow the circle; lines further from the centre sit on smaller or larger circles.
    fn draw_text_curved(
        &mut self,
        target: &mut Pixmap,
        buffer: &Buffer,
        t: &Text,
        lift: f32,
        top: f32,
    ) {
        let width = target.width() as f32;
        let Some(arc) = Arc::new(t.curve, width) else {
            return;
        };
        let c = t.color;
        let first_baseline = buffer.layout_runs().next().map(|r| r.line_y).unwrap_or(0.0);
        // For a smile (∪) the ends rise, so the middle moves down by the arc's height.
        let y_ref = first_baseline + top + if t.curve < 0.0 { lift } else { 0.0 };
        for run in buffer.layout_runs() {
            let line_offset = run.line_y - first_baseline;
            for g in run.glyphs {
                let phys = g.physical((0.0, 0.0), 1.0);
                let Some(img) = self
                    .glyphs
                    .get_image(&mut self.fonts, phys.cache_key)
                    .as_ref()
                else {
                    continue;
                };
                let (gw, gh) = (img.placement.width, img.placement.height);
                if gw == 0 || gh == 0 {
                    continue;
                }
                let Some(mut glyph) = Pixmap::new(gw, gh) else {
                    continue;
                };
                for (i, px) in glyph.pixels_mut().iter_mut().enumerate() {
                    let a = match img.content {
                        cosmic_text::SwashContent::Mask => img.data[i] as u32,
                        _ => img.data.get(i * 4 + 3).copied().unwrap_or(0) as u32,
                    };
                    let a = a * c.a as u32 / 255;
                    *px = tiny_skia::ColorU8::from_rgba(c.r, c.g, c.b, a as u8).premultiply();
                }
                // Place the glyph on the arc at its centre along the line.
                let along = g.x + g.w / 2.0;
                let (px, py, angle) = arc.place(along, line_offset, y_ref);
                let left =
                    phys.x as f32 + img.placement.left as f32 - g.x - g.w / 2.0 + g.x.fract();
                let top = phys.y as f32 - img.placement.top as f32;
                let tr = Transform::from_translate(left, top)
                    .post_concat(rotate_at(angle.to_degrees(), 0.0, 0.0))
                    .post_translate(px, py);
                let paint = PixmapPaint {
                    quality: tiny_skia::FilterQuality::Bilinear,
                    ..PixmapPaint::default()
                };
                target.draw_pixmap(0, 0, glyph.as_ref(), &paint, tr, None);
            }
        }
    }

    fn draw_image(&mut self, target: &mut Pixmap, img: &Image, scale: f32) {
        let (tw, th) = (target.width() as f32, target.height() as f32);
        let Some(src) = self.prepared_image(img) else {
            draw_missing(target);
            return;
        };
        let (sw, sh) = (src.width() as f32, src.height() as f32);
        let (sx, sy) = match img.fit {
            ImageFit::Fill => (tw / sw, th / sh),
            ImageFit::Cover => {
                let s = (tw / sw).max(th / sh);
                (s, s)
            }
            ImageFit::Contain => {
                let s = (tw / sw).min(th / sh);
                (s, s)
            }
        };
        let tx = (tw - sw * sx) / 2.0;
        let ty = (th - sh * sy) / 2.0;
        let paint = PixmapPaint {
            quality: tiny_skia::FilterQuality::Bilinear,
            ..PixmapPaint::default()
        };
        target.draw_pixmap(
            0,
            0,
            src.as_ref(),
            &paint,
            Transform::from_row(sx, 0.0, 0.0, sy, tx, ty),
            None,
        );

        // Cut to the frame shape, then draw its border.
        let shaped = img.mask != ImageMask::Rect || img.corner_radius > 0.0;
        let border_w = img.border.map(|b| b.width * scale).unwrap_or(0.0);
        if !shaped && border_w <= 0.0 {
            return;
        }
        let Some(full) = Rect::from_xywh(0.0, 0.0, tw, th) else {
            return;
        };
        if shaped {
            if let Some(path) = mask_path(img.mask, full, img.corner_radius * scale) {
                if let Some(mut mask) = tiny_skia::Mask::new(target.width(), target.height()) {
                    mask.fill_path(&path, FillRule::Winding, true, Transform::identity());
                    target.apply_mask(&mask);
                }
            }
        }
        if let Some(b) = img.border.filter(|_| border_w > 0.0) {
            let inset = border_w / 2.0;
            let Some(r) = Rect::from_xywh(
                inset,
                inset,
                (tw - border_w).max(1.0),
                (th - border_w).max(1.0),
            ) else {
                return;
            };
            let radius = (img.corner_radius * scale - inset).max(0.0);
            if let Some(path) = mask_path(img.mask, r, radius) {
                let mut paint = Paint {
                    anti_alias: true,
                    ..Paint::default()
                };
                paint.set_color(sk_color(b.color));
                let stroke = SkStroke {
                    width: border_w,
                    line_join: tiny_skia::LineJoin::Round,
                    ..SkStroke::default()
                };
                target.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
            }
        }
    }

    /// The source image with crop and colour adjustments applied, cached between renders.
    fn prepared_image(&mut self, img: &Image) -> Option<Pixmap> {
        let crop = img.crop.filter(|c| *c != Crop::FULL);
        let key = format!(
            "{}|{:?}|{:?}",
            img.asset,
            crop.map(|c| [c.x, c.y, c.w, c.h].map(f32::to_bits)),
            [
                img.adjust.brightness,
                img.adjust.contrast,
                img.adjust.saturation,
                img.adjust.warmth
            ]
            .map(f32::to_bits)
        );
        let luts = img.curves.luts();
        let key = match &luts {
            // The tables say everything the curves do, and hash cheaply into the key.
            Some(l) => format!("{key}|{:x}", fnv(l.as_flattened())),
            None => key,
        };
        if let Some(p) = self.prepared.get(&key) {
            return Some(p.clone());
        }
        let full = self.assets.get(&img.asset)?;
        let mut out = match crop {
            Some(c) => {
                let (fw, fh) = (full.width() as f32, full.height() as f32);
                let x = (c.x * fw).round().clamp(0.0, fw - 1.0);
                let y = (c.y * fh).round().clamp(0.0, fh - 1.0);
                let w = (c.w * fw).round().clamp(1.0, fw - x);
                let h = (c.h * fh).round().clamp(1.0, fh - y);
                let rect = tiny_skia::IntRect::from_xywh(x as i32, y as i32, w as u32, h as u32)?;
                full.clone_rect(rect)?
            }
            None => full.clone(),
        };
        if !img.adjust.is_neutral() {
            adjust_colors(&mut out, &img.adjust);
        }
        if let Some(l) = &luts {
            apply_curves(&mut out, l);
        }
        if self.prepared.len() >= 24 {
            self.prepared.clear();
        }
        self.prepared.insert(key, out.clone());
        Some(out)
    }
}

/// Brightness, contrast, saturation and warmth on straight colour, then premultiplied again.
fn adjust_colors(p: &mut Pixmap, a: &Adjust) {
    let contrast = 1.0 + a.contrast;
    let saturation = 1.0 + a.saturation;
    let lift = a.brightness * 0.35;
    let warm = [a.warmth * 0.08, a.warmth * 0.02, -a.warmth * 0.08];
    for px in p.pixels_mut() {
        let c = px.demultiply();
        if c.alpha() == 0 {
            continue;
        }
        let mut rgb = [c.red(), c.green(), c.blue()].map(|v| v as f32 / 255.0);
        for (v, w) in rgb.iter_mut().zip(warm) {
            *v = (*v + lift + w - 0.5) * contrast + 0.5;
        }
        let lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        let out =
            rgb.map(|v| ((lum + (v - lum) * saturation).clamp(0.0, 1.0) * 255.0).round() as u8);
        *px = tiny_skia::ColorU8::from_rgba(out[0], out[1], out[2], c.alpha()).premultiply();
    }
}

/// Tone curves through lookup tables, on straight colour.
fn apply_curves(p: &mut Pixmap, luts: &[[u8; 256]; 3]) {
    for px in p.pixels_mut() {
        let c = px.demultiply();
        if c.alpha() == 0 {
            continue;
        }
        *px = tiny_skia::ColorU8::from_rgba(
            luts[0][c.red() as usize],
            luts[1][c.green() as usize],
            luts[2][c.blue() as usize],
            c.alpha(),
        )
        .premultiply();
    }
}

/// FNV-1a, a small stable hash for cache keys.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ *b as u64).wrapping_mul(0x0100_0000_01b3)
    })
}

/// Outline of a frame shape filling `r`.
fn mask_path(mask: ImageMask, r: Rect, radius: f32) -> Option<tiny_skia::Path> {
    let polygon = |pts: &[(f32, f32)]| {
        // Points are in a unit box; stretch them to fill `r`.
        let (min_x, max_x) = pts
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
        let (min_y, max_y) = pts
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
        let map = |p: &(f32, f32)| {
            (
                r.left() + (p.0 - min_x) / (max_x - min_x) * r.width(),
                r.top() + (p.1 - min_y) / (max_y - min_y) * r.height(),
            )
        };
        let mut pb = PathBuilder::new();
        let first = map(&pts[0]);
        pb.move_to(first.0, first.1);
        for p in &pts[1..] {
            let (x, y) = map(p);
            pb.line_to(x, y);
        }
        pb.close();
        pb.finish()
    };
    match mask {
        ImageMask::Rect => rounded_rect(r, radius),
        ImageMask::Ellipse => PathBuilder::from_oval(r),
        ImageMask::Heart => {
            let pts: Vec<(f32, f32)> = (0..120)
                .map(|i| {
                    let t = i as f32 / 120.0 * std::f32::consts::TAU;
                    let x = 16.0 * sin(t) * sin(t) * sin(t);
                    let y = 13.0 * cos(t) - 5.0 * cos(2.0 * t) - 2.0 * cos(3.0 * t) - cos(4.0 * t);
                    (x, -y)
                })
                .collect();
            polygon(&pts)
        }
        ImageMask::Star => {
            let pts: Vec<(f32, f32)> = (0..10)
                .map(|i| {
                    let a = -std::f32::consts::FRAC_PI_2 + i as f32 * std::f32::consts::PI / 5.0;
                    let rad = if i % 2 == 0 { 1.0 } else { 0.45 };
                    (rad * cos(a), rad * sin(a))
                })
                .collect();
            polygon(&pts)
        }
        ImageMask::Hexagon => {
            let pts: Vec<(f32, f32)> = (0..6)
                .map(|i| {
                    let a = -std::f32::consts::FRAC_PI_2 + i as f32 * std::f32::consts::PI / 3.0;
                    (cos(a), sin(a))
                })
                .collect();
            polygon(&pts)
        }
    }
}

fn demultiply(pixmap: &Pixmap) -> Vec<u8> {
    let mut out = Vec::with_capacity(pixmap.data().len());
    for p in pixmap.pixels() {
        let c = p.demultiply();
        out.extend_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
    }
    out
}

fn buffer_height(buffer: &Buffer) -> f32 {
    buffer
        .layout_runs()
        .map(|run| run.line_top + run.line_height)
        .fold(0.0, f32::max)
}

/// Source-over blend of one glyph coverage pixel into premultiplied RGBA.
fn blend_pixel(data: &mut [u8], i: usize, c: cosmic_text::Color) {
    let a = c.a() as u32;
    if a == 0 {
        return;
    }
    let inv = 255 - a;
    let src = [c.r() as u32, c.g() as u32, c.b() as u32];
    for k in 0..3 {
        data[i + k] = ((src[k] * a + data[i + k] as u32 * inv + 127) / 255) as u8;
    }
    data[i + 3] = ((a * 255 + data[i + 3] as u32 * inv + 127) / 255) as u8;
}

fn draw_shape(target: &mut Pixmap, s: &Shape, scale: f32) {
    let stroke_w = s.stroke.map(|st| st.width * scale).unwrap_or(0.0);
    let inset = stroke_w / 2.0;
    let (w, h) = (target.width() as f32, target.height() as f32);
    let Some(rect) = Rect::from_xywh(
        inset,
        inset,
        (w - stroke_w).max(0.5),
        (h - stroke_w).max(0.5),
    ) else {
        return;
    };
    let path = match s.shape {
        ShapeKind::Ellipse => PathBuilder::from_oval(rect),
        ShapeKind::Rect => rounded_rect(rect, s.corner_radius * scale),
    };
    let Some(path) = path else { return };
    let mut paint = Paint {
        anti_alias: true,
        ..Paint::default()
    };
    paint.set_color(sk_color(s.fill));
    target.fill_path(
        &path,
        &paint,
        FillRule::Winding,
        Transform::identity(),
        None,
    );
    if let Some(st) = s.stroke {
        if st.width > 0.0 {
            paint.set_color(sk_color(st.color));
            let stroke = SkStroke {
                width: stroke_w,
                ..SkStroke::default()
            };
            target.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
        }
    }
}

/// Draws a vector (sticker) scaled to fit the layer, keeping its proportions, centred.
fn draw_vector(target: &mut Pixmap, v: &Vector) {
    let (tw, th) = (target.width() as f32, target.height() as f32);
    let [vw, vh] = v.view_box;
    let s = (tw / vw).min(th / vh);
    let t = Transform::from_row(s, 0.0, 0.0, s, (tw - vw * s) / 2.0, (th - vh * s) / 2.0);
    for p in &v.paths {
        let Some(path) = parse_path(&p.d).ok().and_then(|segs| sk_path(&segs)) else {
            continue;
        };
        let mut paint = Paint {
            anti_alias: true,
            ..Paint::default()
        };
        if let Some(fill) = p.fill {
            paint.set_color(sk_color(fill));
            target.fill_path(&path, &paint, FillRule::Winding, t, None);
        }
        if let Some(st) = p.stroke.filter(|st| st.width > 0.0) {
            paint.set_color(sk_color(st.color));
            let stroke = SkStroke {
                // Stroke widths are in view-box units, like SVG.
                width: st.width,
                line_join: tiny_skia::LineJoin::Round,
                line_cap: tiny_skia::LineCap::Round,
                ..SkStroke::default()
            };
            target.stroke_path(&path, &paint, &stroke, t, None);
        }
    }
}

fn sk_path(segs: &[Segment]) -> Option<tiny_skia::Path> {
    let mut pb = PathBuilder::new();
    for s in segs {
        match *s {
            Segment::MoveTo(x, y) => pb.move_to(x, y),
            Segment::LineTo(x, y) => pb.line_to(x, y),
            Segment::QuadTo(x1, y1, x, y) => pb.quad_to(x1, y1, x, y),
            Segment::CubicTo(x1, y1, x2, y2, x, y) => pb.cubic_to(x1, y1, x2, y2, x, y),
            Segment::Close => pb.close(),
        }
    }
    pb.finish()
}

/// Sticker outline: a band of `color`, `width` pixels wide, around everything opaque in
/// `target`, drawn underneath it.
fn add_outline(target: &mut Pixmap, color: Color, width: f32) {
    let (w, h) = (target.width() as usize, target.height() as usize);
    if w == 0 || h == 0 || width <= 0.0 {
        return;
    }
    let inside: Vec<bool> = target
        .data()
        .as_chunks::<4>()
        .0
        .iter()
        .map(|px| px[3] >= 128)
        .collect();
    let dist = brush::distance_to_inside(&inside, w, h);
    let c = sk_color(color).premultiply().to_color_u8();
    let mut band = vec![0u8; w * h * 4];
    for (i, d) in dist.iter().enumerate() {
        let cov = (width + 0.5 - d.sqrt()).clamp(0.0, 1.0);
        if cov > 0.0 {
            let k = |v: u8| (v as f32 * cov).round() as u8;
            band[i * 4..i * 4 + 4].copy_from_slice(&[
                k(c.red()),
                k(c.green()),
                k(c.blue()),
                k(c.alpha()),
            ]);
        }
    }
    let Some(mut under) = Pixmap::from_vec(
        band,
        tiny_skia::IntSize::from_wh(w as u32, h as u32).expect("non-zero size"),
    ) else {
        return;
    };
    under.draw_pixmap(
        0,
        0,
        target.as_ref(),
        &PixmapPaint::default(),
        Transform::identity(),
        None,
    );
    *target = under;
}

// Trigonometry from `libm` (pure Rust) rather than the platform's maths library, whose last
// digits differ between Windows, macOS and Linux: renders must match pixel for pixel.
fn sin(x: f32) -> f32 {
    libm::sinf(x)
}

fn cos(x: f32) -> f32 {
    libm::cosf(x)
}

/// Rotation by `deg` degrees clockwise around (`cx`, `cy`), with deterministic trig.
fn rotate_at(deg: f32, cx: f32, cy: f32) -> Transform {
    if deg == 0.0 {
        return Transform::identity();
    }
    let r = deg * (std::f32::consts::PI / 180.0);
    let (s, c) = (sin(r), cos(r));
    Transform::from_translate(-cx, -cy)
        .post_concat(Transform::from_row(c, s, -s, c, 0.0, 0.0))
        .post_translate(cx, cy)
}

/// The circle text bends along. `curve` 1 = a half circle across the box width (∩),
/// -1 = the same as a smile (∪).
struct Arc {
    radius: f32,
    up: bool,
    centre_x: f32,
}

impl Arc {
    fn new(curve: f32, width: f32) -> Option<Self> {
        let angle = curve.abs() * std::f32::consts::PI;
        if angle < 1e-3 || width <= 0.0 {
            return None;
        }
        Some(Arc {
            radius: width / angle,
            up: curve > 0.0,
            centre_x: width / 2.0,
        })
    }

    /// Where a glyph centred `along` the line, on the line `line_offset` below the first,
    /// lands: position on the arc and rotation in radians.
    fn place(&self, along: f32, line_offset: f32, y_ref: f32) -> (f32, f32, f32) {
        let a = (along - self.centre_x) / self.radius;
        if self.up {
            // Centre below the first baseline; later lines sit on smaller circles.
            let r = (self.radius - line_offset).max(1.0);
            let cy = y_ref + self.radius;
            (self.centre_x + r * sin(a), cy - r * cos(a), a)
        } else {
            let r = self.radius + line_offset;
            let cy = y_ref - self.radius;
            (self.centre_x + r * sin(a), cy + r * cos(a), -a)
        }
    }
}

/// Extra height curved text needs: how far the ends of the arc move from the middle.
fn arc_lift(t: &Text, width: f32, scale: f32) -> f32 {
    match Arc::new(t.curve, width) {
        Some(arc) => {
            let half = (width / 2.0) / arc.radius;
            arc.radius * (1.0 - cos(half)) + t.font_size * scale * 0.3
        }
        None => 0.0,
    }
}

/// Draws a blurred, offset copy of everything in `target` in the shadow colour, underneath.
fn add_shadow(target: &mut Pixmap, sh: sgm_core::Shadow, scale: f32) {
    let (w, h) = (target.width() as usize, target.height() as usize);
    let mut alpha: Vec<f32> = target
        .data()
        .as_chunks::<4>()
        .0
        .iter()
        .map(|px| px[3] as f32)
        .collect();
    let radius = (sh.blur * scale).round() as usize;
    if radius > 0 {
        // Three box blurs look close to a Gaussian.
        let r = radius.div_ceil(2).max(1);
        for _ in 0..3 {
            box_blur(&mut alpha, w, h, r);
        }
    }
    let c = sk_color(sh.color).to_color_u8();
    let (dx, dy) = ((sh.x * scale).round() as i64, (sh.y * scale).round() as i64);
    let mut under = vec![0u8; w * h * 4];
    for y in 0..h as i64 {
        let sy = y - dy;
        if sy < 0 || sy >= h as i64 {
            continue;
        }
        for x in 0..w as i64 {
            let sx = x - dx;
            if sx < 0 || sx >= w as i64 {
                continue;
            }
            let a = alpha[(sy as usize) * w + sx as usize] * c.alpha() as f32 / 255.0;
            if a <= 0.0 {
                continue;
            }
            let k = a / 255.0;
            let i = (y as usize * w + x as usize) * 4;
            under[i] = (c.red() as f32 * k).round() as u8;
            under[i + 1] = (c.green() as f32 * k).round() as u8;
            under[i + 2] = (c.blue() as f32 * k).round() as u8;
            under[i + 3] = a.round().min(255.0) as u8;
        }
    }
    let Some(mut out) = Pixmap::from_vec(
        under,
        tiny_skia::IntSize::from_wh(w as u32, h as u32).expect("non-zero size"),
    ) else {
        return;
    };
    out.draw_pixmap(
        0,
        0,
        target.as_ref(),
        &PixmapPaint::default(),
        Transform::identity(),
        None,
    );
    *target = out;
}

/// Box blur of radius `r` in place, horizontal then vertical.
fn box_blur(v: &mut [f32], w: usize, h: usize, r: usize) {
    let mut tmp = vec![0f32; v.len()];
    let norm = 1.0 / (2 * r + 1) as f32;
    for y in 0..h {
        let row = &v[y * w..y * w + w];
        let mut sum: f32 = (0..=r).map(|i| row[i.min(w - 1)]).sum::<f32>() + row[0] * r as f32;
        for x in 0..w {
            tmp[y * w + x] = sum * norm;
            let add = row[(x + r + 1).min(w - 1)];
            let sub = row[x.saturating_sub(r)];
            sum += add - sub;
        }
    }
    for x in 0..w {
        let col = |y: usize| tmp[y * w + x];
        let mut sum: f32 = (0..=r).map(|i| col(i.min(h - 1))).sum::<f32>() + col(0) * r as f32;
        for y in 0..h {
            v[y * w + x] = sum * norm;
            let add = col((y + r + 1).min(h - 1));
            let sub = col(y.saturating_sub(r));
            sum += add - sub;
        }
    }
}

fn rounded_rect(r: Rect, radius: f32) -> Option<tiny_skia::Path> {
    let rad = radius.min(r.width() / 2.0).min(r.height() / 2.0).max(0.0);
    if rad <= 0.0 {
        return Some(PathBuilder::from_rect(r));
    }
    // Cubic approximation of a quarter circle.
    let k = rad * 0.552_284_8;
    let (l, t, rt, b) = (r.left(), r.top(), r.right(), r.bottom());
    let mut pb = PathBuilder::new();
    pb.move_to(l + rad, t);
    pb.line_to(rt - rad, t);
    pb.cubic_to(rt - rad + k, t, rt, t + rad - k, rt, t + rad);
    pb.line_to(rt, b - rad);
    pb.cubic_to(rt, b - rad + k, rt - rad + k, b, rt - rad, b);
    pb.line_to(l + rad, b);
    pb.cubic_to(l + rad - k, b, l, b - rad + k, l, b - rad);
    pb.line_to(l, t + rad);
    pb.cubic_to(l, t + rad - k, l + rad - k, t, l + rad, t);
    pb.close();
    pb.finish()
}

/// Grey box with a cross where an image is missing.
fn draw_missing(target: &mut Pixmap) {
    target.fill(tiny_skia::Color::from_rgba8(220, 220, 220, 255));
    let (w, h) = (target.width() as f32, target.height() as f32);
    let mut pb = PathBuilder::new();
    pb.move_to(0.0, 0.0);
    pb.line_to(w, h);
    pb.move_to(w, 0.0);
    pb.line_to(0.0, h);
    if let Some(path) = pb.finish() {
        let mut paint = Paint::default();
        paint.set_color_rgba8(150, 150, 150, 255);
        let stroke = SkStroke {
            width: 2.0,
            ..SkStroke::default()
        };
        target.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
    }
}

fn sk_color(c: Color) -> tiny_skia::Color {
    tiny_skia::Color::from_rgba8(c.r, c.g, c.b, c.a)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sgm_core::{Frame, Layer};

    fn doc_with(layer: Layer) -> Document {
        let mut d = Document::new(200, 100);
        d.layers.push(layer);
        d
    }

    #[test]
    fn hidden_captions_are_not_drawn() {
        let mut doc: Document = Document::from_json(
            r##"{"width":100,"height":100,"background":"#000000","duration_ms":2000,
              "captions":[{"id":"c","start_ms":0,"end_ms":2000,"text":"Xin chào"}],
              "caption_style":{"size":0.2,"color":"#FFFFFF","position":0.5},"layers":[]}"##,
        )
        .unwrap();
        let mut r = Renderer::new();
        let lit = |p: &Pixmap| p.pixels().iter().filter(|c| c.red() > 128).count();
        assert!(lit(&r.render_frame(&doc, 1.0, Some(500), false).unwrap()) > 0);
        sgm_core::apply(
            &mut doc,
            &sgm_core::Command::SetTrackHidden {
                track: sgm_core::Track::Captions,
                hidden: true,
            },
        )
        .unwrap();
        assert_eq!(
            lit(&r.render_frame(&doc, 1.0, Some(500), false).unwrap()),
            0
        );
    }

    #[test]
    fn zero_scale_is_an_error_not_a_panic() {
        let doc: Document = Document::from_json(
            r##"{"width":200,"height":100,"background":"#000000","layers":[
              {"id":"t","frame":{"x":0,"y":0,"w":200,"h":100},"type":"text","text":"Xin chào","font_size":30,"color":"#FFFFFF"}]}"##,
        )
        .unwrap();
        let mut r = Renderer::new();
        for bad in [0.0, -1.0, f32::NAN] {
            assert!(matches!(r.render(&doc, bad), Err(RenderError::BadScale(_))));
        }
        assert!(r.render(&doc, 0.5).is_ok());
    }

    #[test]
    fn animations_move_fade_and_type() {
        let mut doc: Document = Document::from_json(
            r##"{"width":200,"height":100,"background":"#000000","duration_ms":4000,"layers":[
              {"id":"box","frame":{"x":0,"y":0,"w":40,"h":40},"type":"shape","shape":"rect","fill":"#FFFFFF",
               "anim_in":{"kind":"slide","duration_ms":1000},"anim_out":{"kind":"fade","duration_ms":1000}},
              {"id":"t","frame":{"x":60,"y":20,"w":140,"h":60},"type":"text","text":"Xin chào","font_size":30,"color":"#FFFFFF",
               "anim_in":{"kind":"type","duration_ms":2000}}]}"##,
        )
        .unwrap();
        let mut r = Renderer::new();
        let px = |p: &Pixmap, x: u32, y: u32| p.pixel(x, y).unwrap().red();
        // Halfway in, the box has slid left of its place; fully in, it sits at x 0..40.
        let half = r.render_frame(&doc, 1.0, Some(500), false).unwrap();
        let still = r.render_frame(&doc, 1.0, Some(2000), false).unwrap();
        assert_eq!(px(&still, 30, 20), 255);
        assert!(px(&half, 30, 20) < 255);
        // Halfway out it is half faded.
        let out = r.render_frame(&doc, 1.0, Some(3500), false).unwrap();
        assert!(
            (120..=135).contains(&px(&out, 20, 20)),
            "{}",
            px(&out, 20, 20)
        );
        // Half the letters typed: fewer lit pixels than the whole word.
        let lit = |p: &Pixmap| p.pixels().iter().filter(|c| c.red() > 128).count();
        let typing = r.render_frame(&doc, 1.0, Some(1000), false).unwrap();
        doc.layers.remove(0);
        let typing_only = r.render_frame(&doc, 1.0, Some(1000), false).unwrap();
        let full = r.render_frame(&doc, 1.0, Some(3000), false).unwrap();
        assert!(lit(&typing_only) > 0 && lit(&typing_only) < lit(&full));
        assert!(lit(&typing) >= lit(&typing_only));
        // A still design ignores animations.
        assert_eq!(r.render(&doc, 1.0).unwrap(), full);
    }

    #[test]
    fn captions_show_in_their_time_and_style() {
        let mut doc = Document::from_json(
            r##"{"width":300,"height":200,"background":"#000000","duration_ms":4000,
              "captions":[{"id":"c1","start_ms":1000,"end_ms":2000,"text":"Xin chào"}],
              "caption_style":{"size":0.08,"color":"#FFFFFF","position":0.5,"background":"#FF0000"},
              "layers":[]}"##,
        )
        .unwrap();
        let mut r = Renderer::new();
        let lit = |p: &Pixmap| p.pixels().iter().filter(|c| c.red() > 128).count();
        assert_eq!(
            lit(&r.render_frame(&doc, 1.0, Some(500), false).unwrap()),
            0
        );
        let on = r.render_frame(&doc, 1.0, Some(1500), false).unwrap();
        // The red box sits around the middle of the frame, the words on it.
        let mid = on.pixel(150, 100).unwrap();
        assert!(mid.red() > 128);
        assert_eq!(on.pixel(5, 5).unwrap().red(), 0);
        assert!(lit(&on) > 0);
        // Still designs never show captions.
        assert_eq!(lit(&r.render(&doc, 1.0).unwrap()), 0);
        doc.caption_style = None;
        let plain = r.render_frame(&doc, 1.0, Some(1500), false).unwrap();
        assert!(lit(&plain) > 0 && lit(&plain) < lit(&on));
    }

    #[test]
    fn background_and_size() {
        let mut d = Document::new(40, 20);
        d.background = Color::rgb(10, 20, 30);
        let p = Renderer::new().render(&d, 0.5).unwrap();
        assert_eq!((p.width(), p.height()), (20, 10));
        let px = p.pixel(5, 5).unwrap();
        assert_eq!((px.red(), px.green(), px.blue()), (10, 20, 30));
    }

    #[test]
    fn vietnamese_text_draws_ink() {
        let text = Layer::new(
            "t",
            Frame::new(0.0, 0.0, 200.0, 100.0),
            Content::Text(Text {
                text: "Tiếng Việt ữ ệ".into(),
                font_size: 32.0,
                color: Color::BLACK,
                weight: FontWeight::Bold,
                align: TextAlign::Left,
                line_height: 1.2,
                stroke: None,
                curve: 0.0,
                letter_spacing: 0.0,
                font: String::new(),
            }),
        );
        let p = Renderer::new().render(&doc_with(text), 1.0).unwrap();
        let dark = p.pixels().iter().filter(|c| c.red() < 128).count();
        assert!(dark > 200, "expected glyph pixels, got {dark}");
    }

    #[test]
    fn crop_shows_only_the_chosen_part() {
        // Left half red, right half blue; crop to the right half.
        let mut r = Renderer::new();
        let mut rgba = Vec::new();
        for _y in 0..10 {
            for x in 0..20 {
                rgba.extend_from_slice(if x < 10 {
                    &[255, 0, 0, 255]
                } else {
                    &[0, 0, 255, 255]
                });
            }
        }
        r.add_rgba_asset("pic", 20, 10, &rgba).unwrap();
        let mut d = Document::new(40, 40);
        d.layers.push(Layer::new(
            "i",
            Frame::new(0.0, 0.0, 40.0, 40.0),
            Content::Image(Image {
                fit: ImageFit::Fill,
                crop: Some(Crop::new(0.5, 0.0, 0.5, 1.0)),
                ..Image::new("pic")
            }),
        ));
        let p = r.render(&d, 1.0).unwrap();
        for (x, y) in [(2, 2), (20, 20), (37, 37)] {
            let c = p.pixel(x, y).unwrap();
            assert!(
                c.blue() > 200 && c.red() < 50,
                "pixel {x},{y} should be blue"
            );
        }
        assert_eq!(r.asset_size("pic"), Some((20, 10)));
        assert_eq!(r.asset_rgba("pic").unwrap().2, rgba);
    }

    fn grey_photo(r: &mut Renderer) {
        let rgba: Vec<u8> = std::iter::repeat_n([128u8, 128, 128, 255], 50 * 50)
            .flatten()
            .collect();
        r.add_rgba_asset("grey", 50, 50, &rgba).unwrap();
    }

    fn photo_doc(img: Image) -> Document {
        let mut d = Document::new(100, 100);
        d.background = Color::rgb(0, 255, 0);
        d.layers.push(Layer::new(
            "i",
            Frame::new(0.0, 0.0, 100.0, 100.0),
            Content::Image(img),
        ));
        d
    }

    #[test]
    fn frame_shapes_cut_the_image() {
        let mut r = Renderer::new();
        grey_photo(&mut r);
        for mask in [
            ImageMask::Ellipse,
            ImageMask::Heart,
            ImageMask::Star,
            ImageMask::Hexagon,
        ] {
            let p = r
                .render(
                    &photo_doc(Image {
                        mask,
                        ..Image::new("grey")
                    }),
                    1.0,
                )
                .unwrap();
            let corner = p.pixel(1, 1).unwrap();
            assert_eq!(corner.green(), 255, "{mask:?}: corner shows the background");
            let centre = p.pixel(50, 55).unwrap();
            assert_eq!(centre.green(), 128, "{mask:?}: centre shows the photo");
        }
        // Rounded rectangle: the very corner is cut, the edge middle is not.
        let p = r
            .render(
                &photo_doc(Image {
                    corner_radius: 30.0,
                    ..Image::new("grey")
                }),
                1.0,
            )
            .unwrap();
        assert_eq!(p.pixel(1, 1).unwrap().green(), 255);
        assert_eq!(p.pixel(50, 1).unwrap().green(), 128);
    }

    #[test]
    fn border_draws_around_the_shape() {
        let mut r = Renderer::new();
        grey_photo(&mut r);
        let p = r
            .render(
                &photo_doc(Image {
                    mask: ImageMask::Ellipse,
                    border: Some(sgm_core::Stroke {
                        color: Color::rgb(255, 0, 0),
                        width: 8.0,
                    }),
                    ..Image::new("grey")
                }),
                1.0,
            )
            .unwrap();
        let edge = p.pixel(50, 3).unwrap();
        assert!(
            edge.red() > 200 && edge.green() < 60,
            "top of the circle is red"
        );
    }

    #[test]
    fn colour_adjustments_change_pixels() {
        let mut r = Renderer::new();
        grey_photo(&mut r);
        let px = |r: &mut Renderer, adjust: Adjust| {
            let p = r
                .render(
                    &photo_doc(Image {
                        adjust,
                        ..Image::new("grey")
                    }),
                    1.0,
                )
                .unwrap();
            let c = p.pixel(50, 50).unwrap();
            (c.red(), c.green(), c.blue())
        };
        assert_eq!(px(&mut r, Adjust::default()), (128, 128, 128));
        let dark = px(
            &mut r,
            Adjust {
                brightness: -0.5,
                ..Adjust::default()
            },
        );
        assert!(dark.0 < 100, "darker: {dark:?}");
        let warm = px(
            &mut r,
            Adjust {
                warmth: 1.0,
                ..Adjust::default()
            },
        );
        assert!(warm.0 > warm.2 + 20, "warmer is redder: {warm:?}");
        // Replacing the photo drops cached versions of it.
        let white: Vec<u8> = std::iter::repeat_n([255u8, 255, 255, 255], 4)
            .flatten()
            .collect();
        r.add_rgba_asset("grey", 2, 2, &white).unwrap();
        assert_eq!(px(&mut r, Adjust::default()), (255, 255, 255));
    }

    #[test]
    fn curves_change_pixels_and_are_cached_apart() {
        let mut r = Renderer::new();
        grey_photo(&mut r);
        let px = |r: &mut Renderer, curves: sgm_core::Curves| {
            let p = r
                .render(
                    &photo_doc(Image {
                        curves,
                        ..Image::new("grey")
                    }),
                    1.0,
                )
                .unwrap();
            let c = p.pixel(50, 50).unwrap();
            (c.red(), c.green(), c.blue())
        };
        let lift = sgm_core::Curves {
            rgb: vec![[0.0, 0.0], [0.5, 0.75], [1.0, 1.0]],
            ..Default::default()
        };
        let light = px(&mut r, lift.clone());
        assert!(
            light.0 > 170 && light.0 == light.2,
            "lighter grey: {light:?}"
        );
        let blue = px(
            &mut r,
            sgm_core::Curves {
                blue: vec![[0.0, 0.3], [1.0, 1.0]],
                ..lift
            },
        );
        assert!(blue.2 > blue.0, "bluer: {blue:?}");
        assert_eq!(px(&mut r, Default::default()), (128, 128, 128));
    }

    #[test]
    fn vector_sticker_draws_in_its_colours() {
        let v = sgm_core::Vector {
            view_box: [10.0, 10.0],
            paths: vec![
                sgm_core::VectorPath {
                    d: "M0 0 H10 V10 H0 Z".into(),
                    fill: Some(Color::rgb(255, 0, 0)),
                    stroke: None,
                },
                sgm_core::VectorPath {
                    d: "M3 3 H7 V7 H3 Z".into(),
                    fill: Some(Color::rgb(0, 0, 255)),
                    stroke: None,
                },
            ],
        };
        let mut d = Document::new(100, 50);
        d.background = Color::rgb(255, 255, 255);
        // A 100x50 frame: the square sticker is 50x50, centred.
        d.layers.push(Layer::new(
            "s",
            Frame::new(0.0, 0.0, 100.0, 50.0),
            Content::Vector(v),
        ));
        let p = Renderer::new().render(&d, 1.0).unwrap();
        let px = |x: u32, y: u32| p.pixel(x, y).unwrap().demultiply();
        assert_eq!(
            (px(5, 25).red(), px(5, 25).blue()),
            (255, 255),
            "outside the sticker"
        );
        assert_eq!((px(30, 5).red(), px(30, 5).blue()), (255, 0), "red square");
        assert_eq!(
            (px(50, 25).red(), px(50, 25).blue()),
            (0, 255),
            "blue middle"
        );
    }

    #[test]
    fn sticker_outline_follows_the_cut_out() {
        let mut r = Renderer::new();
        // A 50x50 image that is opaque only in its middle 10x10.
        let mut rgba = vec![0u8; 50 * 50 * 4];
        for y in 20..30 {
            for x in 20..30 {
                rgba[(y * 50 + x) * 4..(y * 50 + x) * 4 + 4].copy_from_slice(&[0, 0, 0, 255]);
            }
        }
        r.add_rgba_asset("cut", 50, 50, &rgba).unwrap();
        let mut img = Image::new("cut");
        img.outline = Some(sgm_core::Stroke {
            color: Color::rgb(255, 255, 255),
            width: 6.0,
        });
        // Drawn at twice its size: the object covers 40..60, the band 34..40.
        let p = r.render(&photo_doc(img), 1.0).unwrap();
        let px = |x: u32, y: u32| p.pixel(x, y).unwrap().demultiply();
        assert_eq!(px(50, 50).red(), 0, "the image itself stays on top");
        assert_eq!(px(50, 37).red(), 255, "white band above the object");
        assert_eq!(px(50, 30).green(), 255, "background further out");
        assert_eq!(px(50, 30).red(), 0);
    }

    fn text_layer(text: &str, edit: impl FnOnce(&mut Text, &mut Layer)) -> Document {
        let mut t = Text {
            text: text.into(),
            font_size: 40.0,
            color: Color::BLACK,
            weight: FontWeight::Bold,
            align: TextAlign::Center,
            line_height: 1.25,
            stroke: None,
            curve: 0.0,
            letter_spacing: 0.0,
            font: String::new(),
        };
        let mut l = Layer::new(
            "t",
            Frame::new(20.0, 20.0, 360.0, 60.0),
            Content::Text(t.clone()),
        );
        edit(&mut t, &mut l);
        l.content = Content::Text(t);
        let mut d = Document::new(400, 200);
        d.background = Color::rgb(255, 255, 255);
        d.layers.push(l);
        d
    }

    fn count(p: &Pixmap, f: impl Fn(tiny_skia::ColorU8) -> bool) -> usize {
        p.pixels().iter().filter(|c| f(c.demultiply())).count()
    }

    #[test]
    fn text_outline_and_shadow() {
        let plain = Renderer::new()
            .render(&text_layer("SALE", |_, _| {}), 1.0)
            .unwrap();
        let red = |c: tiny_skia::ColorU8| c.red() > 200 && c.green() < 60;
        assert_eq!(count(&plain, red), 0);
        let stroked = Renderer::new()
            .render(
                &text_layer("SALE", |t, _| {
                    t.stroke = Some(sgm_core::Stroke {
                        color: Color::rgb(255, 0, 0),
                        width: 4.0,
                    })
                }),
                1.0,
            )
            .unwrap();
        assert!(count(&stroked, red) > 300, "red outline around the letters");
        let shadowed = Renderer::new()
            .render(
                &text_layer("SALE", |_, l| {
                    l.shadow = Some(sgm_core::Shadow {
                        color: Color::rgb(0, 0, 255),
                        x: 0.0,
                        y: 30.0,
                        blur: 2.0,
                    })
                }),
                1.0,
            )
            .unwrap();
        // The shadow lands 30 px lower, below where the letters are.
        let blue_low = shadowed
            .pixels()
            .iter()
            .enumerate()
            .filter(|(i, c)| {
                i / 400 > 62 && c.demultiply().blue() > 150 && c.demultiply().red() < 100
            })
            .count();
        assert!(blue_low > 100, "shadow below the text: {blue_low}");
    }

    #[test]
    fn curved_text_bends() {
        let straight = Renderer::new()
            .render(&text_layer("Cong cong", |_, _| {}), 1.0)
            .unwrap();
        let arch = Renderer::new()
            .render(&text_layer("Cong cong", |t, _| t.curve = 0.6), 1.0)
            .unwrap();
        let dark = |c: tiny_skia::ColorU8| c.red() < 100;
        let (a, b) = (count(&straight, dark) as f32, count(&arch, dark) as f32);
        assert!((a - b).abs() / a < 0.3, "{a} vs {b}");
        assert_ne!(straight.data(), arch.data());
    }

    #[test]
    fn bundled_families_render_differently() {
        let render = |font: &str| {
            let f = font.to_string();
            Renderer::new()
                .render(&text_layer("Chúc mừng", move |t, _| t.font = f), 1.0)
                .unwrap()
        };
        let base = render("");
        assert_eq!(base.data(), render("Be Vietnam Pro").data());
        for f in ["Nunito", "Playfair Display", "Dancing Script"] {
            assert_ne!(base.data(), render(f).data(), "{f} should look different");
        }
        // An unknown family falls back to the default.
        assert_eq!(base.data(), render("Comic Sans").data());
    }

    #[test]
    fn flip_mirrors_the_layer() {
        let mut d = Document::new(100, 50);
        d.background = Color::rgb(255, 255, 255);
        let mut l = Layer::new(
            "s",
            Frame::new(0.0, 0.0, 100.0, 50.0),
            Content::Vector(sgm_core::Vector {
                view_box: [100.0, 50.0],
                paths: vec![sgm_core::VectorPath {
                    d: "M0 0 H30 V50 H0 Z".into(),
                    fill: Some(Color::rgb(255, 0, 0)),
                    stroke: None,
                }],
            }),
        );
        d.layers = vec![l.clone()];
        let p = Renderer::new().render(&d, 1.0).unwrap();
        assert_eq!(p.pixel(10, 25).unwrap().demultiply().green(), 0);
        l.flip_x = true;
        d.layers = vec![l];
        let p = Renderer::new().render(&d, 1.0).unwrap();
        assert_eq!(p.pixel(10, 25).unwrap().demultiply().green(), 255);
        assert_eq!(p.pixel(90, 25).unwrap().demultiply().green(), 0);
    }

    #[test]
    fn missing_image_draws_placeholder() {
        let img = Layer::new(
            "i",
            Frame::new(0.0, 0.0, 50.0, 50.0),
            Content::Image(Image {
                fit: ImageFit::Cover,
                crop: None,
                ..Image::new("nope")
            }),
        );
        let p = Renderer::new().render(&doc_with(img), 1.0).unwrap();
        let c = p.pixel(25, 5).unwrap();
        assert!(c.red() < 255, "placeholder should not be white");
    }
}
