//! Every change to a document is a [`Command`]. The UI, the AI assistant and the MCP server all
//! send the same commands, so anything the AI does can be inspected, edited and undone.

use crate::color::Color;
use crate::model::{Content, Document, Frame, Layer, Shadow};
use crate::timeline::{
    Anim, AudioItem, Caption, CaptionStyle, Clip, ClipFit, ClipLook, ClipZoom, LayerTime,
    TimeRange, Transition, MIN_CLIP_MS,
};
use crate::CoreError;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Command {
    /// Inserts a layer. Without `index` it goes on top.
    AddLayer {
        layer: Layer,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    RemoveLayer {
        id: String,
    },
    UpdateLayer {
        id: String,
        patch: LayerPatch,
    },
    /// Moves a layer to a new position in the stack (0 = bottom).
    MoveLayer {
        id: String,
        index: usize,
    },
    SetCanvas {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        width: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        height: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        background: Option<Color>,
    },
    /// Puts a clip on the main track. Without `index` it goes at the end.
    AddClip {
        clip: Clip,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    RemoveClip {
        id: String,
    },
    /// Trims a clip or changes its volume. Missing fields stay as they are.
    UpdateClip {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        in_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        out_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        volume: Option<f32>,
        /// The cut into this clip; `null` makes it a plain cut.
        #[serde(
            default,
            deserialize_with = "double_option",
            skip_serializing_if = "Option::is_none"
        )]
        transition: Option<Option<Transition>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fit: Option<ClipFit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        speed: Option<f32>,
        /// `null` stops the zoom.
        #[serde(
            default,
            deserialize_with = "double_option",
            skip_serializing_if = "Option::is_none"
        )]
        zoom: Option<Option<ClipZoom>>,
        /// Replaces the whole look (colour, crop, rotation, mirroring).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        look: Option<ClipLook>,
        /// Puts another video or photo in the clip's place (filling a template's empty scene).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        asset: Option<String>,
    },
    /// Cuts the stretch `start_ms..end_ms` out of the video (see `Document::cut_range`).
    CutRange {
        start_ms: u64,
        end_ms: u64,
    },
    /// Puts back clips, subtitles and layer times as they were; the undo of `CutRange`.
    SetTimeline {
        clips: Vec<Clip>,
        captions: Vec<Caption>,
        layer_times: Vec<LayerTime>,
    },
    /// Puts a sound on the sound track. Without `index` it goes last.
    AddAudio {
        item: AudioItem,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    RemoveAudio {
        id: String,
    },
    /// Moves, trims, sets the volume or fades of a sound. Missing fields stay as they are.
    UpdateAudio {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        in_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        out_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        volume: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fade_in_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fade_out_ms: Option<u64>,
    },
    /// Replaces all subtitles at once (an imported .srt file, or recognised speech).
    SetCaptions {
        captions: Vec<Caption>,
    },
    /// Changes one subtitle line. Missing fields stay as they are.
    UpdateCaption {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        end_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    /// Sets how subtitles look; `null` goes back to the default style.
    SetCaptionStyle {
        style: Option<CaptionStyle>,
    },
    /// Switches a whole row of the timeline off or back on.
    SetTrackHidden {
        track: crate::Track,
        hidden: bool,
    },
    /// Moves a clip to a new place on the main track (0 = first).
    MoveClip {
        id: String,
        index: usize,
    },
    /// Cuts a clip in two at timeline moment `at_ms`; the second half gets `new_id`.
    SplitClip {
        id: String,
        at_ms: u64,
        new_id: String,
    },
    /// Sets how long a document without clips plays.
    SetDuration {
        duration_ms: u64,
    },
    /// Several commands applied and undone as one step. If one fails, none apply.
    Batch {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        commands: Vec<Command>,
    },
}

/// Fields to change on a layer. Missing fields stay as they are.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct LayerPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<Frame>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
    /// Replaces the whole content (type and all its fields).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<Content>,
    /// Shortcut: the words of a text layer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Shortcut: text colour, or fill of a shape.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_x: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_y: Option<bool>,
    /// `null` removes the shadow.
    #[serde(
        default,
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub shadow: Option<Option<Shadow>>,
    /// Group id; an empty string takes the layer out of its group.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// When the layer shows in a video; `null` shows it the whole time.
    #[serde(
        default,
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub time: Option<Option<TimeRange>>,
    /// How the layer comes in; `null` removes it.
    #[serde(
        default,
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub anim_in: Option<Option<Anim>>,
    /// How the layer goes out; `null` removes it.
    #[serde(
        default,
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub anim_out: Option<Option<Anim>>,
}

/// Tells a missing field (`None`) from an explicit `null` (`Some(None)`).
fn double_option<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::Deserialize<'de>,
{
    Ok(Some(Option::deserialize(d)?))
}

impl Command {
    /// A short description for the undo menu.
    pub fn label(&self) -> String {
        match self {
            Command::AddLayer { layer, .. } => format!("Thêm {}", layer.id),
            Command::RemoveLayer { id } => format!("Xóa {id}"),
            Command::UpdateLayer { id, .. } => format!("Sửa {id}"),
            Command::MoveLayer { id, .. } => format!("Đổi thứ tự {id}"),
            Command::SetCanvas { .. } => "Đổi khung".to_string(),
            Command::AddClip { .. } => "Thêm đoạn video".to_string(),
            Command::RemoveClip { .. } => "Xóa đoạn video".to_string(),
            Command::UpdateClip { .. } => "Cắt đoạn video".to_string(),
            Command::MoveClip { .. } => "Đổi thứ tự đoạn video".to_string(),
            Command::SplitClip { .. } => "Tách đoạn video".to_string(),
            Command::CutRange { .. } => "Cắt bỏ đoạn".to_string(),
            Command::SetTimeline { .. } => "Đặt lại dòng thời gian".to_string(),
            Command::AddAudio { .. } => "Thêm nhạc".to_string(),
            Command::RemoveAudio { .. } => "Xóa nhạc".to_string(),
            Command::UpdateAudio { .. } => "Sửa nhạc".to_string(),
            Command::SetCaptions { .. } => "Đặt phụ đề".to_string(),
            Command::UpdateCaption { .. } => "Sửa phụ đề".to_string(),
            Command::SetCaptionStyle { .. } => "Kiểu phụ đề".to_string(),
            Command::SetTrackHidden { hidden: true, .. } => "Ẩn dòng".to_string(),
            Command::SetTrackHidden { hidden: false, .. } => "Hiện dòng".to_string(),
            Command::SetDuration { .. } => "Đổi thời lượng".to_string(),
            Command::Batch { label, commands } => label
                .clone()
                .unwrap_or_else(|| format!("{} thao tác", commands.len())),
        }
    }
}

/// Applies `cmd` to `doc` and returns the command that undoes it.
/// On error the document is left unchanged.
pub fn apply(doc: &mut Document, cmd: &Command) -> Result<Command, CoreError> {
    match cmd {
        Command::AddLayer { layer, index } => {
            layer.validate()?;
            if doc.id_in_use(&layer.id) {
                return Err(CoreError::DuplicateLayerId(layer.id.clone()));
            }
            let at = index.unwrap_or(doc.layers.len());
            if at > doc.layers.len() {
                return Err(CoreError::IndexOutOfRange(at));
            }
            doc.layers.insert(at, layer.clone());
            Ok(Command::RemoveLayer {
                id: layer.id.clone(),
            })
        }
        Command::RemoveLayer { id } => {
            let at = find(doc, id)?;
            let layer = doc.layers.remove(at);
            Ok(Command::AddLayer {
                layer,
                index: Some(at),
            })
        }
        Command::UpdateLayer { id, patch } => {
            let at = find(doc, id)?;
            let before = doc.layers[at].clone();
            let mut after = before.clone();
            let inverse = patch_layer(&mut after, patch)?;
            after.validate()?;
            doc.layers[at] = after;
            Ok(Command::UpdateLayer {
                id: id.clone(),
                patch: inverse,
            })
        }
        Command::MoveLayer { id, index } => {
            let from = find(doc, id)?;
            if *index >= doc.layers.len() {
                return Err(CoreError::IndexOutOfRange(*index));
            }
            let layer = doc.layers.remove(from);
            doc.layers.insert(*index, layer);
            Ok(Command::MoveLayer {
                id: id.clone(),
                index: from,
            })
        }
        Command::SetCanvas {
            width,
            height,
            background,
        } => {
            let inverse = Command::SetCanvas {
                width: width.map(|_| doc.width),
                height: height.map(|_| doc.height),
                background: background.map(|_| doc.background),
            };
            let mut next = doc.clone();
            if let Some(w) = width {
                next.width = *w;
            }
            if let Some(h) = height {
                next.height = *h;
            }
            if let Some(bg) = background {
                next.background = *bg;
            }
            next.validate()?;
            *doc = next;
            Ok(inverse)
        }
        Command::AddClip { clip, index } => {
            clip.validate()?;
            if doc.id_in_use(&clip.id) {
                return Err(CoreError::Invalid(format!(
                    "id {:?} is used twice",
                    clip.id
                )));
            }
            let at = index.unwrap_or(doc.clips.len());
            if at > doc.clips.len() {
                return Err(CoreError::IndexOutOfRange(at));
            }
            doc.clips.insert(at, clip.clone());
            Ok(Command::RemoveClip {
                id: clip.id.clone(),
            })
        }
        Command::RemoveClip { id } => {
            let at = find_clip(doc, id)?;
            let clip = doc.clips.remove(at);
            Ok(Command::AddClip {
                clip,
                index: Some(at),
            })
        }
        Command::UpdateClip {
            id,
            in_ms,
            out_ms,
            volume,
            transition,
            fit,
            speed,
            zoom,
            look,
            asset,
        } => {
            let at = find_clip(doc, id)?;
            let before = doc.clips[at].clone();
            let mut after = before.clone();
            if let Some(v) = in_ms {
                after.in_ms = *v;
            }
            if let Some(v) = out_ms {
                after.out_ms = *v;
            }
            if let Some(v) = volume {
                after.volume = *v;
            }
            if let Some(v) = transition {
                after.transition = *v;
            }
            if let Some(v) = fit {
                after.fit = *v;
            }
            if let Some(v) = speed {
                after.speed = *v;
            }
            if let Some(v) = zoom {
                after.zoom = *v;
            }
            if let Some(v) = look {
                after.look = v.clone();
            }
            if let Some(v) = asset {
                after.asset = v.clone();
            }
            after.validate()?;
            doc.clips[at] = after;
            Ok(Command::UpdateClip {
                id: id.clone(),
                in_ms: in_ms.map(|_| before.in_ms),
                out_ms: out_ms.map(|_| before.out_ms),
                volume: volume.map(|_| before.volume),
                transition: transition.map(|_| before.transition),
                fit: fit.map(|_| before.fit),
                speed: speed.map(|_| before.speed),
                zoom: zoom.map(|_| before.zoom),
                look: look.as_ref().map(|_| before.look.clone()),
                asset: asset.as_ref().map(|_| before.asset.clone()),
            })
        }
        Command::MoveClip { id, index } => {
            let from = find_clip(doc, id)?;
            if *index >= doc.clips.len() {
                return Err(CoreError::IndexOutOfRange(*index));
            }
            let clip = doc.clips.remove(from);
            doc.clips.insert(*index, clip);
            Ok(Command::MoveClip {
                id: id.clone(),
                index: from,
            })
        }
        Command::SplitClip { id, at_ms, new_id } => {
            let at = find_clip(doc, id)?;
            let start = doc.clip_starts()[at];
            let clip = doc.clips[at].clone();
            let cut = clip.source_at(at_ms.saturating_sub(start));
            if *at_ms < start + MIN_CLIP_MS || cut + MIN_CLIP_MS > clip.out_ms {
                return Err(CoreError::Invalid(
                    "split point must leave at least 100 ms on each side".into(),
                ));
            }
            let first = Clip {
                out_ms: cut,
                ..clip.clone()
            };
            // A cut inside one shot is a plain cut.
            let second = Clip {
                id: new_id.clone(),
                in_ms: cut,
                transition: None,
                ..clip.clone()
            };
            // Add the second half first, so a bad id fails before anything changes.
            let undo_add = apply(
                doc,
                &Command::AddClip {
                    clip: second,
                    index: Some(at + 1),
                },
            )?;
            doc.clips[at] = first;
            Ok(Command::Batch {
                label: None,
                commands: vec![
                    undo_add,
                    Command::UpdateClip {
                        id: id.clone(),
                        in_ms: None,
                        out_ms: Some(clip.out_ms),
                        volume: None,
                        transition: None,
                        fit: None,
                        speed: None,
                        zoom: None,
                        look: None,
                        asset: None,
                    },
                ],
            })
        }
        Command::CutRange { start_ms, end_ms } => {
            let before = Command::SetTimeline {
                clips: doc.clips.clone(),
                captions: doc.captions.clone(),
                layer_times: doc
                    .layers
                    .iter()
                    .map(|l| LayerTime {
                        id: l.id.clone(),
                        time: l.time,
                    })
                    .collect(),
            };
            let mut next = doc.clone();
            next.cut_range(*start_ms, *end_ms)?;
            next.validate()?;
            *doc = next;
            Ok(before)
        }
        Command::SetTimeline {
            clips,
            captions,
            layer_times,
        } => {
            let before = Command::SetTimeline {
                clips: doc.clips.clone(),
                captions: doc.captions.clone(),
                layer_times: doc
                    .layers
                    .iter()
                    .map(|l| LayerTime {
                        id: l.id.clone(),
                        time: l.time,
                    })
                    .collect(),
            };
            let mut next = doc.clone();
            next.clips = clips.clone();
            next.captions = captions.clone();
            for lt in layer_times {
                if let Some(l) = next.layers.iter_mut().find(|l| l.id == lt.id) {
                    l.time = lt.time;
                }
            }
            next.validate()?;
            *doc = next;
            Ok(before)
        }
        Command::AddAudio { item, index } => {
            item.validate()?;
            if doc.id_in_use(&item.id) {
                return Err(CoreError::Invalid(format!(
                    "id {:?} is used twice",
                    item.id
                )));
            }
            let at = index.unwrap_or(doc.audio.len());
            if at > doc.audio.len() {
                return Err(CoreError::IndexOutOfRange(at));
            }
            doc.audio.insert(at, item.clone());
            Ok(Command::RemoveAudio {
                id: item.id.clone(),
            })
        }
        Command::RemoveAudio { id } => {
            let at = doc
                .audio
                .iter()
                .position(|a| &a.id == id)
                .ok_or_else(|| CoreError::Invalid(format!("no sound {id:?}")))?;
            let item = doc.audio.remove(at);
            Ok(Command::AddAudio {
                item,
                index: Some(at),
            })
        }
        Command::UpdateAudio {
            id,
            start_ms,
            in_ms,
            out_ms,
            volume,
            fade_in_ms,
            fade_out_ms,
        } => {
            let at = doc
                .audio
                .iter()
                .position(|a| &a.id == id)
                .ok_or_else(|| CoreError::Invalid(format!("no sound {id:?}")))?;
            let before = doc.audio[at].clone();
            let mut after = before.clone();
            if let Some(v) = start_ms {
                after.start_ms = *v;
            }
            if let Some(v) = in_ms {
                after.in_ms = *v;
            }
            if let Some(v) = out_ms {
                after.out_ms = *v;
            }
            if let Some(v) = volume {
                after.volume = *v;
            }
            if let Some(v) = fade_in_ms {
                after.fade_in_ms = *v;
            }
            if let Some(v) = fade_out_ms {
                after.fade_out_ms = *v;
            }
            after.validate()?;
            doc.audio[at] = after;
            Ok(Command::UpdateAudio {
                id: id.clone(),
                start_ms: start_ms.map(|_| before.start_ms),
                in_ms: in_ms.map(|_| before.in_ms),
                out_ms: out_ms.map(|_| before.out_ms),
                volume: volume.map(|_| before.volume),
                fade_in_ms: fade_in_ms.map(|_| before.fade_in_ms),
                fade_out_ms: fade_out_ms.map(|_| before.fade_out_ms),
            })
        }
        Command::SetCaptions { captions } => {
            let mut next = doc.clone();
            next.captions = captions.clone();
            next.captions.sort_by_key(|c| c.start_ms);
            next.validate()?;
            let before = std::mem::replace(&mut doc.captions, next.captions);
            Ok(Command::SetCaptions { captions: before })
        }
        Command::UpdateCaption {
            id,
            start_ms,
            end_ms,
            text,
        } => {
            let at = doc
                .captions
                .iter()
                .position(|c| &c.id == id)
                .ok_or_else(|| CoreError::Invalid(format!("no caption {id:?}")))?;
            let before = doc.captions[at].clone();
            let mut after = before.clone();
            if let Some(v) = start_ms {
                after.start_ms = *v;
            }
            if let Some(v) = end_ms {
                after.end_ms = *v;
            }
            if let Some(v) = text {
                after.text = v.clone();
            }
            after.validate()?;
            doc.captions[at] = after;
            Ok(Command::UpdateCaption {
                id: id.clone(),
                start_ms: start_ms.map(|_| before.start_ms),
                end_ms: end_ms.map(|_| before.end_ms),
                text: text.as_ref().map(|_| before.text.clone()),
            })
        }
        Command::SetCaptionStyle { style } => {
            if let Some(s) = style {
                s.validate()?;
            }
            let before = std::mem::replace(&mut doc.caption_style, style.clone());
            Ok(Command::SetCaptionStyle { style: before })
        }
        Command::SetTrackHidden { track, hidden } => {
            let before = doc.is_hidden(*track);
            doc.hidden.retain(|t| t != track);
            if *hidden {
                doc.hidden.push(*track);
            }
            Ok(Command::SetTrackHidden {
                track: *track,
                hidden: before,
            })
        }
        Command::SetDuration { duration_ms } => {
            let before = doc.duration_ms;
            doc.duration_ms = *duration_ms;
            Ok(Command::SetDuration {
                duration_ms: before,
            })
        }
        Command::Batch { label, commands } => {
            let mut inverses = Vec::with_capacity(commands.len());
            for c in commands {
                match apply(doc, c) {
                    Ok(inv) => inverses.push(inv),
                    Err(e) => {
                        for inv in inverses.iter().rev() {
                            apply(doc, inv).expect("inverse of an applied command applies");
                        }
                        return Err(e);
                    }
                }
            }
            inverses.reverse();
            Ok(Command::Batch {
                label: label.clone(),
                commands: inverses,
            })
        }
    }
}

fn find_clip(doc: &Document, id: &str) -> Result<usize, CoreError> {
    doc.clip_index(id)
        .ok_or_else(|| CoreError::Invalid(format!("no clip with id {id:?}")))
}

fn find(doc: &Document, id: &str) -> Result<usize, CoreError> {
    doc.layer_index(id)
        .ok_or_else(|| CoreError::LayerNotFound(id.to_string()))
}

/// Applies the patch and returns a patch that restores the old values.
fn patch_layer(layer: &mut Layer, p: &LayerPatch) -> Result<LayerPatch, CoreError> {
    let mut inv = LayerPatch::default();
    // Content first, so the text/color shortcuts below act on the new content.
    if let Some(c) = &p.content {
        inv.content = Some(std::mem::replace(&mut layer.content, c.clone()));
    }
    if let Some(text) = &p.text {
        match &mut layer.content {
            Content::Text(t) => {
                let old = std::mem::replace(&mut t.text, text.clone());
                if inv.content.is_none() {
                    inv.text = Some(old);
                }
            }
            _ => {
                return Err(CoreError::Invalid(format!(
                    "layer {:?} is not a text layer",
                    layer.id
                )))
            }
        }
    }
    if let Some(color) = p.color {
        // A vector has many colours: recolour every filled path, undo restores the content.
        if let Content::Vector(v) = &mut layer.content {
            let before = Content::Vector(v.clone());
            for path in &mut v.paths {
                if path.fill.is_some() {
                    path.fill = Some(color);
                }
            }
            if inv.content.is_none() {
                inv.content = Some(before);
            }
        }
        let old = match &mut layer.content {
            Content::Text(t) => std::mem::replace(&mut t.color, color),
            Content::Shape(s) => std::mem::replace(&mut s.fill, color),
            Content::Vector(_) => color,
            Content::Image(_) => {
                return Err(CoreError::Invalid(format!(
                    "layer {:?} has no colour",
                    layer.id
                )))
            }
        };
        if inv.content.is_none() {
            inv.color = Some(old);
        }
    }
    if let Some(v) = &p.name {
        inv.name = Some(std::mem::replace(&mut layer.name, v.clone()));
    }
    if let Some(v) = p.frame {
        inv.frame = Some(std::mem::replace(&mut layer.frame, v));
    }
    if let Some(v) = p.rotation {
        inv.rotation = Some(std::mem::replace(&mut layer.rotation, v));
    }
    if let Some(v) = p.opacity {
        inv.opacity = Some(std::mem::replace(&mut layer.opacity, v));
    }
    if let Some(v) = p.visible {
        inv.visible = Some(std::mem::replace(&mut layer.visible, v));
    }
    if let Some(v) = p.locked {
        inv.locked = Some(std::mem::replace(&mut layer.locked, v));
    }
    if let Some(v) = p.flip_x {
        inv.flip_x = Some(std::mem::replace(&mut layer.flip_x, v));
    }
    if let Some(v) = p.flip_y {
        inv.flip_y = Some(std::mem::replace(&mut layer.flip_y, v));
    }
    if let Some(v) = p.shadow {
        inv.shadow = Some(std::mem::replace(&mut layer.shadow, v));
    }
    if let Some(v) = &p.group {
        inv.group = Some(std::mem::replace(&mut layer.group, v.clone()));
    }
    if let Some(v) = p.time {
        inv.time = Some(std::mem::replace(&mut layer.time, v));
    }
    if let Some(v) = p.anim_in {
        inv.anim_in = Some(std::mem::replace(&mut layer.anim_in, v));
    }
    if let Some(v) = p.anim_out {
        inv.anim_out = Some(std::mem::replace(&mut layer.anim_out, v));
    }
    Ok(inv)
}
