//! Every change to a document is a [`Command`]. The UI, the AI assistant and the MCP server all
//! send the same commands, so anything the AI does can be inspected, edited and undone.

use crate::color::Color;
use crate::model::{Content, Document, Frame, Layer, Shadow};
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
            if doc.layer(&layer.id).is_some() {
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
    Ok(inv)
}
