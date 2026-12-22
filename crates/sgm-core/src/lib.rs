//! SGM Studio core: the document model, the command system and undo history.
//!
//! This crate has no rendering and no platform code, so it builds for desktop and for
//! WebAssembly alike.

pub mod color;
pub mod command;
pub mod editor;
pub mod model;
pub mod path;
pub mod resize;
pub mod srt;
pub mod timeline;

pub use color::Color;
pub use command::{apply, Command, LayerPatch};
pub use editor::Editor;
pub use model::*;
pub use timeline::{
    Anim, AnimKind, AudioItem, Caption, CaptionStyle, Clip, ClipAt, ClipFit, ClipFloat, ClipLook,
    ClipZoom, FollowPoint, LayerTime, Motion, TimeRange, Transition, TransitionAt, TransitionKind,
    MAX_ANIM_MS, MAX_SPEED, MAX_TRANSITION_MS, MIN_CLIP_MS, MIN_SPEED,
};

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("no layer with id {0:?}")]
    LayerNotFound(String),
    #[error("a layer with id {0:?} already exists")]
    DuplicateLayerId(String),
    #[error("index {0} is out of range")]
    IndexOutOfRange(usize),
    #[error("{0}")]
    Invalid(String),
    #[error("invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
}

/// Parses one command, or a JSON array of commands (applied as one batch).
pub fn parse_commands(json: &str) -> Result<Command, CoreError> {
    let value: serde_json::Value = serde_json::from_str(json)?;
    if value.is_array() {
        let commands: Vec<Command> = serde_json::from_value(value)?;
        Ok(Command::Batch {
            label: None,
            commands,
        })
    } else {
        Ok(serde_json::from_value(value)?)
    }
}
