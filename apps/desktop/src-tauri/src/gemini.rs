//! Pictures drawn by Google Gemini through the user's own `gemini-draw` command (a small
//! Python script on their Mac that holds the paid API key in the Keychain, counts what each
//! picture costs and keeps a daily limit). The app hands it a prompt, the frame's shape and any
//! reference photos, and gets back the picture and its cost. The key never passes through here.
//!
//! Clips (a photo brought to life) go through `gemini-api video` with the Omni model, since
//! `gemini-draw` has no video command yet; their cost is worked out here from the token counts
//! that `gemini-api agent status` reports, at the prices on Google's model page (24/12/2026).
//!
//! Every call is paid, so nothing here ever tries again by itself.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use base64::Engine;

/// A picture at 1K takes about half a minute; give it room, but not forever.
const DRAW_TIMEOUT: Duration = Duration::from_secs(240);

/// What the editor gets back.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Drawn {
    /// The picture, base64.
    pub image: String,
    pub mime: String,
    /// Where it was kept in the library's Ảnh folder, if there is a library.
    pub saved: Option<String>,
    pub usd: Option<f64>,
    pub vnd: Option<f64>,
    pub images_left_today: Option<i64>,
}

/// The fields of `gemini-draw`'s one-line JSON answer that the app uses.
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub file: Option<String>,
    pub usd: Option<f64>,
    pub vnd: Option<f64>,
    pub images_left_today: Option<i64>,
}

/// The last JSON line of the answer (a login shell can print its own lines first).
pub fn parse_answer(stdout: &str) -> Result<Answer, String> {
    let line = stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with('{'))
        .ok_or_else(|| "gemini-draw không trả lời".to_string())?;
    let v: serde_json::Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
    Ok(Answer {
        file: v.get("file").and_then(|f| f.as_str()).map(str::to_owned),
        usd: v.get("usd").and_then(|x| x.as_f64()),
        vnd: v.get("vnd").and_then(|x| x.as_f64()),
        images_left_today: v.get("images_left_today").and_then(|x| x.as_i64()),
    })
}

/// The shape closest to the frame among those Gemini draws.
pub fn nearest_aspect(width: f64, height: f64) -> &'static str {
    const SHAPES: [(&str, f64); 10] = [
        ("1:1", 1.0),
        ("2:3", 2.0 / 3.0),
        ("3:2", 1.5),
        ("3:4", 0.75),
        ("4:3", 4.0 / 3.0),
        ("4:5", 0.8),
        ("5:4", 1.25),
        ("9:16", 9.0 / 16.0),
        ("16:9", 16.0 / 9.0),
        ("21:9", 21.0 / 9.0),
    ];
    let r = if height > 0.0 { width / height } else { 1.0 };
    SHAPES
        .iter()
        .min_by(|a, b| {
            (a.1.ln() - r.ln())
                .abs()
                .total_cmp(&(b.1.ln() - r.ln()).abs())
        })
        .map(|s| s.0)
        .unwrap_or("1:1")
}

/// The words for a failed picture, from what the command said.
pub fn explain_error(out: &str, err: &str) -> String {
    let all = format!("{err}\n{out}");
    let low = all.to_lowercase();
    if low.contains("command not found")
        || low.contains("not recognized")
        || low.contains("no such file")
    {
        return "Chưa tìm thấy lệnh gemini-draw trên máy này. Cài nó (thư mục ~/www/gemini-draw) và để lệnh gemini-draw chạy được trong Terminal.".into();
    }
    if low.contains("429") || low.contains("quota") || low.contains("resource_exhausted") {
        return "Gemini từ chối vì hết hạn mức (429). Vẽ ảnh cần khóa API trả phí; xem lại gói ở AI Studio.".into();
    }
    if low.contains("limit")
        && (low.contains("today") || low.contains("hôm nay") || low.contains("daily"))
    {
        return "Đã chạm giới hạn số ảnh mỗi ngày của gemini-draw (đổi trong config.json cạnh script).".into();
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
    format!("gemini-draw báo lỗi: {tail}")
}

/// `gemini-draw` with `args`, started the way the user's own terminal would start it. When the
/// command is not on the PATH, the script in ~/www/gemini-draw is tried.
fn gemini_cli(args: &[String], dir: &Path) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.arg("/C").arg("gemini-draw").args(args);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let quoted: Vec<String> = args
            .iter()
            .map(|a| format!("'{}'", a.replace('\'', "'\\''")))
            .collect();
        let quoted = quoted.join(" ");
        let mut c = Command::new(shell);
        c.arg("-ilc").arg(format!(
            "if command -v gemini-draw >/dev/null 2>&1; then exec gemini-draw {quoted}; else exec \"$HOME/www/gemini-draw/gemini_draw.py\" {quoted}; fi"
        ));
        c
    };
    cmd.current_dir(dir);
    cmd
}

/// The arguments for one picture.
pub fn draw_args(
    prompt: &str,
    out: &Path,
    size: &str,
    aspect: &str,
    inputs: &[PathBuf],
) -> Vec<String> {
    let mut args = vec![
        prompt.to_string(),
        "--out".into(),
        out.display().to_string(),
        "--app".into(),
        "sugami-studio".into(),
        "--size".into(),
        size.into(),
        "--aspect".into(),
        aspect.into(),
    ];
    for i in inputs {
        args.push("--input".into());
        args.push(i.display().to_string());
    }
    args
}

fn mime_of(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    }
}

/// Draws one picture with Gemini: `prompt`, the frame's `width` × `height` (for its shape),
/// `size` 1K, 2K or 4K, and up to four reference photos (base64), which Gemini sees as the
/// real product or as an example of the look. Each call is paid; it is never tried again here.
#[tauri::command]
pub async fn gemini_draw(
    app: tauri::AppHandle,
    prompt: String,
    width: f64,
    height: f64,
    size: Option<String>,
    inputs: Vec<String>,
) -> Result<Drawn, String> {
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() {
        return Err("chưa có prompt".into());
    }
    if inputs.len() > 4 {
        return Err("tối đa 4 ảnh đính kèm".into());
    }
    let size = size.unwrap_or_else(|| "1K".into());
    if !["1K", "2K", "4K"].contains(&size.as_str()) {
        return Err("cỡ ảnh chỉ 1K, 2K hoặc 4K".into());
    }
    let aspect = nearest_aspect(width, height);
    let library = crate::library::root(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let dir =
            std::env::temp_dir().join(format!("sgm-studio-gemini-{}-{stamp}", std::process::id()));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let result = (|| {
            let mut refs = Vec::new();
            for (i, b64) in inputs.iter().enumerate() {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .map_err(|e| e.to_string())?;
                let p = dir.join(format!("mau-{}.jpg", i + 1));
                std::fs::write(&p, bytes).map_err(|e| e.to_string())?;
                refs.push(p);
            }
            let out = dir.join("anh.jpg");
            let cmd = gemini_cli(&draw_args(&prompt, &out, &size, aspect, &refs), &dir);
            let (ok, stdout, stderr) = crate::helpers::run_with_input(cmd, "", DRAW_TIMEOUT)
                .map_err(|e| e.replace("Claude Code", "gemini-draw"))?;
            if !ok {
                return Err(explain_error(&stdout, &stderr));
            }
            let answer = parse_answer(&stdout).map_err(|_| explain_error(&stdout, &stderr))?;
            // The picture is where we asked, or where the command says, inside our folder.
            let file = [Some(out.clone()), answer.file.as_ref().map(PathBuf::from)]
                .into_iter()
                .flatten()
                .filter_map(|p| p.canonicalize().ok())
                .find(|p| {
                    p.starts_with(dir.canonicalize().unwrap_or_else(|_| dir.clone())) && p.is_file()
                })
                .or_else(|| {
                    // gemini-draw may change the extension to what Gemini sent.
                    std::fs::read_dir(&dir)
                        .ok()?
                        .filter_map(|e| e.ok().map(|e| e.path()))
                        .find(|p| {
                            p.file_stem().and_then(|s| s.to_str()) == Some("anh") && p.is_file()
                        })
                })
                .ok_or("gemini-draw không lưu ra ảnh")?;
            let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
            let ext = file
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("jpg")
                .to_string();
            // Kept in the library's Ảnh folder, so Hình and Video both find it later.
            let saved = library.and_then(|root| {
                let folder = root.join(crate::library::SUBFOLDERS[0]);
                std::fs::create_dir_all(&folder).ok()?;
                let path = crate::helpers::free_name(
                    &folder,
                    &format!("gemini-{}.{ext}", stamp / 1_000_000_000),
                );
                std::fs::write(&path, &bytes).ok()?;
                Some(path.display().to_string())
            });
            Ok(Drawn {
                image: base64::engine::general_purpose::STANDARD.encode(&bytes),
                mime: mime_of(&file).into(),
                saved,
                usd: answer.usd,
                vnd: answer.vnd,
                images_left_today: answer.images_left_today,
            })
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A clip takes under a minute in the owner's tries; allow for a slow day.
const VIDEO_TIMEOUT: Duration = Duration::from_secs(420);

/// Omni prices, USD per million tokens: input, text and thinking, video out.
const OMNI_PRICE: (f64, f64, f64) = (1.50, 9.00, 12.00);

/// What the editor gets back for a clip.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Clip {
    /// The clip, base64 MP4.
    pub video: String,
    /// Where it was kept in the library's Video folder, if there is a library.
    pub saved: Option<String>,
    /// Worked out from the token counts; None when they could not be read.
    pub usd: Option<f64>,
    pub vnd: Option<f64>,
}

/// The response ID that `gemini-api` prints when it is done ("response ID: abc…").
pub fn response_id(out: &str) -> Option<String> {
    out.lines().find_map(|l| {
        let low = l.to_lowercase();
        let at = low.find("response id")?;
        let rest = l[at + "response id".len()..].trim_start_matches([':', ' ', '\t', '=']);
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || "-_./".contains(*c))
            .collect();
        (!id.is_empty()).then_some(id)
    })
}

/// The cost in USD of one clip, from `gemini-api agent status <id> -o json --jq '.usage'`.
pub fn omni_cost(usage: &str) -> Option<f64> {
    let line = usage
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with('{'))?;
    let v: serde_json::Value = serde_json::from_str(line)
        .ok()
        .or_else(|| serde_json::from_str(usage.trim()).ok())?;
    let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0);
    let input = n("total_input_tokens");
    let thought = n("total_thought_tokens");
    // By modality: a list of {modality, tokens} or a map from modality to tokens.
    let by = v.get("output_tokens_by_modality")?;
    let video = match by {
        serde_json::Value::Array(items) => items
            .iter()
            .filter(|i| {
                i.get("modality")
                    .and_then(|m| m.as_str())
                    .is_some_and(|m| m.eq_ignore_ascii_case("video"))
            })
            .filter_map(|i| {
                ["tokens", "token_count", "count"]
                    .iter()
                    .find_map(|k| i.get(*k).and_then(|x| x.as_f64()))
            })
            .sum(),
        serde_json::Value::Object(m) => m
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("video"))
            .and_then(|(_, x)| x.as_f64())?,
        _ => return None,
    };
    if video <= 0.0 {
        return None;
    }
    Some((input * OMNI_PRICE.0 + thought * OMNI_PRICE.1 + video * OMNI_PRICE.2) / 1_000_000.0)
}

/// The rate gemini-draw converts with (config.json next to its script), or its default.
fn usd_to_vnd() -> f64 {
    let home = std::env::var("HOME").unwrap_or_default();
    std::fs::read_to_string(Path::new(&home).join("www/gemini-draw/config.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("usd_to_vnd").and_then(|x| x.as_f64()))
        .unwrap_or(25_500.0)
}

/// `gemini-api` with `args`, started from the user's own shell.
fn gemini_api(args: &[String], dir: &Path) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.arg("/C").arg("gemini-api").args(args);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let quoted: Vec<String> = args
            .iter()
            .map(|a| format!("'{}'", a.replace('\'', "'\\''")))
            .collect();
        let mut c = Command::new(shell);
        c.arg("-ilc")
            .arg(format!("exec gemini-api {}", quoted.join(" ")));
        c
    };
    cmd.current_dir(dir);
    cmd
}

/// The arguments for one clip from one picture.
pub fn video_args(
    prompt: &str,
    image: &Path,
    out: &Path,
    seconds: u32,
    aspect: &str,
    resolution: &str,
) -> Vec<String> {
    let body = serde_json::json!({
        "response_format": { "type": "video", "duration": format!("{seconds}s"), "aspect_ratio": aspect }
    });
    vec![
        "video".into(),
        prompt.to_string(),
        "-i".into(),
        image.display().to_string(),
        "--body".into(),
        body.to_string(),
        "--resolution".into(),
        resolution.into(),
        "--out".into(),
        out.display().to_string(),
    ]
}

/// Brings one picture (base64) to life as a short clip with Gemini Omni: `seconds` 3 to 15,
/// `vertical` for 9:16 (else 16:9), 720p. Paid; never tried again here.
#[tauri::command]
pub async fn gemini_video(
    app: tauri::AppHandle,
    prompt: String,
    image: String,
    seconds: Option<u32>,
    vertical: Option<bool>,
) -> Result<Clip, String> {
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() {
        return Err("chưa có prompt".into());
    }
    let seconds = seconds.unwrap_or(5);
    if !(3..=15).contains(&seconds) {
        return Err("clip dài 3 đến 15 giây".into());
    }
    let aspect = if vertical.unwrap_or(true) {
        "9:16"
    } else {
        "16:9"
    };
    let library = crate::library::root(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let dir =
            std::env::temp_dir().join(format!("sgm-studio-omni-{}-{stamp}", std::process::id()));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let result = (|| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(&image)
                .map_err(|e| e.to_string())?;
            let img = dir.join("anh.png");
            std::fs::write(&img, bytes).map_err(|e| e.to_string())?;
            let out = dir.join("clip.mp4");
            let cmd = gemini_api(
                &video_args(&prompt, &img, &out, seconds, aspect, "720p"),
                &dir,
            );
            let (ok, stdout, stderr) = crate::helpers::run_with_input(cmd, "", VIDEO_TIMEOUT)
                .map_err(|e| e.replace("Claude Code", "gemini-api"))?;
            if !ok || !out.is_file() {
                return Err(explain_error(&stdout, &stderr).replace("gemini-draw", "gemini-api"));
            }
            let clip = std::fs::read(&out).map_err(|e| e.to_string())?;
            // What it cost, from the token counts; a failure here costs nothing more.
            let usd = response_id(&format!("{stdout}\n{stderr}")).and_then(|id| {
                let args: Vec<String> = ["agent", "status", &id, "-o", "json", "--jq", ".usage"]
                    .iter()
                    .map(|s| s.to_string())
                    .collect();
                let (ok, out, _) = crate::helpers::run_with_input(
                    gemini_api(&args, &dir),
                    "",
                    Duration::from_secs(60),
                )
                .ok()?;
                if ok {
                    omni_cost(&out)
                } else {
                    None
                }
            });
            let saved = library.and_then(|root| {
                let folder = root.join(crate::library::SUBFOLDERS[1]);
                std::fs::create_dir_all(&folder).ok()?;
                let path = crate::helpers::free_name(
                    &folder,
                    &format!("gemini-{}.mp4", stamp / 1_000_000_000),
                );
                std::fs::write(&path, &clip).ok()?;
                Some(path.display().to_string())
            });
            Ok(Clip {
                video: base64::engine::general_purpose::STANDARD.encode(&clip),
                saved,
                usd,
                vnd: usd.map(|u| (u * usd_to_vnd()).round()),
            })
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_clip_id_and_cost() {
        assert_eq!(
            response_id("saving…\nresponse ID: v1_abc-123\n").as_deref(),
            Some("v1_abc-123")
        );
        assert_eq!(response_id("nothing here"), None);
        // The owner's own try: 1261 in, 807 thinking, 28960 video tokens, about US$0.357.
        let list = r#"{"total_input_tokens":1261,"total_thought_tokens":807,"output_tokens_by_modality":[{"modality":"VIDEO","tokens":28960}]}"#;
        let usd = omni_cost(list).unwrap();
        assert!((usd - 0.3570).abs() < 0.001, "{usd}");
        let map = r#"{"total_input_tokens":1261,"total_thought_tokens":807,"output_tokens_by_modality":{"video":28960}}"#;
        assert!((omni_cost(map).unwrap() - usd).abs() < 1e-9);
        assert_eq!(omni_cost("{}"), None);
    }

    #[test]
    fn asks_for_a_vertical_clip() {
        let a = video_args(
            "p",
            Path::new("/t/a.png"),
            Path::new("/t/c.mp4"),
            5,
            "9:16",
            "720p",
        );
        assert_eq!(&a[..2], &["video".to_string(), "p".to_string()]);
        let body = &a[a.iter().position(|x| x == "--body").unwrap() + 1];
        let v: serde_json::Value = serde_json::from_str(body).unwrap();
        assert_eq!(v["response_format"]["duration"], "5s");
        assert_eq!(v["response_format"]["aspect_ratio"], "9:16");
    }

    #[test]
    fn reads_the_answer() {
        let out = "Last login\n{\"file\": \"/tmp/x/anh.jpg\", \"usd\": 0.039, \"sgd\": 0.05, \"vnd\": 994.5, \"input_tokens\": 300, \"text_tokens\": 707, \"image_tokens\": 1120, \"images_left_today\": 17}\n";
        let a = parse_answer(out).unwrap();
        assert_eq!(a.file.as_deref(), Some("/tmp/x/anh.jpg"));
        assert_eq!(a.usd, Some(0.039));
        assert_eq!(a.vnd, Some(994.5));
        assert_eq!(a.images_left_today, Some(17));
        assert!(parse_answer("nothing").is_err());
    }

    #[test]
    fn picks_the_nearest_shape() {
        assert_eq!(nearest_aspect(1080.0, 1920.0), "9:16");
        assert_eq!(nearest_aspect(1080.0, 1080.0), "1:1");
        assert_eq!(nearest_aspect(1200.0, 900.0), "4:3");
        assert_eq!(nearest_aspect(1080.0, 1350.0), "4:5");
        assert_eq!(nearest_aspect(1920.0, 1080.0), "16:9");
    }

    #[test]
    fn passes_the_prompt_as_one_argument() {
        let args = draw_args(
            "a 'quoted' prompt",
            Path::new("/tmp/o.jpg"),
            "1K",
            "9:16",
            &[PathBuf::from("/tmp/m1.jpg"), PathBuf::from("/tmp/m2.jpg")],
        );
        assert_eq!(args[0], "a 'quoted' prompt");
        assert_eq!(args.iter().filter(|a| *a == "--input").count(), 2);
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--aspect" && w[1] == "9:16"));
        assert!(args
            .windows(2)
            .any(|w| w[0] == "--app" && w[1] == "sugami-studio"));
    }

    #[test]
    fn explains_common_failures() {
        assert!(explain_error("", "zsh: command not found: gemini-draw").contains("Chưa tìm thấy"));
        assert!(explain_error("", "HTTP 429 RESOURCE_EXHAUSTED").contains("429"));
        assert!(explain_error("", "boom").contains("boom"));
    }

    #[cfg(unix)]
    #[test]
    fn runs_a_fake_gemini_draw() {
        // A stand-in gemini-draw that writes a picture where it is told and answers in JSON.
        let dir = std::env::temp_dir().join(format!("sgm-fake-gemini-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join("gemini-draw");
        std::fs::write(
            &bin,
            "#!/bin/sh\nout=\"\"\nwhile [ $# -gt 0 ]; do [ \"$1\" = \"--out\" ] && out=\"$2\"; shift; done\nprintf 'JPEG' > \"$out\"\nprintf '{\"file\":\"%s\",\"usd\":0.04,\"vnd\":1000,\"images_left_today\":19}\\n' \"$out\"\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let out = dir.join("anh.jpg");
        let args = draw_args("mèo", &out, "1K", "1:1", &[]);
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c")
            .arg("exec gemini-draw \"$@\"")
            .arg("sh")
            .args(&args)
            .env("PATH", format!("{}:/usr/bin:/bin", dir.display()));
        let (ok, stdout, _) =
            crate::helpers::run_with_input(cmd, "", Duration::from_secs(30)).unwrap();
        assert!(ok);
        let a = parse_answer(&stdout).unwrap();
        assert_eq!(a.images_left_today, Some(19));
        assert_eq!(std::fs::read(&out).unwrap(), b"JPEG");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
