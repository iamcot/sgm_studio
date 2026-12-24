//! The library: one folder the user picks, shared by Hình and Video. The app lists the
//! pictures, videos, music and voices in it, reads them when the user uses one, and saves its
//! own results there (exports, Gemini pictures and clips, voices). It only ever touches files inside
//! that folder, and the folder is remembered here, not taken from the web UI.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// The folders made inside a new library, one per kind of file.
pub const SUBFOLDERS: [&str; 4] = ["Ảnh", "Video", "Nhạc", "Giọng đọc"];

#[derive(Default)]
pub struct Library(pub Mutex<Option<PathBuf>>);

#[derive(Serialize)]
pub struct Entry {
    /// Path inside the library, with `/` between folders.
    path: String,
    name: String,
    kind: &'static str,
    size: u64,
    /// Last change, in ms since 1970.
    modified: u64,
}

fn config_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("library.json"))
}

/// Reads the remembered folder at start-up.
pub fn load(app: &tauri::AppHandle) -> Option<PathBuf> {
    let text = std::fs::read_to_string(config_file(app)?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let p = PathBuf::from(v.get("root")?.as_str()?);
    p.is_dir().then_some(p)
}

fn save(app: &tauri::AppHandle, root: &Path) -> Result<(), String> {
    let file = config_file(app).ok_or("no config folder")?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::json!({ "root": root.display().to_string() });
    std::fs::write(file, json.to_string()).map_err(|e| e.to_string())
}

pub fn root(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.state::<Library>().0.lock().ok()?.clone()
}

/// What kind of file this is, by its extension; None for files the app doesn't use.
pub fn kind_of(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => Some("image"),
        "mp4" | "mov" | "m4v" | "webm" | "mkv" => Some("video"),
        "mp3" | "m4a" | "wav" | "ogg" | "aac" | "flac" | "opus" => Some("audio"),
        _ => None,
    }
}

/// Files of the kinds the app uses, at most three folders deep, hidden ones left out.
pub fn list_dir(root: &Path) -> Vec<Entry> {
    fn walk(root: &Path, dir: &Path, depth: u32, out: &mut Vec<Entry>) {
        let Ok(items) = std::fs::read_dir(dir) else {
            return;
        };
        for item in items.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = item.path();
            let Ok(meta) = item.metadata() else { continue };
            if meta.is_dir() {
                if depth < 3 {
                    walk(root, &path, depth + 1, out);
                }
                continue;
            }
            let Some(kind) = kind_of(&name) else { continue };
            let rel = path
                .strip_prefix(root)
                .map(|p| {
                    p.components()
                        .map(|c| c.as_os_str().to_string_lossy().into_owned())
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_else(|_| name.clone());
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(Entry {
                path: rel,
                name,
                kind,
                size: meta.len(),
                modified,
            });
            if out.len() >= 5000 {
                return;
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, 0, &mut out);
    out.sort_by_key(|e| std::cmp::Reverse(e.modified));
    out
}

/// A path inside the library, refused if it would lead outside.
pub fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err("đường dẫn không nằm trong thư viện".into());
    }
    Ok(root.join(rel))
}

/// The library folder, if one is set.
#[tauri::command]
pub fn library_root(app: tauri::AppHandle) -> Option<String> {
    root(&app).map(|p| p.display().to_string())
}

/// Lets the user pick the library folder (and makes the subfolders). None when cancelled.
#[tauri::command]
pub async fn library_pick(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    for sub in SUBFOLDERS {
        std::fs::create_dir_all(path.join(sub)).map_err(|e| e.to_string())?;
    }
    save(&app, &path)?;
    *app.state::<Library>().0.lock().map_err(|e| e.to_string())? = Some(path.clone());
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
pub async fn library_list(app: tauri::AppHandle) -> Result<Vec<Entry>, String> {
    let root = root(&app).ok_or("chưa chọn thư viện")?;
    tauri::async_runtime::spawn_blocking(move || list_dir(&root))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_read(
    app: tauri::AppHandle,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let root = root(&app).ok_or("chưa chọn thư viện")?;
    let file = inside(&root, &path)?;
    let bytes = std::fs::read(&file).map_err(|e| format!("{path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Saves the request body into a subfolder of the library under a free name. Headers:
/// `x-dir` and `x-name`, percent-encoded. Returns the path inside the library.
#[tauri::command]
pub async fn library_write(app: tauri::AppHandle, request: Request<'_>) -> Result<String, String> {
    let root = root(&app).ok_or("chưa chọn thư viện")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(crate::percent_decode)
    };
    let dir = header("x-dir").unwrap_or_default();
    let name = header("x-name").unwrap_or_else(|| "tep".into());
    let folder = if dir.is_empty() {
        root.clone()
    } else {
        inside(&root, &dir)?
    };
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = crate::helpers::free_name(&folder, &name);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    let rel = path
        .strip_prefix(&root)
        .map_err(|e| e.to_string())?
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    Ok(rel)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_the_folder() {
        let root = Path::new("/lib");
        assert!(inside(root, "Ảnh/a.png").is_ok());
        assert!(inside(root, "../a.png").is_err());
        assert!(inside(root, "/etc/passwd").is_err());
        assert!(inside(root, "Ảnh/../../a.png").is_err());
    }

    #[test]
    fn lists_media_newest_first() {
        let root = std::env::temp_dir().join(format!("sgm-lib-{}", std::process::id()));
        std::fs::create_dir_all(root.join("Ảnh")).unwrap();
        std::fs::create_dir_all(root.join(".hidden")).unwrap();
        std::fs::write(root.join("Ảnh/a.png"), b"x").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(root.join("b.mp3"), b"x").unwrap();
        std::fs::write(root.join("notes.txt"), b"x").unwrap();
        std::fs::write(root.join(".hidden/c.png"), b"x").unwrap();
        let list = list_dir(&root);
        let names: Vec<_> = list.iter().map(|e| (e.path.as_str(), e.kind)).collect();
        assert_eq!(names, vec![("b.mp3", "audio"), ("Ảnh/a.png", "image")]);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
