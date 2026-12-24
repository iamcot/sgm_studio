//! SubRip (`.srt`) subtitles: the plain format every video app and site reads.
//!
//! ```text
//! 1
//! 00:00:01,000 --> 00:00:03,500
//! Xin chào các bạn
//! ```

use crate::Caption;

/// Reads `.srt` text. Lines it can't read are skipped; ids become `cap-1`, `cap-2`…
pub fn parse(text: &str) -> Vec<Caption> {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut out = Vec::new();
    for block in text.split("\n\n") {
        let mut lines = block.lines().map(str::trim_end).filter(|l| !l.is_empty());
        let mut first = lines.next();
        // The counter line is optional in practice.
        if first.is_some_and(|l| !l.contains("-->")) {
            first = lines.next();
        }
        let Some((start, end)) = first.and_then(parse_times) else {
            continue;
        };
        let words: Vec<&str> = lines.collect();
        if end <= start || words.is_empty() {
            continue;
        }
        out.push(Caption {
            id: format!("cap-{}", out.len() + 1),
            start_ms: start,
            end_ms: end,
            text: words.join("\n"),
            position: None,
        });
    }
    out.sort_by_key(|c| c.start_ms);
    out
}

fn parse_times(line: &str) -> Option<(u64, u64)> {
    let (a, b) = line.split_once("-->")?;
    Some((
        parse_time(a.trim())?,
        parse_time(b.split_whitespace().next()?)?,
    ))
}

/// `hh:mm:ss,mmm` (a dot also works, and hours may be left out).
fn parse_time(s: &str) -> Option<u64> {
    let s = s.replace('.', ",");
    let (hms, ms) = s.split_once(',').unwrap_or((s.as_str(), "0"));
    let parts: Vec<u64> = hms
        .split(':')
        .map(|p| p.parse().ok())
        .collect::<Option<_>>()?;
    let (h, m, sec) = match parts[..] {
        [h, m, s] => (h, m, s),
        [m, s] => (0, m, s),
        _ => return None,
    };
    let ms: u64 = format!("{ms:0<3}").get(..3)?.parse().ok()?;
    Some(((h * 60 + m) * 60 + sec) * 1000 + ms)
}

fn format_time(ms: u64) -> String {
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

/// Writes captions as `.srt` text.
pub fn write(captions: &[Caption]) -> String {
    let mut out = String::new();
    for (n, c) in captions.iter().enumerate() {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            n + 1,
            format_time(c.start_ms),
            format_time(c.end_ms),
            c.text.trim()
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let text = "\u{feff}1\r\n00:00:01,000 --> 00:00:03,500\r\nXin chào\r\ncác bạn\r\n\r\n2\r\n00:01:02.25 --> 00:01:04,000\r\nMua ngay!\r\n\r\nrác\r\n";
        let caps = parse(text);
        assert_eq!(caps.len(), 2);
        assert_eq!((caps[0].start_ms, caps[0].end_ms), (1000, 3500));
        assert_eq!(caps[0].text, "Xin chào\ncác bạn");
        assert_eq!(caps[1].start_ms, 62_250);
        assert_eq!(parse(&write(&caps)), caps);
    }
}
