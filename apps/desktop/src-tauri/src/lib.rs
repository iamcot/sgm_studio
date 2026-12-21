//! SGM Studio desktop shell.
//!
//! The UI is the web app (apps/web), which already runs the Rust core as WebAssembly.
//! Native commands here are for what a browser can't do well: full-size export straight to
//! disk, and later video encoding with ffmpeg and on-device AI models.

use sgm_core::Document;
use sgm_render::Renderer;

/// Renders a document natively and writes the PNG to `path`. Returns the byte size.
#[tauri::command]
fn export_png(doc_json: String, path: String, scale: Option<f32>) -> Result<usize, String> {
    let doc = Document::from_json(&doc_json).map_err(|e| e.to_string())?;
    let png = Renderer::new()
        .render_png(&doc, scale.unwrap_or(1.0))
        .map_err(|e| e.to_string())?;
    std::fs::write(&path, &png).map_err(|e| format!("{path}: {e}"))?;
    Ok(png.len())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![export_png])
        .run(tauri::generate_context!())
        .expect("error while running SGM Studio");
}
