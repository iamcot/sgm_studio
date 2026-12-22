//! SGM Studio desktop shell.
//!
//! The UI is the web app (apps/web), which already runs the Rust core as WebAssembly.
//! A webview can't save a download to disk the way a browser does, so saving goes through
//! the native Save dialog here. Later: video encoding with ffmpeg and on-device AI models.

use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

/// Shows the native Save dialog and writes the request body to the chosen file.
///
/// The body is the raw file bytes. Headers: `x-file-name` (suggested name) and
/// `x-file-kind` (`png`, `jpg`, `pdf`, `zip`, `sgm`, `mp4` or `srt`, picks the filter). Returns the path, or `None` when the
/// user cancels. Async so the blocking dialog runs off the main thread.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
    };
    let name = header("x-file-name")
        .map(|n| percent_decode(&n))
        .unwrap_or_else(|| "sgm-studio".into());
    let (filter, ext) = match header("x-file-kind").as_deref() {
        Some("sgm") => ("Dự án SGM Studio", "sgm"),
        Some("jpg") => ("Ảnh JPG", "jpg"),
        Some("pdf") => ("Tài liệu PDF", "pdf"),
        Some("zip") => ("Tệp nén ZIP", "zip"),
        Some("mp4") => ("Video MP4", "mp4"),
        Some("srt") => ("Phụ đề SRT", "srt"),
        _ => ("Ảnh PNG", "png"),
    };
    let Some(path) = app
        .dialog()
        .file()
        .add_filter(filter, &[ext])
        .set_file_name(&name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut path = path.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension(ext);
    }
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

/// Header values must be ASCII, so the UI percent-encodes the file name.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_file])
        .run(tauri::generate_context!())
        .expect("error while running SGM Studio");
}
