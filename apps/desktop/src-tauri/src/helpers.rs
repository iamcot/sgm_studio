//! The user's own AI tools, reached from the desktop app:
//!
//! - **Claude Code** (`claude` command line, signed in on this computer) writes scripts and image
//!   prompts. It runs with no tools, in an empty folder, so it can only answer with text.
//!
//! Pictures are drawn by Gemini through the user's `gemini-draw` command: see `gemini.rs`.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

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

/// A file name free in `dir`, keeping the extension.
pub(crate) fn free_name(dir: &Path, name: &str) -> PathBuf {
    let clean: String = name
        .chars()
        .map(|c| if "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let clean = if clean.trim().is_empty() {
        "tep.png".to_string()
    } else {
        clean
    };
    let p = Path::new(&clean);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("tep")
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
