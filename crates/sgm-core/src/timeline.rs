//! The video timeline (Cuộn mode).
//!
//! A video is the same document as a design, plus a main track of clips played one after
//! another. Layers are drawn over the clips; a layer with a `time` range shows only during
//! that range. A document with no clips is a still design, and `duration_ms` says how long
//! it plays when used as a video. All times are whole milliseconds, so every platform agrees.

use serde::{Deserialize, Serialize};

use crate::{CoreError, Document};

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
}

fn one() -> f32 {
    1.0
}

fn is_one(v: &f32) -> bool {
    *v == 1.0
}

impl Clip {
    pub fn duration_ms(&self) -> u64 {
        self.out_ms.saturating_sub(self.in_ms)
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
        if self.duration_ms() < MIN_CLIP_MS {
            return bad("a clip lasts at least 100 ms");
        }
        if !(self.volume.is_finite() && (0.0..=2.0).contains(&self.volume)) {
            return bad("volume must be between 0 and 2");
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
                    source_ms: c.in_ms + into,
                });
            }
            start = end;
        }
        None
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
            .find(|id| self.clip(id).is_none() && self.layer(id).is_none())
            .expect("an unused id exists")
    }
}
