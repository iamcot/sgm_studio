use crate::color::Color;
use serde::{Deserialize, Serialize};

/// Current document format version.
pub const FORMAT_VERSION: u32 = 1;

/// One SGM Studio document.
///
/// A still image is a document with `duration_ms == 0` (the Hình mode). A video uses the same
/// document with clips, a duration and timed layers (the Video mode), so a banner can
/// become a clip without converting formats.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Document {
    #[serde(default = "default_version")]
    pub version: u32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub background: Color,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub duration_ms: u64,
    /// The main video track, played in order. Empty for a still design.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clips: Vec<crate::Clip>,
    /// Music and other sounds under the clips.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio: Vec<crate::AudioItem>,
    /// Subtitles, in time order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub captions: Vec<crate::Caption>,
    /// How subtitles look; `None` uses the default style.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caption_style: Option<crate::CaptionStyle>,
    /// Whole rows of the timeline switched off, for the preview and the exported file alike.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<Track>,
    /// Bottom to top: the last layer is drawn on top.
    #[serde(default)]
    pub layers: Vec<Layer>,
}

/// A row of the timeline that can be switched off as a whole.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Track {
    /// The picture of the main video track.
    Video,
    /// The sound of the main video track.
    VideoSound,
    /// Music and voice.
    Audio,
    /// Subtitles.
    Captions,
}

fn default_version() -> u32 {
    FORMAT_VERSION
}

fn is_zero(v: &u64) -> bool {
    *v == 0
}

impl Document {
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            version: FORMAT_VERSION,
            width,
            height,
            background: Color::WHITE,
            duration_ms: 0,
            clips: Vec::new(),
            audio: Vec::new(),
            captions: Vec::new(),
            caption_style: None,
            hidden: Vec::new(),
            layers: Vec::new(),
        }
    }

    /// Whether a whole row of the timeline is switched off.
    pub fn is_hidden(&self, track: Track) -> bool {
        self.hidden.contains(&track)
    }

    pub fn from_json(json: &str) -> Result<Self, crate::CoreError> {
        let doc: Document = serde_json::from_str(json)?;
        doc.validate()?;
        Ok(doc)
    }

    pub fn to_json_pretty(&self) -> String {
        serde_json::to_string_pretty(self).expect("document serialises")
    }

    pub fn layer(&self, id: &str) -> Option<&Layer> {
        self.layers.iter().find(|l| l.id == id)
    }

    pub fn layer_index(&self, id: &str) -> Option<usize> {
        self.layers.iter().position(|l| l.id == id)
    }

    /// Returns an id like `text-3` that no layer uses yet.
    pub fn next_id(&self, prefix: &str) -> String {
        (1..)
            .map(|n| format!("{prefix}-{n}"))
            .find(|id| !self.id_in_use(id))
            .expect("an unused id exists")
    }

    /// Topmost visible layer whose frame contains the point (rotation is ignored for now).
    pub fn hit_test(&self, x: f32, y: f32) -> Option<&Layer> {
        self.hit_test_at(x, y, None)
    }

    /// Like `hit_test`, but at a moment of the video: layers outside their time are skipped.
    pub fn hit_test_at(&self, x: f32, y: f32, t: Option<u64>) -> Option<&Layer> {
        self.layers
            .iter()
            .rev()
            .find(|l| l.visible && l.shows_at(t) && l.frame.contains(x, y))
    }

    pub fn validate(&self) -> Result<(), crate::CoreError> {
        use crate::CoreError::Invalid;
        if self.version > FORMAT_VERSION {
            return Err(Invalid(format!(
                "document version {} is newer than this app supports ({FORMAT_VERSION})",
                self.version
            )));
        }
        if self.width == 0 || self.height == 0 || self.width > 16384 || self.height > 16384 {
            return Err(Invalid("canvas size must be between 1 and 16384 px".into()));
        }
        let mut seen = std::collections::HashSet::new();
        for layer in &self.layers {
            if !seen.insert(layer.id.as_str()) {
                return Err(crate::CoreError::DuplicateLayerId(layer.id.clone()));
            }
            layer.validate()?;
        }
        for clip in &self.clips {
            if !seen.insert(clip.id.as_str()) {
                return Err(Invalid(format!("id {:?} is used twice", clip.id)));
            }
            clip.validate()?;
        }
        for a in &self.audio {
            if !seen.insert(a.id.as_str()) {
                return Err(Invalid(format!("id {:?} is used twice", a.id)));
            }
            a.validate()?;
        }
        for c in &self.captions {
            if !seen.insert(c.id.as_str()) {
                return Err(Invalid(format!("id {:?} is used twice", c.id)));
            }
            c.validate()?;
        }
        if let Some(s) = &self.caption_style {
            s.validate()?;
        }
        Ok(())
    }
}

/// Position and size of a layer in canvas pixels, before rotation.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Frame {
    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn contains(&self, px: f32, py: f32) -> bool {
        px >= self.x && py >= self.y && px <= self.x + self.w && py <= self.y + self.h
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub frame: Frame,
    /// Degrees, clockwise, around the frame centre.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub rotation: f32,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub opacity: f32,
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub visible: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub locked: bool,
    /// Mirror left to right.
    #[serde(default, skip_serializing_if = "is_false")]
    pub flip_x: bool,
    /// Mirror top to bottom.
    #[serde(default, skip_serializing_if = "is_false")]
    pub flip_y: bool,
    /// A soft shadow under the layer's content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Shadow>,
    /// Layers with the same non-empty group id are selected and moved together.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub group: String,
    /// In a video, when the layer shows. `None` shows it the whole time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<crate::TimeRange>,
    /// In a video, how the layer comes in at the start of its time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anim_in: Option<crate::Anim>,
    /// In a video, how the layer goes out at the end of its time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anim_out: Option<crate::Anim>,
    #[serde(flatten)]
    pub content: Content,
}

/// A drop shadow: offset and blur radius in canvas pixels.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shadow {
    pub color: Color,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default)]
    pub blur: f32,
}

fn one() -> f32 {
    1.0
}
fn yes() -> bool {
    true
}
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}
fn is_true(v: &bool) -> bool {
    *v
}
fn is_false(v: &bool) -> bool {
    !*v
}

impl Layer {
    pub fn new(id: impl Into<String>, frame: Frame, content: Content) -> Self {
        Self {
            id: id.into(),
            name: String::new(),
            frame,
            rotation: 0.0,
            opacity: 1.0,
            visible: true,
            locked: false,
            flip_x: false,
            flip_y: false,
            shadow: None,
            group: String::new(),
            time: None,
            anim_in: None,
            anim_out: None,
            content,
        }
    }

    /// Whether the layer shows at moment `t` of a video (`None` = not a video, always).
    pub fn shows_at(&self, t: Option<u64>) -> bool {
        match (t, self.time) {
            (Some(t), Some(range)) => range.contains(t),
            _ => true,
        }
    }

    pub fn validate(&self) -> Result<(), crate::CoreError> {
        use crate::CoreError::Invalid;
        let bad = |what: &str| Err(Invalid(format!("layer {:?}: {what}", self.id)));
        if self.id.trim().is_empty() {
            return Err(Invalid("layer id must not be empty".into()));
        }
        if let Some(t) = self.time {
            if t.end_ms <= t.start_ms {
                return bad("time end_ms must be after start_ms");
            }
        }
        for a in [self.anim_in, self.anim_out].into_iter().flatten() {
            a.validate()?;
        }
        let f = self.frame;
        if ![f.x, f.y, f.w, f.h, self.rotation, self.opacity]
            .iter()
            .all(|v| v.is_finite())
        {
            return bad("numbers must be finite");
        }
        if f.w < 0.0 || f.h < 0.0 {
            return bad("width and height must not be negative");
        }
        if !(0.0..=1.0).contains(&self.opacity) {
            return bad("opacity must be between 0 and 1");
        }
        if let Some(sh) = &self.shadow {
            if ![sh.x, sh.y, sh.blur]
                .iter()
                .all(|v| v.is_finite() && v.abs() <= 500.0)
                || sh.blur < 0.0
            {
                return bad(
                    "shadow offset and blur must be between -500 and 500 (blur not negative)",
                );
            }
        }
        match &self.content {
            Content::Text(t) => {
                if !(t.font_size > 0.0 && t.font_size <= 2000.0) {
                    return bad("font_size must be between 0 and 2000");
                }
                if !(t.line_height > 0.0 && t.line_height <= 10.0) {
                    return bad("line_height must be between 0 and 10");
                }
                if !(t.curve.is_finite() && (-1.0..=1.0).contains(&t.curve)) {
                    return bad("curve must be between -1 and 1");
                }
                if t.font.len() > 100 {
                    return bad("font name is too long");
                }
                if !(t.letter_spacing.is_finite() && (-0.5..=2.0).contains(&t.letter_spacing)) {
                    return bad("letter_spacing must be between -0.5 and 2");
                }
                if let Some(st) = &t.stroke {
                    if !(st.width.is_finite() && (0.0..=200.0).contains(&st.width)) {
                        return bad("text stroke width must be between 0 and 200");
                    }
                }
            }
            Content::Shape(s) => {
                if s.corner_radius < 0.0 || !s.corner_radius.is_finite() {
                    return bad("corner_radius must not be negative");
                }
                if let Some(stroke) = &s.stroke {
                    if stroke.width < 0.0 || !stroke.width.is_finite() {
                        return bad("stroke width must not be negative");
                    }
                }
            }
            Content::Image(i) => {
                if i.asset.trim().is_empty() {
                    return bad("image asset must not be empty");
                }
                if let Some(c) = &i.crop {
                    if !c.is_valid() {
                        return bad(
                            "crop must lie inside the image (fractions 0 to 1, size above 0)",
                        );
                    }
                }
                if !i
                    .adjust
                    .values()
                    .iter()
                    .all(|v| v.is_finite() && (-1.0..=1.0).contains(v))
                {
                    return bad("colour adjustments must be between -1 and 1");
                }
                if let Err(e) = i.curves.validate() {
                    return bad(e);
                }
                if !(i.corner_radius.is_finite() && i.corner_radius >= 0.0) {
                    return bad("corner_radius must not be negative");
                }
                if let Some(b) = &i.border {
                    if !(b.width.is_finite() && b.width >= 0.0) {
                        return bad("border width must not be negative");
                    }
                }
                if let Some(o) = &i.outline {
                    if !(o.width.is_finite() && (0.0..=200.0).contains(&o.width)) {
                        return bad("outline width must be between 0 and 200");
                    }
                }
            }
            Content::Vector(v) => {
                let [w, h] = v.view_box;
                if !(w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0) {
                    return bad("view_box must be two positive numbers");
                }
                if v.paths.is_empty() || v.paths.len() > 256 {
                    return bad("a vector needs 1 to 256 paths");
                }
                for (n, p) in v.paths.iter().enumerate() {
                    if p.d.len() > 50_000 {
                        return Err(Invalid(format!(
                            "layer {:?}: path {n} is too long",
                            self.id
                        )));
                    }
                    if let Err(e) = crate::path::parse_path(&p.d) {
                        return Err(Invalid(format!("layer {:?}: path {n}: {e}", self.id)));
                    }
                    if let Some(s) = &p.stroke {
                        if !(s.width.is_finite() && s.width >= 0.0) {
                            return bad("stroke width must not be negative");
                        }
                    }
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Content {
    Shape(Shape),
    Text(Text),
    Image(Image),
    Vector(Vector),
}

/// A vector drawing such as a sticker: SVG-style paths in a `view_box`, scaled to fit the frame
/// (keeping its proportions, centred).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Vector {
    /// Width and height of the coordinate space the paths are drawn in.
    pub view_box: [f32; 2],
    pub paths: Vec<VectorPath>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VectorPath {
    /// SVG path data, e.g. `M10 10 L90 10 Z` (no arcs).
    pub d: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<Stroke>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shape {
    pub shape: ShapeKind,
    pub fill: Color,
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub corner_radius: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<Stroke>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShapeKind {
    Rect,
    Ellipse,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stroke {
    pub color: Color,
    pub width: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Text {
    pub text: String,
    pub font_size: f32,
    pub color: Color,
    /// An outline around the letters (drawn outside them).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<Stroke>,
    /// Bends the text along an arc: 1 is an arch (∩) up to a half circle, -1 a smile (∪).
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub curve: f32,
    /// Extra space between letters, as a fraction of the font size.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub letter_spacing: f32,
    /// Font family name; empty means the default (Be Vietnam Pro).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(default)]
    pub weight: FontWeight,
    #[serde(default)]
    pub align: TextAlign,
    #[serde(default = "default_line_height")]
    pub line_height: f32,
}

fn default_line_height() -> f32 {
    1.25
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FontWeight {
    #[default]
    Regular,
    Bold,
    ExtraBold,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Image {
    /// Key of the image in the renderer's asset store.
    pub asset: String,
    #[serde(default)]
    pub fit: ImageFit,
    /// Part of the source image to show, as fractions of its width and height.
    /// `None` shows the whole image.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<Crop>,
    /// Colour adjustments. Filters in the UI are presets of these values.
    #[serde(default, skip_serializing_if = "Adjust::is_neutral")]
    pub adjust: Adjust,
    /// Shape the image is cut to (a frame): rectangle, circle, heart, star, hexagon.
    #[serde(default, skip_serializing_if = "is_default_mask")]
    pub mask: ImageMask,
    /// Corner rounding for the rectangle mask, in canvas pixels.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub corner_radius: f32,
    /// A line around the mask shape.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border: Option<Stroke>,
    /// A sticker-style outline that follows the opaque pixels (for cut-out images).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline: Option<Stroke>,
    /// Tone curves, applied after `adjust`.
    #[serde(default, skip_serializing_if = "Curves::is_neutral")]
    pub curves: Curves,
}

impl Image {
    pub fn new(asset: impl Into<String>) -> Self {
        Self {
            asset: asset.into(),
            fit: ImageFit::Cover,
            crop: None,
            adjust: Adjust::default(),
            mask: ImageMask::Rect,
            corner_radius: 0.0,
            border: None,
            outline: None,
            curves: Curves::default(),
        }
    }
}

/// Tone curves: one for all three colours, and one each for red, green and blue.
///
/// Each curve is a list of `[input, output]` points from 0 to 1, with inputs rising. An empty
/// list leaves that channel as it is. The curve runs smoothly through the points (monotone
/// cubic, so it never overshoots), and is flat before the first point and after the last.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Curves {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rgb: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub red: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub green: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blue: Vec<[f32; 2]>,
}

/// Most points a curve may have.
pub const MAX_CURVE_POINTS: usize = 16;

impl Curves {
    /// True when every curve leaves its channel unchanged.
    pub fn is_neutral(&self) -> bool {
        self.channels().iter().all(|c| curve_lut(c).is_none())
    }

    fn channels(&self) -> [&Vec<[f32; 2]>; 4] {
        [&self.rgb, &self.red, &self.green, &self.blue]
    }

    /// Checks the points: finite, from 0 to 1, inputs rising, not too many.
    pub fn validate(&self) -> Result<(), &'static str> {
        for c in self.channels() {
            if c.len() > MAX_CURVE_POINTS {
                return Err("a curve has at most 16 points");
            }
            if !c
                .iter()
                .flatten()
                .all(|v| v.is_finite() && (0.0..=1.0).contains(v))
            {
                return Err("curve points must be between 0 and 1");
            }
            if c.windows(2).any(|w| w[1][0] <= w[0][0]) {
                return Err("curve point inputs must rise from left to right");
            }
        }
        Ok(())
    }

    /// One lookup table per colour (red, green, blue), with the all-colours curve folded in.
    /// `None` when the curves change nothing.
    pub fn luts(&self) -> Option<[[u8; 256]; 3]> {
        if self.is_neutral() {
            return None;
        }
        let ident = identity_lut();
        let rgb = curve_lut(&self.rgb).unwrap_or(ident);
        let mut out = [ident; 3];
        for (o, ch) in out.iter_mut().zip([&self.red, &self.green, &self.blue]) {
            let ch = curve_lut(ch).unwrap_or(ident);
            for (i, v) in o.iter_mut().enumerate() {
                *v = ch[rgb[i] as usize];
            }
        }
        Some(out)
    }
}

fn identity_lut() -> [u8; 256] {
    std::array::from_fn(|i| i as u8)
}

/// A 256-entry table for one curve, or `None` when it is the identity. Uses only + - * /,
/// so the table is the same on every platform.
pub fn curve_lut(points: &[[f32; 2]]) -> Option<[u8; 256]> {
    if points.is_empty() {
        return None;
    }
    let n = points.len();
    let xs: Vec<f32> = points.iter().map(|p| p[0]).collect();
    let ys: Vec<f32> = points.iter().map(|p| p[1]).collect();
    // Fritsch-Carlson tangents: smooth, and never overshoots between points.
    let mut d = vec![0.0f32; n.saturating_sub(1)];
    for i in 0..n.saturating_sub(1) {
        d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
    }
    let mut m = vec![0.0f32; n];
    if n >= 2 {
        m[0] = d[0];
        m[n - 1] = d[n - 2];
        for i in 1..n - 1 {
            m[i] = if d[i - 1] * d[i] <= 0.0 {
                0.0
            } else {
                // Weighted harmonic mean of the slopes on each side.
                let (h0, h1) = (xs[i] - xs[i - 1], xs[i + 1] - xs[i]);
                let (w1, w2) = (2.0 * h1 + h0, h1 + 2.0 * h0);
                (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
            };
        }
    }
    let lut: [u8; 256] = std::array::from_fn(|i| {
        let x = i as f32 / 255.0;
        let y = if n == 1 || x <= xs[0] {
            ys[0]
        } else if x >= xs[n - 1] {
            ys[n - 1]
        } else {
            let k = xs.windows(2).position(|w| x < w[1]).unwrap_or(n - 2);
            let h = xs[k + 1] - xs[k];
            let t = (x - xs[k]) / h;
            let (t2, t3) = (t * t, t * t * t);
            (2.0 * t3 - 3.0 * t2 + 1.0) * ys[k]
                + (t3 - 2.0 * t2 + t) * h * m[k]
                + (-2.0 * t3 + 3.0 * t2) * ys[k + 1]
                + (t3 - t2) * h * m[k + 1]
        };
        (y.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
    });
    if lut == identity_lut() {
        None
    } else {
        Some(lut)
    }
}

/// Colour adjustments, each from -1 to 1, 0 = unchanged.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Adjust {
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub brightness: f32,
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub contrast: f32,
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub saturation: f32,
    /// Positive is warmer (more orange), negative is cooler (more blue).
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub warmth: f32,
}

impl Adjust {
    pub fn is_neutral(&self) -> bool {
        *self == Adjust::default()
    }

    fn values(&self) -> [f32; 4] {
        [self.brightness, self.contrast, self.saturation, self.warmth]
    }

    /// Every value between -1 and 1.
    pub fn is_valid(&self) -> bool {
        self.values()
            .iter()
            .all(|v| v.is_finite() && (-1.0..=1.0).contains(v))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageMask {
    #[default]
    Rect,
    Ellipse,
    Heart,
    Star,
    Hexagon,
}

fn is_default_mask(m: &ImageMask) -> bool {
    *m == ImageMask::Rect
}

/// A rectangle inside an image, in fractions (0 to 1) of the image's width and height.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Crop {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Crop {
    pub const FULL: Crop = Crop {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };

    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn is_valid(&self) -> bool {
        const EPS: f32 = 1e-4;
        [self.x, self.y, self.w, self.h]
            .iter()
            .all(|v| v.is_finite())
            && self.x >= -EPS
            && self.y >= -EPS
            && self.w > 0.0
            && self.h > 0.0
            && self.x + self.w <= 1.0 + EPS
            && self.y + self.h <= 1.0 + EPS
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageFit {
    #[default]
    Cover,
    Contain,
    Fill,
}
