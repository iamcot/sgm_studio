//! ElevenLabs voices through the user's own Claude Code, with ElevenLabs connected there as an
//! MCP server (signed in with their ElevenLabs account), so the app needs no API key.
//!
//! Claude Code may use only the few ElevenLabs tools named here, and no built-in tool. It
//! returns links to the finished sound files; the app downloads them itself, only from
//! ElevenLabs' own storage hosts.

use base64::Engine;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use crate::helpers::{ask_with, check_model, claude_cli, run_with_input};

/// The tools a speech run may use, after the server's prefix.
const SPEECH_TOOLS: [&str; 4] = [
    "creative_generate_speech",
    "creative_get_flow_run_status",
    "creative_get_generations",
    "creative_create_flow",
];

/// A server name as it appears in Claude Code's tool names: anything but letters, digits, `_`
/// and `-` becomes `_` (so "claude.ai ElevenLabs" is `claude_ai_ElevenLabs`).
fn tool_name(server: &str) -> String {
    server
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// The ElevenLabs server in `claude mcp list` output, as the `mcp__name__` tool prefix.
/// A connected one wins over one that needs signing in.
pub fn find_server(list: &str) -> Option<String> {
    let mut found: Option<(bool, String)> = None;
    for line in list.lines() {
        let Some((name, rest)) = line.split_once(": ") else {
            continue;
        };
        let name = name.trim();
        if name.is_empty()
            || !(name.to_lowercase().contains("eleven") || rest.contains("elevenlabs.io"))
        {
            continue;
        }
        let connected = rest.contains("Connected") || rest.contains('✓');
        if found.as_ref().is_none_or(|(c, _)| !c && connected) {
            found = Some((connected, format!("mcp__{}__", tool_name(name))));
        }
    }
    found.map(|(_, p)| p)
}

/// Whether a link the run returned is one of ElevenLabs' own file hosts.
pub fn sound_host_allowed(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    host == "storage.googleapis.com"
        || ["elevenlabs.io", "elevenlabsusercontent.com"]
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// The links in Claude's answer: the JSON array of strings in it.
pub fn parse_links(answer: &str, want: usize) -> Result<Vec<String>, String> {
    let a = answer
        .find('[')
        .ok_or("Claude Code không trả về link giọng đọc")?;
    let b = answer
        .rfind(']')
        .ok_or("Claude Code không trả về link giọng đọc")?;
    let links: Vec<String> = serde_json::from_str(&answer[a..=b]).map_err(|_| {
        format!(
            "Claude Code trả lời không đúng dạng: {}",
            answer.chars().take(200).collect::<String>()
        )
    })?;
    if links.len() != want {
        return Err(format!(
            "Claude Code trả về {} giọng, cần {want}",
            links.len()
        ));
    }
    Ok(links)
}

/// An empty working folder, so Claude Code sees none of the user's files.
fn empty_dir() -> Result<std::path::PathBuf, String> {
    let dir = std::env::temp_dir().join("sgm-studio-claude");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Finds the ElevenLabs server in the user's Claude Code.
fn server_prefix(dir: &Path) -> Result<String, String> {
    let mut cmd = claude_cli(&["mcp", "list"], dir);
    cmd.stdin(Stdio::null());
    let (_, out, err) = run_with_input(cmd, "", Duration::from_secs(90))?;
    find_server(&format!("{out}\n{err}")).ok_or_else(|| {
        "Claude Code chưa kết nối ElevenLabs. Mở Terminal, chạy: claude mcp add --transport http elevenlabs https://api.elevenlabs.io/v1/mcp-creative rồi gõ /mcp trong claude để đăng nhập.".into()
    })
}

/// The Vietnamese voices of the user's ElevenLabs account, as Claude's JSON answer.
#[tauri::command]
pub async fn eleven_claude_voices() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = empty_dir()?;
        let prefix = server_prefix(&dir)?;
        let prompt = "Gọi công cụ creative_list_voices với languages [\"vi\"] và page_size 50 (một lần, không xem trang sau). Rồi chỉ trả về một mảng JSON, không giải thích: [{\"id\": voice_id, \"name\": tên, \"note\": giới tính, giọng vùng, kiểu giọng, viết ngắn}].";
        ask_with(
            &dir,
            "haiku",
            "",
            &format!("{prefix}creative_list_voices"),
            prompt,
            Duration::from_secs(180),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Reads each line aloud with an ElevenLabs voice through Claude Code; returns the mp3s, in base64.
#[tauri::command]
pub async fn eleven_claude_speak(
    lines: Vec<String>,
    voice_id: String,
    model_id: String,
) -> Result<Vec<String>, String> {
    let ok_id = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
    };
    if !ok_id(&voice_id) || !ok_id(&model_id) {
        return Err("giọng hoặc model không hợp lệ".into());
    }
    check_model(&model_id)?;
    if lines.is_empty() || lines.len() > 20 {
        return Err("cần từ 1 đến 20 câu".into());
    }
    let n = lines.len();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let dir = empty_dir()?;
        let prefix = server_prefix(&dir)?;
        let allowed = SPEECH_TOOLS
            .iter()
            .map(|t| format!("{prefix}{t}"))
            .collect::<Vec<_>>()
            .join(",");
        let numbered = lines
            .iter()
            .enumerate()
            .map(|(i, l)| format!("{}. {}", i + 1, serde_json::to_string(l.trim()).unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n");
        let prompt = format!(
            "Tạo giọng đọc tiếng Việt cho từng câu dưới đây bằng ElevenLabs.\n\
             Với mỗi câu, gọi creative_generate_speech đúng một lần: prompt là đúng nguyên văn câu đó (không thêm bớt, không thêm thẻ), voice_id \"{voice_id}\", model_id \"{model_id}\", generations_count 1. Có thể gọi cho tất cả các câu trước rồi mới kiểm tra.\n\
             Không bao giờ gọi lại để thử lại, vì mỗi lần gọi là tốn credit.\n\
             Rồi gọi creative_get_flow_run_status cho đến khi xong, và creative_get_generations để lấy full_res_url của từng câu.\n\
             Cuối cùng chỉ trả về một mảng JSON gồm đúng {n} link full_res_url theo đúng thứ tự các câu, không giải thích.\n\nCác câu:\n{numbered}"
        );
        ask_with(&dir, "sonnet", "", &allowed, &prompt, Duration::from_secs(600))
    })
    .await
    .map_err(|e| e.to_string())??;
    let links = parse_links(&answer, n)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(n);
    for link in links {
        let url = reqwest::Url::parse(&link).map_err(|e| e.to_string())?;
        if !sound_host_allowed(&url) {
            return Err(format!(
                "link giọng đọc không phải của ElevenLabs: {}",
                url.host_str().unwrap_or("?")
            ));
        }
        let res = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Không tải được giọng đọc: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("Không tải được giọng đọc ({})", res.status()));
        }
        let bytes = res.bytes().await.map_err(|e| e.to_string())?;
        out.push(base64::engine::general_purpose::STANDARD.encode(&bytes));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_elevenlabs_server() {
        let list = "Checking MCP server health...\n\n\
            github: https://api.githubcopilot.com/mcp (HTTP) - ✓ Connected\n\
            elevenlabs: https://api.elevenlabs.io/v1/mcp-creative (HTTP) - ⚠ Needs authentication\n\
            claude.ai ElevenLabs: https://api.elevenlabs.io/v1/mcp-creative-claude-marketplace - ✓ Connected\n";
        assert_eq!(find_server(list).unwrap(), "mcp__claude_ai_ElevenLabs__");
        assert_eq!(
            find_server("elevenlabs: https://api.elevenlabs.io/v1/mcp (HTTP) - ✓ Connected")
                .unwrap(),
            "mcp__elevenlabs__"
        );
        assert!(find_server("github: https://x (HTTP) - ✓ Connected").is_none());
    }

    #[test]
    fn downloads_only_from_elevenlabs() {
        let ok = |u: &str| sound_host_allowed(&reqwest::Url::parse(u).unwrap());
        assert!(ok("https://elevenlabsusercontent.com/a.mp3?Signature=x"));
        assert!(ok(
            "https://storage.googleapis.com/eleven-public-prod/a.mp3"
        ));
        assert!(ok("https://api.us.elevenlabs.io/v1/x"));
        assert!(!ok("http://elevenlabsusercontent.com/a.mp3"));
        assert!(!ok("https://elevenlabsusercontent.com.evil.example/a.mp3"));
        assert!(!ok("https://example.com/a.mp3"));
    }

    #[test]
    fn reads_the_links() {
        let a = "Xong:\n[\"https://a/1.mp3\", \"https://a/2.mp3\"]";
        assert_eq!(parse_links(a, 2).unwrap().len(), 2);
        assert!(parse_links(a, 3).is_err());
        assert!(parse_links("không có", 1).is_err());
    }
}
