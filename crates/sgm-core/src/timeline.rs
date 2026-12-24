//! The video timeline (Video mode).
//!
//! A video is the same document as a design, plus a main track of clips played one after
//! another. Layers are drawn over the clips; a layer with a `time` range shows only during
//! that range. A document with no clips is a still design, and `duration_ms` says how long
//! it plays when used as a video. All times are whole milliseconds, so every platform agrees.

use serde::{Deserialize, Serialize};

use crate::{Adjust, CoreError, Crop, Document};

/// One piece of a source video on the main track.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Clip {
    pub id: String,
    /// Key of the video in the app's media store.
    pub asset: String,
    /// Where the clip starts and ends in the source video, in milliseconds.
    pub in_ms: u64,
    pub out_ms: u64,
    /// Sound level, 0 = silent, 1 = as recorded.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub volume: f32,
    /// How the cut from the previous clip into this one looks. Ignored on the first clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<Transition>,
    /// Whether the picture fits inside the frame or fills it.
    #[serde(default, skip_serializing_if = "ClipFit::is_contain")]
    pub fit: ClipFit,
    /// Playback speed: 0.5 is half speed, 2 is twice as fast. The sound follows.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub speed: f32,
    /// A slow zoom across the clip, the usual way to bring a still photo to life.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zoom: Option<ClipZoom>,
    /// Colour, crop, rotation and mirroring of the picture.
    #[serde(default, skip_serializing_if = "ClipLook::is_plain")]
    pub look: ClipLook,
    /// A cut-out (a product without its background) drawn over the picture that hovers gently
    /// and moves more than the picture behind it, so a still shot gets some depth.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub float: Option<ClipFloat>,
}

/// A cut-out drawn over a clip, where it sits in fractions of the frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ClipFloat {
    /// Key of the picture in the app's media store.
    pub asset: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl ClipFloat {
    /// Where the cut-out is drawn at `p` (0 = clip start, 1 = end) of a clip moving by `zoom`:
    /// it follows the camera half again as much as the picture behind it and bobs up and down
    /// once every 2.4 seconds. `t_ms` is the time since the clip started.
    pub fn box_at(&self, zoom: Option<ClipZoom>, p: f32, t_ms: f32) -> (f32, f32, f32, f32) {
        let (s, (dx, dy)) = zoom.map_or((1.0, (0.0, 0.0)), |z| (z.scale_at(p), z.offset_at(p)));
        let k = 1.0 + (s - 1.0) * 1.5;
        let bob = (t_ms / 2400.0 * std::f32::consts::TAU).sin() * 0.012;
        let cx = 0.5 + (self.x + self.w / 2.0 - 0.5) * k + dx * 1.5;
        let cy = 0.5 + (self.y + self.h / 2.0 - 0.5) * k + dy * 1.5 + bob;
        let (w, h) = (self.w * k, self.h * k);
        (cx - w / 2.0, cy - h / 2.0, w, h)
    }
}

/// How a clip's picture is changed before it is placed in the frame: cut to `crop` (fractions of
/// the source picture), turned by `rotate` degrees clockwise, mirrored left to right when `flip`,
/// then coloured by `adjust` (the same adjustments as photos in Hình mode).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ClipLook {
    #[serde(default, skip_serializing_if = "Adjust::is_neutral")]
    pub adjust: Adjust,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<Crop>,
    #[serde(default, skip_serializing_if = "is_zero_u16")]
    pub rotate: u16,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub flip: bool,
    /// Where the crop's centre goes over time, so the crop keeps a moving subject in view.
    /// Sorted by source time; empty keeps the crop still.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub follow: Vec<FollowPoint>,
}

/// The centre of a following crop at source moment `t` (ms), in fractions of the picture.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FollowPoint {
    pub t: u64,
    pub x: f32,
    pub y: f32,
}

/// At most this many follow points on one clip (one every half second of a 45-minute clip).
pub const MAX_FOLLOW_POINTS: usize = 5400;

fn is_zero_u16(v: &u16) -> bool {
    *v == 0
}

impl ClipLook {
    pub fn is_plain(&self) -> bool {
        *self == ClipLook::default()
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if !self.adjust.is_valid() {
            return Err("colour adjustments must be between -1 and 1");
        }
        if let Some(c) = self.crop {
            if !c.is_valid() {
                return Err("crop must lie inside the picture (fractions 0 to 1, size above 0)");
            }
        }
        if !matches!(self.rotate, 0 | 90 | 180 | 270) {
            return Err("rotate must be 0, 90, 180 or 270");
        }
        if self.follow.len() > MAX_FOLLOW_POINTS {
            return Err("too many follow points");
        }
        let in_range = |v: f32| v.is_finite() && (0.0..=1.0).contains(&v);
        if !self.follow.iter().all(|p| in_range(p.x) && in_range(p.y)) {
            return Err("follow points must lie inside the picture (0 to 1)");
        }
        if self.follow.windows(2).any(|w| w[1].t <= w[0].t) {
            return Err("follow points must be in time order");
        }
        Ok(())
    }

    /// The crop at source moment `t`: moved so its centre follows the subject, kept inside the
    /// picture. Without follow points it is the crop as set.
    pub fn crop_at(&self, t: u64) -> Option<Crop> {
        let mut c = self.crop?;
        let (Some(first), Some(last)) = (self.follow.first(), self.follow.last()) else {
            return Some(c);
        };
        let (x, y) = if t <= first.t {
            (first.x, first.y)
        } else if t >= last.t {
            (last.x, last.y)
        } else {
            let i = self.follow.partition_point(|p| p.t <= t);
            let (a, b) = (self.follow[i - 1], self.follow[i]);
            let k = (t - a.t) as f32 / (b.t - a.t) as f32;
            (a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)
        };
        c.x = (x - c.w / 2.0).clamp(0.0, 1.0 - c.w);
        c.y = (y - c.h / 2.0).clamp(0.0, 1.0 - c.h);
        Some(c)
    }
}

/// A slow camera move over a whole clip, the usual way to bring a still photo to life.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClipZoom {
    /// From the full picture to 20 % closer.
    In,
    /// From 20 % closer back to the full picture.
    Out,
    /// 15 % closer, the picture gliding to the left (the camera moves right).
    PanLeft,
    /// 15 % closer, gliding to the right.
    PanRight,
    /// 15 % closer, gliding up.
    PanUp,
    /// 15 % closer, gliding down.
    PanDown,
}

/// How far a pan moves the picture each way, in fractions of the frame; the 15 % zoom leaves
/// 7.5 % spare on each side, so the frame never shows an edge.
const PAN: f32 = 0.065;

impl ClipZoom {
    /// How much larger than normal the picture is drawn at `p` (0 = clip start, 1 = end).
    pub fn scale_at(self, p: f32) -> f32 {
        let p = p.clamp(0.0, 1.0);
        match self {
            ClipZoom::In => 1.0 + 0.2 * p,
            ClipZoom::Out => 1.2 - 0.2 * p,
            _ => 1.15,
        }
    }

    /// How far the picture's centre is moved at `p`, in fractions of the frame (x, y).
    pub fn offset_at(self, p: f32) -> (f32, f32) {
        // Eased, so the move starts and ends softly.
        let p = p.clamp(0.0, 1.0);
        let e = p * p * (3.0 - 2.0 * p);
        let d = PAN - 2.0 * PAN * e;
        match self {
            ClipZoom::In | ClipZoom::Out => (0.0, 0.0),
            ClipZoom::PanLeft => (d, 0.0),
            ClipZoom::PanRight => (-d, 0.0),
            ClipZoom::PanUp => (0.0, d),
            ClipZoom::PanDown => (0.0, -d),
        }
    }
}

/// Slowest and fastest clip speed.
pub const MIN_SPEED: f32 = 0.25;
pub const MAX_SPEED: f32 = 4.0;

/// When a layer shows, as `SetTimeline` restores it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LayerTime {
    pub id: String,
    #[serde(default)]
    pub time: Option<TimeRange>,
}

/// How a clip's picture sits in the frame.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClipFit {
    /// The whole picture shows, with the background colour around it.
    #[default]
    Contain,
    /// The picture fills the frame; what sticks out is cut off.
    Cover,
}

impl ClipFit {
    fn is_contain(&self) -> bool {
        *self == ClipFit::Contain
    }
}

/// A piece of music or other sound on the sound track, under the clips.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AudioItem {
    pub id: String,
    /// Key of the sound file in the app's media store.
    pub asset: String,
    /// When it starts on the timeline.
    #[serde(default)]
    pub start_ms: u64,
    /// The part of the source file used.
    pub in_ms: u64,
    pub out_ms: u64,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub volume: f32,
    /// Grows from silence over this long at the start.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub fade_in_ms: u64,
    /// Sinks to silence over this long at the end.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub fade_out_ms: u64,
}

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

impl AudioItem {
    pub fn duration_ms(&self) -> u64 {
        self.out_ms.saturating_sub(self.in_ms)
    }

    pub fn end_ms(&self) -> u64 {
        self.start_ms + self.duration_ms()
    }

    pub fn validate(&self) -> Result<(), CoreError> {
        let bad = |what: &str| Err(CoreError::Invalid(format!("sound {:?}: {what}", self.id)));
        if self.id.trim().is_empty() || self.asset.trim().is_empty() {
            return bad("id and asset must not be empty");
        }
        if self.duration_ms() < MIN_CLIP_MS {
            return bad("a sound lasts at least 100 ms");
        }
        if !(self.volume.is_finite() && (0.0..=2.0).contains(&self.volume)) {
            return bad("volume must be between 0 and 2");
        }
        if self.fade_in_ms + self.fade_out_ms > self.duration_ms() {
            return bad("fades are longer than the sound");
        }
        Ok(())
    }

    /// The sound level at timeline moment `t`, fades included (0 outside the item).
    pub fn level_at(&self, t: u64) -> f32 {
        if t < self.start_ms || t >= self.end_ms() {
            return 0.0;
        }
        let into = t - self.start_ms;
        let left = self.end_ms() - t;
        let mut k = 1.0f32;
        if self.fade_in_ms > 0 && into < self.fade_in_ms {
            k = k.min(into as f32 / self.fade_in_ms as f32);
        }
        if self.fade_out_ms > 0 && left < self.fade_out_ms {
            k = k.min(left as f32 / self.fade_out_ms as f32);
        }
        k * self.volume
    }
}

/// One line of subtitles.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Caption {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    /// Where this line sits, 0 (top) to 1 (bottom), instead of the style's position: a sales
    /// video moves its subtitles off the product scene by scene.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<f32>,
}

impl Caption {
    pub fn validate(&self) -> Result<(), CoreError> {
        if self.id.trim().is_empty() {
            return Err(CoreError::Invalid("caption id must not be empty".into()));
        }
        if self.end_ms <= self.start_ms {
            return Err(CoreError::Invalid(format!(
                "caption {:?}: end_ms must be after start_ms",
                self.id
            )));
        }
        Ok(())
    }
}

/// How subtitles look. Sizes are fractions of the frame, so they suit any frame size.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CaptionStyle {
    /// Font family; empty means the default.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub font: String,
    /// Letter height as a share of the frame width.
    pub size: f32,
    pub color: crate::Color,
    /// An outline around the letters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<crate::Stroke>,
    /// A box behind the words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<crate::Color>,
    /// Where the middle of the words sits, from 0 (top) to 1 (bottom).
    pub position: f32,
    #[serde(default = "yes_bold")]
    pub bold: bool,
}

fn yes_bold() -> bool {
    true
}

impl Default for CaptionStyle {
    fn default() -> Self {
        Self {
            font: String::new(),
            size: 0.055,
            color: crate::Color::WHITE,
            stroke: Some(crate::Stroke {
                color: crate::Color::BLACK,
                width: 6.0,
            }),
            background: None,
            position: 0.78,
            bold: true,
        }
    }
}

impl CaptionStyle {
    pub fn validate(&self) -> Result<(), CoreError> {
        if !(self.size.is_finite() && (0.01..=0.3).contains(&self.size))
            || !(self.position.is_finite() && (0.0..=1.0).contains(&self.position))
        {
            return Err(CoreError::Invalid(
                "caption size or position is out of range".into(),
            ));
        }
        Ok(())
    }
}

/// The look of a cut between two clips.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransitionKind {
    /// The two clips blend into each other.
    Fade,
    /// Out to the background colour, then in.
    Dip,
    /// The new clip pushes the old one out to the left.
    Slide,
    /// The new clip is uncovered from left to right.
    Wipe,
    /// The new clip grows from the centre over the old one.
    Zoom,
}

/// A transition, centred on the cut. During it the old clip runs on past its end and the
/// new one starts early by half the duration each, so the timeline keeps its length.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transition {
    pub kind: TransitionKind,
    pub duration_ms: u64,
}

/// Longest transition.
pub const MAX_TRANSITION_MS: u64 = 2000;

/// A transition as it plays: from `start_ms` to `end_ms` on the timeline, into clip `index`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TransitionAt {
    pub index: usize,
    pub kind: TransitionKind,
    pub start_ms: u64,
    pub end_ms: u64,
}

impl TransitionAt {
    /// How far along the transition is at `t`, 0 to 1.
    pub fn progress(&self, t: u64) -> f32 {
        let len = self.end_ms.saturating_sub(self.start_ms).max(1);
        (t.saturating_sub(self.start_ms).min(len) as f32) / (len as f32)
    }
}

/// How a layer comes in or goes out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnimKind {
    Fade,
    /// Rises from below.
    Rise,
    /// Slides in from the left (out to the right).
    Slide,
    /// Pops out of nothing with a small bounce.
    Pop,
    /// Comes from larger down to its size.
    Zoom,
    /// Text appears letter by letter. Other layers fade.
    Type,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Anim {
    pub kind: AnimKind,
    pub duration_ms: u64,
}

/// Longest in or out animation.
pub const MAX_ANIM_MS: u64 = 5000;

/// What an animation does to a layer at one moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Motion {
    /// Multiplies the layer's opacity.
    pub alpha: f32,
    /// Moves the layer, in canvas pixels.
    pub dx: f32,
    pub dy: f32,
    /// Scales the layer around its centre.
    pub scale: f32,
    /// Share of a text's letters shown, 0 to 1.
    pub reveal: f32,
}

impl Motion {
    pub const STILL: Motion = Motion {
        alpha: 1.0,
        dx: 0.0,
        dy: 0.0,
        scale: 1.0,
        reveal: 1.0,
    };

    pub fn is_still(&self) -> bool {
        *self == Motion::STILL
    }
}

impl Anim {
    pub fn validate(&self) -> Result<(), CoreError> {
        if self.duration_ms == 0 || self.duration_ms > MAX_ANIM_MS {
            return Err(CoreError::Invalid(
                "an animation lasts between 1 ms and 5 s".into(),
            ));
        }
        Ok(())
    }

    /// The motion at `p` (0 = start of the way in, 1 = fully in) for a layer of size `w`×`h`.
    /// Only + - * / so every platform computes the same pixels.
    fn motion(&self, p: f32, w: f32, h: f32, leaving: bool) -> Motion {
        let p = p.clamp(0.0, 1.0);
        let q = 1.0 - p;
        // Ease out: fast, then settling.
        let e = 1.0 - q * q * q;
        let mut m = Motion::STILL;
        match self.kind {
            AnimKind::Fade => m.alpha = p,
            AnimKind::Rise => {
                m.alpha = p;
                m.dy = (1.0 - e) * (h * 0.6).max(40.0);
            }
            AnimKind::Slide => {
                m.alpha = p;
                let d = (1.0 - e) * (w * 0.6).max(40.0);
                m.dx = if leaving { d } else { -d };
            }
            AnimKind::Pop => {
                // Back ease: overshoots a little past full size, then settles.
                let s = 1.70158;
                let b =
                    1.0 + (s + 1.0) * (p - 1.0) * (p - 1.0) * (p - 1.0) + s * (p - 1.0) * (p - 1.0);
                m.scale = (0.3 + 0.7 * b).max(0.01);
                m.alpha = (p * 3.0).min(1.0);
            }
            AnimKind::Zoom => {
                m.scale = 1.0 + 0.5 * (1.0 - e);
                m.alpha = p;
            }
            AnimKind::Type => m.reveal = p,
        }
        m
    }
}

impl crate::Layer {
    /// The animation state at `t` for a layer that shows until `end_ms` when it has no time range.
    pub fn motion_at(&self, t: u64, timeline_end_ms: u64) -> Motion {
        if self.anim_in.is_none() && self.anim_out.is_none() {
            return Motion::STILL;
        }
        let (start, end) = match self.time {
            Some(r) => (r.start_ms, r.end_ms),
            None => (0, timeline_end_ms),
        };
        let typing = matches!(self.content, crate::Content::Text(_));
        let mut m = Motion::STILL;
        let (w, h) = (self.frame.w, self.frame.h);
        if let Some(a) = self.anim_in {
            let len = a.duration_ms.min(end.saturating_sub(start)).max(1);
            if t < start + len {
                let p = t.saturating_sub(start) as f32 / len as f32;
                m = fix_type(a, typing).motion(p, w, h, false);
            }
        }
        if let Some(a) = self.anim_out {
            let len = a.duration_ms.min(end.saturating_sub(start)).max(1);
            if t + len > end {
                let p = end.saturating_sub(t) as f32 / len as f32;
                let o = fix_type(a, typing).motion(p, w, h, true);
                m.alpha *= o.alpha;
                m.dx += o.dx;
                m.dy += o.dy;
                m.scale *= o.scale;
                m.reveal = m.reveal.min(o.reveal);
            }
        }
        m
    }
}

/// Letter by letter only works on text; anything else fades instead.
fn fix_type(a: Anim, text: bool) -> Anim {
    if a.kind == AnimKind::Type && !text {
        Anim {
            kind: AnimKind::Fade,
            ..a
        }
    } else {
        a
    }
}

fn one() -> f32 {
    1.0
}

fn is_one(v: &f32) -> bool {
    *v == 1.0
}

impl Clip {
    /// How much of the source file the clip uses.
    pub fn source_len_ms(&self) -> u64 {
        self.out_ms.saturating_sub(self.in_ms)
    }

    /// How long the clip plays on the timeline, after its speed.
    pub fn duration_ms(&self) -> u64 {
        if self.speed == 1.0 {
            return self.source_len_ms();
        }
        ((self.source_len_ms() as f64) / (self.speed as f64)).round() as u64
    }

    /// Where in the source file the clip is, `into` milliseconds after it starts on the timeline.
    pub fn source_at(&self, into: u64) -> u64 {
        let s = if self.speed == 1.0 {
            into
        } else {
            ((into as f64) * (self.speed as f64)).round() as u64
        };
        (self.in_ms + s).min(self.out_ms.saturating_sub(1).max(self.in_ms))
    }

    pub fn validate(&self) -> Result<(), CoreError> {
        let bad = |what: &str| Err(CoreError::Invalid(format!("clip {:?}: {what}", self.id)));
        if self.id.trim().is_empty() {
            return bad("id must not be empty");
        }
        if self.asset.trim().is_empty() {
            return bad("asset must not be empty");
        }
        if self.out_ms <= self.in_ms {
            return bad("out_ms must be after in_ms");
        }
        if self.source_len_ms() < MIN_CLIP_MS || self.duration_ms() < MIN_CLIP_MS {
            return bad("a clip lasts at least 100 ms");
        }
        if !(self.volume.is_finite() && (0.0..=2.0).contains(&self.volume)) {
            return bad("volume must be between 0 and 2");
        }
        if !(self.speed.is_finite() && (MIN_SPEED..=MAX_SPEED).contains(&self.speed)) {
            return bad("speed must be between 0.25 and 4");
        }
        if let Err(e) = self.look.validate() {
            return bad(e);
        }
        if let Some(t) = self.transition {
            if t.duration_ms < MIN_CLIP_MS || t.duration_ms > MAX_TRANSITION_MS {
                return bad("a transition lasts between 0.1 and 2 seconds");
            }
        }
        Ok(())
    }
}

/// Shortest clip a split or trim may leave.
pub const MIN_CLIP_MS: u64 = 100;

/// When a layer shows, in timeline milliseconds: from `start_ms` up to, not including, `end_ms`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimeRange {
    pub start_ms: u64,
    pub end_ms: u64,
}

impl TimeRange {
    pub fn new(start_ms: u64, end_ms: u64) -> Self {
        Self { start_ms, end_ms }
    }

    pub fn contains(&self, t: u64) -> bool {
        t >= self.start_ms && t < self.end_ms
    }
}

/// Where the timeline is at a moment: which clip plays and where in its source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ClipAt {
    pub index: usize,
    /// When this clip starts on the timeline.
    pub start_ms: u64,
    /// The moment to show from the source video.
    pub source_ms: u64,
}

impl Document {
    /// How long the video runs: the clips back to back, or `duration_ms` with no clips.
    pub fn timeline_ms(&self) -> u64 {
        if self.clips.is_empty() {
            self.duration_ms
        } else {
            self.clips.iter().map(Clip::duration_ms).sum()
        }
    }

    /// Where each clip starts on the timeline.
    pub fn clip_starts(&self) -> Vec<u64> {
        let mut t = 0;
        self.clips
            .iter()
            .map(|c| {
                let s = t;
                t += c.duration_ms();
                s
            })
            .collect()
    }

    /// The clip playing at `t`, if any. The very end of the timeline shows the last frame.
    pub fn clip_at(&self, t: u64) -> Option<ClipAt> {
        let mut start = 0;
        for (index, c) in self.clips.iter().enumerate() {
            let end = start + c.duration_ms();
            if t < end || index + 1 == self.clips.len() {
                let into = t
                    .saturating_sub(start)
                    .min(c.duration_ms().saturating_sub(1));
                return Some(ClipAt {
                    index,
                    start_ms: start,
                    source_ms: c.source_at(into),
                });
            }
            start = end;
        }
        None
    }

    /// The transition into clip `index` as it plays. It never lasts longer than either clip.
    pub fn transition_at_cut(&self, index: usize) -> Option<TransitionAt> {
        if index == 0 {
            return None;
        }
        let clip = self.clips.get(index)?;
        let t = clip.transition?;
        let before = self.clips.get(index - 1)?;
        let len = t
            .duration_ms
            .min(clip.duration_ms())
            .min(before.duration_ms());
        let cut = self.clip_starts()[index];
        Some(TransitionAt {
            index,
            kind: t.kind,
            start_ms: cut - len / 2,
            end_ms: cut - len / 2 + len,
        })
    }

    /// The transition playing at `t`, if any.
    pub fn transition_at(&self, t: u64) -> Option<TransitionAt> {
        (1..self.clips.len())
            .filter_map(|i| self.transition_at_cut(i))
            .find(|tr| t >= tr.start_ms && t < tr.end_ms)
    }

    /// Removes the stretch `start..end` of the timeline: the clips there are cut out, later
    /// subtitles and timed layers move up to close the gap. Music stays where it is.
    pub fn cut_range(&mut self, start: u64, end: u64) -> Result<(), CoreError> {
        let total = self.timeline_ms();
        let end = end.min(total);
        if self.clips.is_empty() || end <= start || end - start < 50 {
            return Err(CoreError::Invalid("nothing to cut there".into()));
        }
        if total - (end - start) < MIN_CLIP_MS {
            return Err(CoreError::Invalid(
                "a cut cannot remove the whole video".into(),
            ));
        }
        let gap = end - start;
        let starts = self.clip_starts();
        let mut kept = Vec::new();
        for (i, c) in self.clips.iter().enumerate() {
            let (cs, ce) = (starts[i], starts[i] + c.duration_ms());
            if ce <= start || cs >= end {
                kept.push(c.clone());
                continue;
            }
            // The part before the cut, then the part after it; too short a piece is dropped.
            if cs < start {
                let mut a = c.clone();
                a.out_ms = c.source_at(start - cs);
                if a.source_len_ms() >= MIN_CLIP_MS && a.duration_ms() >= MIN_CLIP_MS {
                    kept.push(a);
                }
            }
            if ce > end {
                let mut b = c.clone();
                b.in_ms = c.source_at(end - cs);
                if cs < start {
                    b.id = self.next_clip_id_except(&c.id, &kept);
                    b.transition = None;
                } else {
                    b.transition = None;
                }
                if b.source_len_ms() >= MIN_CLIP_MS && b.duration_ms() >= MIN_CLIP_MS {
                    kept.push(b);
                }
            }
        }
        let shift = |t: u64| {
            if t >= end {
                t - gap
            } else if t > start {
                start
            } else {
                t
            }
        };
        let mut caps = Vec::new();
        for c in &self.captions {
            let (s, e) = (shift(c.start_ms), shift(c.end_ms));
            if e > s {
                caps.push(Caption {
                    start_ms: s,
                    end_ms: e,
                    ..c.clone()
                });
            }
        }
        for l in &mut self.layers {
            if let Some(r) = l.time {
                let (s, e) = (shift(r.start_ms), shift(r.end_ms));
                // A layer that only showed inside the cut keeps its length, from the cut on.
                l.time = Some(if e > s {
                    TimeRange::new(s, e)
                } else {
                    TimeRange::new(s, s + (r.end_ms - r.start_ms))
                });
            }
        }
        self.clips = kept;
        self.captions = caps;
        Ok(())
    }

    fn next_clip_id_except(&self, base: &str, taken: &[Clip]) -> String {
        (2..)
            .map(|n| format!("{base}-{n}"))
            .find(|id| !self.id_in_use(id) && !taken.iter().any(|c| &c.id == id))
            .expect("an unused id exists")
    }

    /// The subtitle line showing at `t`, if any.
    pub fn caption_at(&self, t: u64) -> Option<&Caption> {
        self.captions
            .iter()
            .find(|c| t >= c.start_ms && t < c.end_ms)
    }

    pub fn audio_item(&self, id: &str) -> Option<&AudioItem> {
        self.audio.iter().find(|a| a.id == id)
    }

    pub fn caption(&self, id: &str) -> Option<&Caption> {
        self.captions.iter().find(|c| c.id == id)
    }

    /// Whether any layer, clip, sound or caption already has this id.
    pub fn id_in_use(&self, id: &str) -> bool {
        self.layer(id).is_some()
            || self.clip(id).is_some()
            || self.audio_item(id).is_some()
            || self.caption(id).is_some()
    }

    pub fn clip(&self, id: &str) -> Option<&Clip> {
        self.clips.iter().find(|c| c.id == id)
    }

    pub fn clip_index(&self, id: &str) -> Option<usize> {
        self.clips.iter().position(|c| c.id == id)
    }

    /// An id like `clip-3` that no clip and no layer uses yet.
    pub fn next_clip_id(&self, prefix: &str) -> String {
        (1..)
            .map(|n| format!("{prefix}-{n}"))
            .find(|id| !self.id_in_use(id))
            .expect("an unused id exists")
    }
}
