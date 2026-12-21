//! WebAssembly bindings: the web app (and the desktop app's web view) drive the same Rust
//! editor and renderer through this small API. Documents and commands cross the boundary as
//! JSON, the same JSON the AI assistant writes.

use sgm_core::{parse_commands, Document, Editor};
use sgm_render::Renderer;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Studio {
    editor: Editor,
    renderer: Renderer,
}

fn js_err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl Studio {
    /// Opens a document from its JSON.
    #[wasm_bindgen(constructor)]
    pub fn new(doc_json: &str) -> Result<Studio, JsError> {
        let doc = Document::from_json(doc_json).map_err(js_err)?;
        Ok(Studio {
            editor: Editor::new(doc),
            renderer: Renderer::new(),
        })
    }

    /// Applies one command, or a JSON array of commands as one undo step.
    pub fn apply(&mut self, commands_json: &str) -> Result<(), JsError> {
        let cmd = parse_commands(commands_json).map_err(js_err)?;
        self.editor.apply(&cmd).map_err(js_err)
    }

    pub fn undo(&mut self) -> bool {
        self.editor.undo()
    }

    pub fn redo(&mut self) -> bool {
        self.editor.redo()
    }

    #[wasm_bindgen(js_name = undoLabel)]
    pub fn undo_label(&self) -> Option<String> {
        self.editor.undo_label().map(str::to_string)
    }

    #[wasm_bindgen(js_name = redoLabel)]
    pub fn redo_label(&self) -> Option<String> {
        self.editor.redo_label().map(str::to_string)
    }

    #[wasm_bindgen(js_name = documentJson)]
    pub fn document_json(&self) -> String {
        self.editor.document().to_json_pretty()
    }

    pub fn width(&self) -> u32 {
        self.editor.document().width
    }

    pub fn height(&self) -> u32 {
        self.editor.document().height
    }

    /// Id of the topmost layer under a canvas point, if any.
    #[wasm_bindgen(js_name = hitTest)]
    pub fn hit_test(&self, x: f32, y: f32) -> Option<String> {
        self.editor.document().hit_test(x, y).map(|l| l.id.clone())
    }

    /// An unused layer id such as `text-2`.
    #[wasm_bindgen(js_name = nextId)]
    pub fn next_id(&self, prefix: &str) -> String {
        self.editor.document().next_id(prefix)
    }

    /// Registers a PNG for image layers whose `asset` is `id`.
    #[wasm_bindgen(js_name = addPngAsset)]
    pub fn add_png_asset(&mut self, id: &str, png: &[u8]) -> Result<(), JsError> {
        self.renderer.add_png_asset(id, png).map_err(js_err)
    }

    /// Straight RGBA pixels for `ImageData`, at `scale` times the canvas size.
    #[wasm_bindgen(js_name = renderRgba)]
    pub fn render_rgba(&mut self, scale: f32) -> Result<Vec<u8>, JsError> {
        self.renderer
            .render_rgba(self.editor.document(), scale)
            .map_err(js_err)
    }

    #[wasm_bindgen(js_name = renderPng)]
    pub fn render_png(&mut self, scale: f32) -> Result<Vec<u8>, JsError> {
        self.renderer
            .render_png(self.editor.document(), scale)
            .map_err(js_err)
    }
}
