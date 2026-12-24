//! WebAssembly bindings: the web app (and the desktop app's web view) drive the same Rust
//! editor and renderer through this small API. Documents and commands cross the boundary as
//! JSON, the same JSON the AI assistant writes.

use sgm_core::{parse_commands, Content, Document, Editor};
use sgm_render::project::Media;
use sgm_render::Renderer;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Studio {
    editor: Editor,
    renderer: Renderer,
    /// Video files handed over for the next `saveProject`.
    staged_media: Vec<Media>,
    /// Video files from the project this studio was opened from, until the app takes them.
    opened_media: Vec<Media>,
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
            staged_media: Vec::new(),
            opened_media: Vec::new(),
        })
    }

    /// Opens a `.sgm` project file (document plus its images).
    #[wasm_bindgen(js_name = fromProject)]
    pub fn from_project(bytes: &[u8]) -> Result<Studio, JsError> {
        let project = sgm_render::project::open(bytes).map_err(js_err)?;
        let mut renderer = Renderer::new();
        project.load_assets_into(&mut renderer).map_err(js_err)?;
        Ok(Studio {
            editor: Editor::new(project.document),
            renderer,
            staged_media: Vec::new(),
            opened_media: project.media,
        })
    }

    /// The document and every image it uses, as `.sgm` bytes.
    #[wasm_bindgen(js_name = saveProject)]
    pub fn save_project(&mut self) -> Result<Vec<u8>, JsError> {
        let media = std::mem::take(&mut self.staged_media);
        sgm_render::project::save_with_media(self.editor.document(), &self.renderer, &media)
            .map_err(js_err)
    }

    /// Hands over a video file to go into the next `saveProject` (used once, then dropped).
    #[wasm_bindgen(js_name = stageMedia)]
    pub fn stage_media(&mut self, id: &str, name: &str, bytes: Vec<u8>) {
        self.staged_media.push(Media {
            id: id.into(),
            name: name.into(),
            bytes,
        });
    }

    /// Ids of the videos that came with the opened project.
    #[wasm_bindgen(js_name = openedMediaIds)]
    pub fn opened_media_ids(&self) -> Vec<String> {
        self.opened_media.iter().map(|m| m.id.clone()).collect()
    }

    #[wasm_bindgen(js_name = openedMediaName)]
    pub fn opened_media_name(&self, id: &str) -> Option<String> {
        self.opened_media
            .iter()
            .find(|m| m.id == id)
            .map(|m| m.name.clone())
    }

    /// The bytes of an opened project's video. Each is handed out once, to free the memory.
    #[wasm_bindgen(js_name = takeOpenedMedia)]
    pub fn take_opened_media(&mut self, id: &str) -> Option<Vec<u8>> {
        let at = self.opened_media.iter().position(|m| m.id == id)?;
        Some(self.opened_media.remove(at).bytes)
    }

    /// Changes whenever the overlay at `t_ms` would look different: the layers showing and
    /// where each animation is. The app redraws the overlay only when this changes.
    #[wasm_bindgen(js_name = overlayKey)]
    pub fn overlay_key(&self, t_ms: f64) -> String {
        let t = t_ms.max(0.0) as u64;
        let doc = self.editor.document();
        let end = doc.timeline_ms();
        let mut key = String::new();
        for l in doc
            .layers
            .iter()
            .filter(|l| l.visible && l.shows_at(Some(t)))
        {
            key.push_str(&l.id);
            let m = l.motion_at(t, end);
            if !m.is_still() {
                let letters = match &l.content {
                    Content::Text(x) => ((x.text.chars().count() as f32) * m.reveal) as usize,
                    _ => 0,
                };
                key.push_str(&format!(
                    "@{:.3},{:.1},{:.1},{:.4},{letters}",
                    m.alpha, m.dx, m.dy, m.scale
                ));
            }
            key.push('|');
        }
        if let Some(c) = doc.caption_at(t) {
            key.push_str("cap:");
            key.push_str(&c.id);
            if let Some(at) = c.position {
                key.push_str(&format!("@{at:.3}"));
            }
        }
        key
    }

    /// Captions read from `.srt` text, as JSON for a `set_captions` command.
    #[wasm_bindgen(js_name = captionsFromSrt)]
    pub fn captions_from_srt(text: &str) -> String {
        serde_json::to_string(&sgm_core::srt::parse(text)).expect("captions serialise")
    }

    /// The document's subtitles as `.srt` text.
    #[wasm_bindgen(js_name = captionsSrt)]
    pub fn captions_srt(&self) -> String {
        sgm_core::srt::write(&self.editor.document().captions)
    }

    /// The transition playing at `t_ms` as JSON `{index, kind, start_ms, end_ms}`, or nothing.
    #[wasm_bindgen(js_name = transitionAt)]
    pub fn transition_at(&self, t_ms: f64) -> Option<String> {
        let tr = self.editor.document().transition_at(t_ms.max(0.0) as u64)?;
        Some(
            serde_json::json!({
                "index": tr.index,
                "kind": tr.kind,
                "start_ms": tr.start_ms,
                "end_ms": tr.end_ms,
            })
            .to_string(),
        )
    }

    /// Ids of every stored image.
    #[wasm_bindgen(js_name = assetIds)]
    pub fn asset_ids(&self) -> Vec<String> {
        self.renderer.asset_ids()
    }

    /// Applies one command, or a JSON array of commands as one undo step.
    pub fn apply(&mut self, commands_json: &str) -> Result<(), JsError> {
        let cmd = parse_commands(commands_json).map_err(js_err)?;
        self.editor.apply(&cmd).map_err(js_err)
    }

    /// Like `apply`, but edits with the same `key` in a row become one undo step
    /// (for sliders). Call `endMerge` when the drag ends.
    #[wasm_bindgen(js_name = applyMerging)]
    pub fn apply_merging(&mut self, commands_json: &str, key: &str) -> Result<(), JsError> {
        let cmd = parse_commands(commands_json).map_err(js_err)?;
        self.editor.apply_merging(&cmd, Some(key)).map_err(js_err)
    }

    #[wasm_bindgen(js_name = endMerge)]
    pub fn end_merge(&mut self) {
        self.editor.end_merge()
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
    /// `hide` leaves one layer out, for example while the crop view draws it.
    #[wasm_bindgen(js_name = renderRgba)]
    pub fn render_rgba(&mut self, scale: f32, hide: Option<String>) -> Result<Vec<u8>, JsError> {
        let doc = self.editor.document();
        let result = match hide {
            Some(id) => {
                let mut doc = doc.clone();
                if let Some(l) = doc.layers.iter_mut().find(|l| l.id == id) {
                    l.visible = false;
                }
                self.renderer.render_rgba(&doc, scale)
            }
            None => self.renderer.render_rgba(doc, scale),
        };
        result.map_err(js_err)
    }

    /// The layers showing at moment `t_ms` of the video, on a clear background, as straight
    /// RGBA. The app draws the video frame first and these on top.
    #[wasm_bindgen(js_name = renderOverlayRgba)]
    pub fn render_overlay_rgba(
        &mut self,
        scale: f32,
        t_ms: f64,
        hide: Option<String>,
    ) -> Result<Vec<u8>, JsError> {
        let t = Some(t_ms.max(0.0) as u64);
        let doc = self.editor.document();
        let result = match hide {
            Some(id) => {
                let mut doc = doc.clone();
                if let Some(l) = doc.layers.iter_mut().find(|l| l.id == id) {
                    l.visible = false;
                }
                self.renderer.render_frame_rgba(&doc, scale, t, true)
            }
            None => self.renderer.render_frame_rgba(doc, scale, t, true),
        };
        result.map_err(js_err)
    }

    /// Ids of the layers showing at `t_ms`, bottom to top. The app redraws the overlay only
    /// when this list (or the document) changes.
    #[wasm_bindgen(js_name = layersAt)]
    pub fn layers_at(&self, t_ms: f64) -> Vec<String> {
        let t = Some(t_ms.max(0.0) as u64);
        self.editor
            .document()
            .layers
            .iter()
            .filter(|l| l.visible && l.shows_at(t))
            .map(|l| l.id.clone())
            .collect()
    }

    /// Like `hitTest`, skipping layers that do not show at `t_ms`.
    #[wasm_bindgen(js_name = hitTestAt)]
    pub fn hit_test_at(&self, x: f32, y: f32, t_ms: f64) -> Option<String> {
        self.editor
            .document()
            .hit_test_at(x, y, Some(t_ms.max(0.0) as u64))
            .map(|l| l.id.clone())
    }

    /// Length of the video in milliseconds.
    #[wasm_bindgen(js_name = timelineMs)]
    pub fn timeline_ms(&self) -> f64 {
        self.editor.document().timeline_ms() as f64
    }

    /// `[clip index, clip start on the timeline, moment in the source]` at `t_ms`, or empty.
    #[wasm_bindgen(js_name = clipAt)]
    pub fn clip_at(&self, t_ms: f64) -> Vec<f64> {
        match self.editor.document().clip_at(t_ms.max(0.0) as u64) {
            Some(c) => vec![c.index as f64, c.start_ms as f64, c.source_ms as f64],
            None => Vec::new(),
        }
    }

    /// An unused id for a new clip, such as `clip-2`.
    #[wasm_bindgen(js_name = nextClipId)]
    pub fn next_clip_id(&self, prefix: &str) -> String {
        self.editor.document().next_clip_id(prefix)
    }

    #[wasm_bindgen(js_name = renderPng)]
    pub fn render_png(&mut self, scale: f32) -> Result<Vec<u8>, JsError> {
        self.renderer
            .render_png(self.editor.document(), scale)
            .map_err(js_err)
    }

    /// `[width, height]` of a stored image, or an empty array if there is none.
    #[wasm_bindgen(js_name = assetSize)]
    pub fn asset_size(&self, id: &str) -> Vec<u32> {
        self.renderer
            .asset_size(id)
            .map(|(w, h)| vec![w, h])
            .unwrap_or_default()
    }

    /// PNG bytes of a stored image (for showing it in the UI or saving it).
    #[wasm_bindgen(js_name = assetPng)]
    pub fn asset_png(&self, id: &str) -> Option<Vec<u8>> {
        self.renderer.asset_png(id)
    }

    /// Straight RGBA pixels of a stored image (empty if there is none).
    #[wasm_bindgen(js_name = assetRgba)]
    pub fn asset_rgba(&self, id: &str) -> Vec<u8> {
        self.renderer
            .asset_rgba(id)
            .map(|(_, _, rgba)| rgba)
            .unwrap_or_default()
    }

    /// Stores straight RGBA pixels as an image, for image layers whose `asset` is `id`.
    #[wasm_bindgen(js_name = addRgbaAsset)]
    pub fn add_rgba_asset(
        &mut self,
        id: &str,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<(), JsError> {
        self.renderer
            .add_rgba_asset(id, width, height, rgba)
            .map_err(js_err)
    }

    /// Paints one brush stroke on image layer `layer_id`: `mode` is "erase" or "restore",
    /// `points` are x, y pairs in canvas pixels, `radius` in canvas pixels, `hardness` 0..1.
    /// Stores the result as a new image and returns its id; the caller points the layer at it
    /// with `update_layer`, so the stroke is one undo step.
    #[wasm_bindgen(js_name = brushLayer)]
    pub fn brush_layer(
        &mut self,
        layer_id: &str,
        points: &[f32],
        radius: f32,
        hardness: f32,
        mode: &str,
    ) -> Result<String, JsError> {
        let mode = match mode {
            "erase" => sgm_render::brush::BrushMode::Erase,
            "restore" => sgm_render::brush::BrushMode::Restore,
            other => return Err(JsError::new(&format!("unknown brush mode {other:?}"))),
        };
        let layer = self
            .editor
            .document()
            .layer(layer_id)
            .ok_or_else(|| JsError::new(&format!("no layer {layer_id:?}")))?
            .clone();
        let pts: Vec<(f32, f32)> = points
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| (p[0], p[1]))
            .collect();
        self.renderer
            .brush_layer(&layer, &pts, radius, hardness, mode)
            .map_err(|e| JsError::new(&e))
    }

    /// The design as `format` ("png", "jpg" or "pdf") at `scale`.
    #[wasm_bindgen(js_name = exportFile)]
    pub fn export_file(&mut self, format: &str, scale: f32) -> Result<Vec<u8>, JsError> {
        let f = sgm_render::export::Format::parse(format)
            .ok_or_else(|| JsError::new(&format!("unknown format {format:?}")))?;
        self.renderer
            .export(self.editor.document(), f, scale)
            .map_err(js_err)
    }

    /// The design scaled to fit each size in `sizes_json` (`[[1080,1080],[1080,1920]]`),
    /// zipped, one file per size.
    #[wasm_bindgen(js_name = exportSizes)]
    pub fn export_sizes(&mut self, sizes_json: &str, format: &str) -> Result<Vec<u8>, JsError> {
        let sizes: Vec<(u32, u32)> = serde_json::from_str(sizes_json).map_err(js_err)?;
        let f = sgm_render::export::Format::parse(format)
            .ok_or_else(|| JsError::new(&format!("unknown format {format:?}")))?;
        self.renderer
            .export_sizes(self.editor.document(), &sizes, f)
            .map_err(js_err)
    }

    /// JSON of the one command that moves the design to a `width` x `height` canvas,
    /// scaling everything to fit. Apply it with `apply` so it can be undone.
    #[wasm_bindgen(js_name = fitCommand)]
    pub fn fit_command(&self, width: u32, height: u32) -> Result<String, JsError> {
        if width == 0 || height == 0 || width > 16384 || height > 16384 {
            return Err(JsError::new("canvas size must be between 1 and 16384 px"));
        }
        let cmd = sgm_core::resize::fit_to_canvas(self.editor.document(), width, height);
        serde_json::to_string(&cmd).map_err(js_err)
    }

    /// Whether the photo a cut-out came from is loaded, so the restore brush can work.
    #[wasm_bindgen(js_name = canRestore)]
    pub fn can_restore(&self, asset: &str) -> bool {
        sgm_render::brush::original_of(asset).is_some_and(|o| self.renderer.has_asset(o))
    }

    /// An asset id starting with `base` that is not used yet.
    #[wasm_bindgen(js_name = freeAssetId)]
    pub fn free_asset_id(&self, base: &str) -> String {
        (1..)
            .map(|n| {
                if n == 1 {
                    base.to_string()
                } else {
                    format!("{base}-{n}")
                }
            })
            .find(|id| !self.renderer.has_asset(id))
            .expect("free asset id")
    }
}
