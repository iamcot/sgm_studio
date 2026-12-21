use crate::command::{apply, Command};
use crate::model::Document;
use crate::CoreError;

/// How many steps undo remembers.
pub const HISTORY_LIMIT: usize = 200;

struct Step {
    label: String,
    /// Applying this reverses the step.
    inverse: Command,
    /// Steps with the same key in a row merge into one (for example dragging a slider).
    merge_key: Option<String>,
}

/// A document plus its undo and redo history.
pub struct Editor {
    doc: Document,
    undo: Vec<Step>,
    redo: Vec<Step>,
}

impl Editor {
    pub fn new(doc: Document) -> Self {
        Self {
            doc,
            undo: Vec::new(),
            redo: Vec::new(),
        }
    }

    pub fn document(&self) -> &Document {
        &self.doc
    }

    pub fn apply(&mut self, cmd: &Command) -> Result<(), CoreError> {
        self.apply_merging(cmd, None)
    }

    /// Like [`Editor::apply`], but if the previous step has the same `merge_key`, both become
    /// one undo step. Used while a slider is dragged: many small edits, one undo.
    /// The commands must change the same fields, so the first step's inverse still undoes all.
    pub fn apply_merging(
        &mut self,
        cmd: &Command,
        merge_key: Option<&str>,
    ) -> Result<(), CoreError> {
        let inverse = apply(&mut self.doc, cmd)?;
        if let (Some(key), Some(last)) = (merge_key, self.undo.last()) {
            if last.merge_key.as_deref() == Some(key) && self.redo.is_empty() {
                return Ok(());
            }
        }
        self.undo.push(Step {
            label: cmd.label(),
            inverse,
            merge_key: merge_key.map(str::to_string),
        });
        if self.undo.len() > HISTORY_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
        Ok(())
    }

    /// Returns false when there is nothing to undo.
    pub fn undo(&mut self) -> bool {
        Self::step(&mut self.doc, &mut self.undo, &mut self.redo)
    }

    /// Returns false when there is nothing to redo.
    pub fn redo(&mut self) -> bool {
        Self::step(&mut self.doc, &mut self.redo, &mut self.undo)
    }

    fn step(doc: &mut Document, from: &mut Vec<Step>, to: &mut Vec<Step>) -> bool {
        let Some(step) = from.pop() else {
            return false;
        };
        let back = apply(doc, &step.inverse).expect("history commands always apply");
        to.push(Step {
            label: step.label,
            inverse: back,
            merge_key: None,
        });
        true
    }

    pub fn undo_label(&self) -> Option<&str> {
        self.undo.last().map(|s| s.label.as_str())
    }

    pub fn redo_label(&self) -> Option<&str> {
        self.redo.last().map(|s| s.label.as_str())
    }

    /// Ends a run of merged edits, so the next edit with the same key starts a new step.
    pub fn end_merge(&mut self) {
        if let Some(last) = self.undo.last_mut() {
            last.merge_key = None;
        }
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }
}
