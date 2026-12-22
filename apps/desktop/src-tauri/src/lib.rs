//! SGM Studio desktop shell.
//!
//! The UI is the web app (apps/web), which already runs the Rust core as WebAssembly.
//! A webview can't save a download to disk the way a browser does, so saving goes through
//! the native Save dialog here. Later: video encoding with ffmpeg and on-device AI models.

mod eleven;
mod helpers;
mod library;

use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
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

/// Hosts a voice request may go to: the voice services, and (read only) the storage where
/// FPT.AI leaves the finished sound.
fn voice_host_allowed(url: &reqwest::Url, method: &str) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(
        host,
        "api.elevenlabs.io" | "api.fpt.ai" | "texttospeech.googleapis.com"
    ) || (method == "GET" && host.ends_with(".amazonaws.com"))
}

/// Sends one request to a voice service for the web UI, which a webview may not do itself
/// (the services don't all allow it). Returns the status as two bytes, then the body.
#[tauri::command]
async fn voice_request(
    url: String,
    method: String,
    headers: std::collections::HashMap<String, String>,
    body: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let url = reqwest::Url::parse(&url).map_err(|e| e.to_string())?;
    if !voice_host_allowed(&url, &method) {
        return Err(format!(
            "{} is not a voice service",
            url.host_str().unwrap_or("?")
        ));
    }
    let method = match method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        m => return Err(format!("method {m} not allowed")),
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.request(method, url);
    for (k, v) in &headers {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let res = req
        .send()
        .await
        .map_err(|e| format!("Không gọi được dịch vụ giọng đọc: {e}"))?;
    let status = res.status().as_u16();
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(bytes.len() + 2);
    out.extend_from_slice(&status.to_be_bytes());
    out.extend_from_slice(&bytes);
    Ok(tauri::ipc::Response::new(out))
}

/// Header values must be ASCII, so the UI percent-encodes the file name.
pub(crate) fn percent_decode(s: &str) -> String {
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
        .manage(helpers::Downloads::default())
        .manage(library::Library::default())
        .setup(|app| {
            let found = library::load(app.handle());
            if let Ok(mut root) = app.state::<library::Library>().0.lock() {
                *root = found;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_file,
            voice_request,
            helpers::claude_ask,
            helpers::claude_ask_images,
            eleven::eleven_claude_voices,
            eleven::eleven_claude_speak,
            helpers::open_chatgpt,
            helpers::chatgpt_tab,
            helpers::read_chatgpt_file,
            library::library_root,
            library::library_pick,
            library::library_list,
            library::library_read,
            library::library_write
        ])
        .run(tauri::generate_context!())
        .expect("error while running SGM Studio");
}
