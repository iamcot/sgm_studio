//! The user's own AI tools, reached from the desktop app:
//!
//! - **Claude Code** (`claude` command line, signed in on this computer) writes scripts and image
//!   prompts. It runs with no tools, in an empty folder, so it can only answer with text.
//! - **ChatGPT** opens in a window of its own, where the user signs in, pastes the prompt and
//!   presses send themselves. The app never types into that page or reads it (OpenAI's terms
//!   forbid taking its output by program); it only notices images the user downloads there and
//!   hands them to the editor.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager};

const CLAUDE_TIMEOUT: Duration = Duration::from_secs(240);

/// The text answer inside Claude Code's `--output-format json` reply, or its error.
pub fn parse_claude_reply(stdout: &str) -> Result<String, String> {
    // A login shell can print its own lines first; the reply is the last JSON line.
    let line = stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with('{'))
        .ok_or_else(|| "Claude Code không trả lời".to_string())?;
    let v: serde_json::Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
    let text = v
        .get("result")
        .and_then(|r| r.as_str())
        .unwrap_or_default()
        .to_string();
    if v.get("is_error").and_then(|e| e.as_bool()).unwrap_or(false) {
        return Err(if text.is_empty() {
            "Claude Code báo lỗi".into()
        } else {
            text
        });
    }
    if text.trim().is_empty() {
        return Err("Claude Code trả lời trống".into());
    }
    Ok(text)
}

/// Runs a command with `input` on stdin, killing it after the timeout.
pub(crate) fn run_with_input(
    mut cmd: Command,
    input: &str,
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window flashing up.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    child
        .stdin
        .take()
        .ok_or("no stdin")?
        .write_all(input.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().ok_or("no stdout")?;
    let mut err = child.stderr.take().ok_or("no stderr")?;
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = out.read_to_string(&mut s);
        s
    });
    let err_reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let started = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            return Err(format!(
                "Claude Code chưa trả lời sau {} phút",
                timeout.as_secs() / 60
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    Ok((
        status.success(),
        reader.join().unwrap_or_default(),
        err_reader.join().unwrap_or_default(),
    ))
}

/// The `claude` command, with the options that keep it to a text answer. `tools` is the
/// built-in tools it has ("" for none; "Read" to look at the photos in its folder) and
/// `allowed` the tools it may use without asking (built-in or MCP).
fn claude_command(model: &str, dir: &Path, tools: &str, allowed: &str, minimal: bool) -> Command {
    let mut args: Vec<&str> = vec!["-p", "--output-format", "json", "--model", model];
    if !minimal {
        args.extend(["--tools", tools, "--no-session-persistence"]);
    }
    if !allowed.is_empty() {
        args.extend(["--allowedTools", allowed]);
    }
    claude_cli(&args, dir)
}

/// `claude` with `args`, started the way the user's own terminal would start it.
pub(crate) fn claude_cli(args: &[&str], dir: &Path) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        // npm puts claude.cmd on the PATH, which only cmd can run.
        let mut c = Command::new("cmd");
        c.arg("/C").arg("claude").args(args);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        // An app opened from the Dock doesn't get the shell's PATH (nvm, Homebrew…), so ask
        // the user's own shell to find and start claude.
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let quoted: Vec<String> = args
            .iter()
            .map(|a| format!("'{}'", a.replace('\'', "'\\''")))
            .collect();
        let mut c = Command::new(shell);
        c.arg("-ilc")
            .arg(format!("exec claude {}", quoted.join(" ")));
        c
    };
    cmd.current_dir(dir);
    cmd
}

/// Runs claude in `dir`, trying again with the basic options on an older version.
fn ask_in(dir: &Path, model: &str, tools: &str, prompt: &str) -> Result<String, String> {
    ask_with(dir, model, tools, tools, prompt, CLAUDE_TIMEOUT)
}

/// Like `ask_in`, with the tools it may use without asking and how long it may take.
pub(crate) fn ask_with(
    dir: &Path,
    model: &str,
    tools: &str,
    allowed: &str,
    prompt: &str,
    timeout: Duration,
) -> Result<String, String> {
    let (ok, out, err) = run_with_input(
        claude_command(model, dir, tools, allowed, false),
        prompt,
        timeout,
    )?;
    if ok {
        return parse_claude_reply(&out);
    }
    if err.contains("unknown option") || err.contains("Unknown option") {
        let (ok, out, err) = run_with_input(
            claude_command(model, dir, tools, allowed, true),
            prompt,
            timeout,
        )?;
        if ok {
            return parse_claude_reply(&out);
        }
        return Err(explain_claude_error(&out, &err));
    }
    Err(explain_claude_error(&out, &err))
}

/// Runs claude with its whole run streamed (`stream-json`): every tool call and tool result,
/// then the final answer last. Returns that output as it came.
pub(crate) fn ask_stream(
    dir: &Path,
    model: &str,
    allowed: &str,
    prompt: &str,
    timeout: Duration,
) -> Result<String, String> {
    let args = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        model,
        "--tools",
        "",
        "--no-session-persistence",
        "--allowedTools",
        allowed,
    ];
    let (ok, out, err) = run_with_input(claude_cli(&args, dir), prompt, timeout)?;
    if ok {
        // The last line is the final answer; an error there is the run's error.
        parse_claude_reply(&out)?;
        return Ok(out);
    }
    Err(explain_claude_error(&out, &err))
}

/// The text of every tool result in a streamed run, in order.
pub(crate) fn tool_results(stream: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in stream.lines() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
            continue;
        };
        if v.get("type").and_then(|t| t.as_str()) != Some("user") {
            continue;
        }
        let Some(items) = v.pointer("/message/content").and_then(|c| c.as_array()) else {
            continue;
        };
        for item in items {
            if item.get("type").and_then(|t| t.as_str()) != Some("tool_result") {
                continue;
            }
            match item.get("content") {
                Some(serde_json::Value::String(t)) => out.push(t.clone()),
                Some(serde_json::Value::Array(parts)) => out.extend(
                    parts
                        .iter()
                        .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                        .map(str::to_owned),
                ),
                _ => {}
            }
        }
    }
    out
}

pub(crate) fn check_model(model: &str) -> Result<(), String> {
    if model
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "-._".contains(c))
    {
        Ok(())
    } else {
        Err("tên model không hợp lệ".into())
    }
}

/// Asks Claude Code a question and returns its text answer.
#[tauri::command]
pub async fn claude_ask(prompt: String, model: Option<String>) -> Result<String, String> {
    let model = model.unwrap_or_else(|| "sonnet".into());
    check_model(&model)?;
    tauri::async_runtime::spawn_blocking(move || {
        // An empty folder of its own, so it can't see the user's files.
        let dir = std::env::temp_dir().join("sgm-studio-claude");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        ask_in(&dir, &model, "", &prompt)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Asks Claude Code about some photos: they are put as anh-1.jpg, anh-2.jpg… in a fresh folder
/// that is its working folder, and it may only read files. The folder goes afterwards.
#[tauri::command]
pub async fn claude_ask_images(
    prompt: String,
    images: Vec<String>,
    model: Option<String>,
) -> Result<String, String> {
    use base64::Engine;
    let model = model.unwrap_or_else(|| "sonnet".into());
    check_model(&model)?;
    if images.is_empty() || images.len() > 8 {
        return Err("cần từ 1 đến 8 ảnh".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let dir =
            std::env::temp_dir().join(format!("sgm-studio-anh-{}-{stamp}", std::process::id()));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let result = (|| {
            for (i, b64) in images.iter().enumerate() {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .map_err(|e| e.to_string())?;
                std::fs::write(dir.join(format!("anh-{}.jpg", i + 1)), bytes)
                    .map_err(|e| e.to_string())?;
            }
            ask_in(&dir, &model, "Read", &prompt)
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn explain_claude_error(out: &str, err: &str) -> String {
    if let Ok(text) = parse_claude_reply(out) {
        return text;
    }
    let all = format!("{err}\n{out}");
    if all.contains("not found") || all.contains("not recognized") {
        return "Chưa tìm thấy Claude Code trên máy này. Cài theo hướng dẫn ở claude.com/claude-code rồi đăng nhập một lần trong Terminal (gõ claude).".into();
    }
    if all.contains("login") || all.contains("Invalid API key") || all.contains("authenticate") {
        return "Claude Code chưa đăng nhập. Mở Terminal, gõ claude và đăng nhập một lần.".into();
    }
    let tail: String = all
        .trim()
        .chars()
        .rev()
        .take(300)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("Claude Code báo lỗi: {tail}")
}

/// Where images downloaded in the ChatGPT window go: the library's picture folder when there
/// is a library, so Hình and Video both see them, otherwise Downloads/SGM Studio.
fn chatgpt_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(root) = crate::library::root(app) {
        let dir = root.join(crate::library::SUBFOLDERS[0]);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        return Ok(dir);
    }
    downloads_folder(app)
}

fn downloads_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    let dir = base.join("SGM Studio");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Where each download is going, by its address: on macOS the finished event has no path.
#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, PathBuf>>);

/// A file name free in `dir`, keeping the extension.
pub(crate) fn free_name(dir: &Path, name: &str) -> PathBuf {
    let clean: String = name
        .chars()
        .map(|c| if "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let clean = if clean.trim().is_empty() {
        "chatgpt.png".to_string()
    } else {
        clean
    };
    let p = Path::new(&clean);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("chatgpt")
        .to_string();
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    let mut path = dir.join(format!("{stem}{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem}-{n}{ext}"));
        n += 1;
    }
    path
}

/// Opens ChatGPT in its own window (or brings it forward). The user signs in and works there.
#[tauri::command]
pub async fn open_chatgpt(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("chatgpt") {
        let _ = w.unminimize();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let url: tauri::Url = "https://chatgpt.com/".parse().map_err(|e| format!("{e}"))?;
    chatgpt_folder(&app)?;
    chatgpt_window(&app, "chatgpt", url, None)
        .title("ChatGPT · SGM Studio")
        .inner_size(1100.0, 820.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Shows ChatGPT as a tab inside the editor's window: a webview of its own (no app permissions)
/// laid over the box the editor leaves for it, in logical pixels. `visible: false` hides it and
/// keeps the page (and the sign-in) for next time.
#[tauri::command]
pub async fn chatgpt_tab(
    app: tauri::AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    use tauri::{LogicalPosition, LogicalSize};
    // Calls come close together (first show, then a resize): one at a time, so the tab is
    // made once.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    if !visible {
        if let Some(tab) = app.get_webview("chatgpt-tab") {
            tab.hide().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let window = app.get_window("main").ok_or("không thấy cửa sổ chính")?;
    // The box comes in the editor page's own coordinates; the tab is placed in the window's,
    // so add where the editor's webview itself sits (on macOS it need not start at the top).
    let (dx, dy) = app
        .get_webview("main")
        .and_then(|m| m.bounds().ok())
        .map(|b| {
            let p = b
                .position
                .to_logical::<f64>(window.scale_factor().unwrap_or(1.0));
            (p.x, p.y)
        })
        .unwrap_or((0.0, 0.0));
    let at = LogicalPosition::new((x + dx).max(0.0), (y + dy).max(0.0));
    let size = LogicalSize::new(width.max(100.0), height.max(100.0));
    if let Some(tab) = app.get_webview("chatgpt-tab") {
        // Place and size together, so the corner doesn't move with the old size in between.
        tab.set_bounds(tauri::Rect {
            position: at.into(),
            size: size.into(),
        })
        .map_err(|e| e.to_string())?;
        tab.show().map_err(|e| e.to_string())?;
        return tab.set_focus().map_err(|e| e.to_string());
    }
    let url: tauri::Url = "https://chatgpt.com/".parse().map_err(|e| format!("{e}"))?;
    chatgpt_folder(&app)?;
    let main = app.clone();
    let opener = app.clone();
    let builder =
        tauri::webview::WebviewBuilder::new("chatgpt-tab", tauri::WebviewUrl::External(url))
            .on_download(move |_webview, event| {
                catch_download(&main, event);
                true
            })
            .on_new_window(move |url, features| new_chatgpt_window(&opener, url, features));
    window
        .add_child(builder, at, size)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// A page ChatGPT opens in a new window (an image's own page, say) gets a ChatGPT window of
/// its own, which catches downloads too.
fn new_chatgpt_window(
    app: &tauri::AppHandle,
    url: tauri::Url,
    features: tauri::webview::NewWindowFeatures,
) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    if !matches!(url.scheme(), "https" | "http" | "about" | "blob") {
        return tauri::webview::NewWindowResponse::Deny;
    }
    static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    match chatgpt_window(app, &format!("chatgpt-{n}"), url, Some(features))
        .title(format!("ChatGPT · SGM Studio ({n})"))
        .build()
    {
        Ok(window) => tauri::webview::NewWindowResponse::Create { window },
        Err(_) => tauri::webview::NewWindowResponse::Deny,
    }
}

/// A ChatGPT window: downloads go to the library (or Downloads/SGM Studio) and reach the editor,
/// and a link or button that opens a new window (an image's own page, say) gets one more window
/// of the same kind instead of being dropped, so its downloads are caught too.
fn chatgpt_window<'a>(
    app: &'a tauri::AppHandle,
    label: &str,
    url: tauri::Url,
    features: Option<tauri::webview::NewWindowFeatures>,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle> {
    let main = app.clone();
    let opener = app.clone();
    let mut builder =
        tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::External(url))
            .on_download(move |_webview, event| {
                catch_download(&main, event);
                true
            })
            .on_new_window(move |url, features| new_chatgpt_window(&opener, url, features));
    if let Some(f) = features {
        builder = builder.window_features(f);
    } else {
        builder = builder.inner_size(1100.0, 820.0);
    }
    builder
}

/// Saves a download from a ChatGPT window into the library's Ảnh folder (or Downloads/SGM Studio)
/// and tells the editor when it is done.
fn catch_download(main: &tauri::AppHandle, event: tauri::webview::DownloadEvent<'_>) {
    let state = main.state::<Downloads>();
    match event {
        tauri::webview::DownloadEvent::Requested { url, destination } => {
            let name = destination
                .file_name()
                .and_then(|n| n.to_str())
                .map(str::to_owned)
                .or_else(|| {
                    url.path_segments()
                        .and_then(|mut s| s.next_back().map(str::to_owned))
                })
                .unwrap_or_default();
            // Looked up each time, so a library chosen later is used.
            let folder = chatgpt_folder(main).unwrap_or_else(|_| std::env::temp_dir());
            let path = free_name(&folder, &name);
            *destination = path.clone();
            if let Ok(mut m) = state.0.lock() {
                m.insert(url.to_string(), path);
            }
        }
        tauri::webview::DownloadEvent::Finished { url, path, success } => {
            let known = state.0.lock().ok().and_then(|mut m| m.remove(url.as_str()));
            if success {
                if let Some(p) = path.or(known) {
                    let _ = main.emit_to("main", "chatgpt-download", p.display().to_string());
                }
            }
        }
        _ => {}
    }
}

/// Reads an image the user downloaded in the ChatGPT window. Only files in that folder.
#[tauri::command]
pub async fn read_chatgpt_file(
    app: tauri::AppHandle,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let folders = [chatgpt_folder(&app)?, downloads_folder(&app)?]
        .into_iter()
        .filter_map(|f| f.canonicalize().ok())
        .collect::<Vec<_>>();
    let file = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !folders.iter().any(|f| file.starts_with(f)) {
        return Err("tệp không nằm trong thư mục tải về của SGM Studio".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_answer_after_shell_noise() {
        let out =
            "Welcome back!\n{\"type\":\"result\",\"is_error\":false,\"result\":\"Xin chào\"}\n";
        assert_eq!(parse_claude_reply(out).unwrap(), "Xin chào");
        let bad = "{\"type\":\"result\",\"is_error\":true,\"result\":\"Not logged in\"}";
        assert_eq!(parse_claude_reply(bad).unwrap_err(), "Not logged in");
        assert!(parse_claude_reply("no json").is_err());
    }

    #[test]
    fn download_names_are_safe_and_free() {
        let dir = std::env::temp_dir().join(format!("sgm-dl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = free_name(&dir, "../ảnh:1.png");
        assert_eq!(a.parent().unwrap(), dir);
        std::fs::write(&a, b"x").unwrap();
        let b = free_name(&dir, "../ảnh:1.png");
        assert_ne!(a, b);
        assert!(b.to_str().unwrap().ends_with("-2.png"));
        std::fs::remove_file(&a).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn runs_a_fake_claude_from_the_shell() {
        // A stand-in claude on PATH that echoes its input back as the answer.
        let dir = std::env::temp_dir().join(format!("sgm-fake-claude-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join("claude");
        std::fs::write(
            &bin,
            "#!/bin/sh\nread x\nprintf '{\"type\":\"result\",\"is_error\":false,\"result\":\"%s\"}\\n' \"$x\"\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c")
            .arg("exec claude -p")
            .env("PATH", format!("{}:/usr/bin:/bin", dir.display()));
        let (ok, out, _) = run_with_input(cmd, "chao ban\n", Duration::from_secs(30)).unwrap();
        assert!(ok);
        assert_eq!(parse_claude_reply(&out).unwrap(), "chao ban");
        std::fs::remove_file(&bin).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }
}
