//! A small SVG path-data parser for vector stickers.
//!
//! Supports the commands M, L, H, V, C, S, Q, T and Z, absolute and relative. Arcs (A) are
//! not supported: draw them with curves. Output is absolute segments only.

/// One absolute path segment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Segment {
    MoveTo(f32, f32),
    LineTo(f32, f32),
    QuadTo(f32, f32, f32, f32),
    CubicTo(f32, f32, f32, f32, f32, f32),
    Close,
}

/// Parses SVG path data such as `M10 10 L90 10 Q50 80 10 10 Z`.
pub fn parse_path(d: &str) -> Result<Vec<Segment>, String> {
    let mut p = Parser {
        s: d.as_bytes(),
        i: 0,
    };
    let mut out = Vec::new();
    let (mut cx, mut cy) = (0.0f32, 0.0f32); // current point
    let (mut sx, mut sy) = (0.0f32, 0.0f32); // subpath start
    let mut last_ctrl: Option<(char, f32, f32)> = None; // for S and T reflection
    let mut cmd: Option<u8> = None;
    loop {
        p.skip_ws();
        if p.i >= p.s.len() {
            break;
        }
        let c = p.s[p.i];
        if c.is_ascii_alphabetic() {
            p.i += 1;
            cmd = Some(c);
        } else if cmd.is_none() {
            return Err(format!(
                "path must start with a command, found {:?}",
                c as char
            ));
        }
        let c = cmd.unwrap();
        let rel = c.is_ascii_lowercase();
        let (ox, oy) = if rel { (cx, cy) } else { (0.0, 0.0) };
        match c.to_ascii_uppercase() {
            b'M' => {
                let (x, y) = (p.num()? + ox, p.num()? + oy);
                out.push(Segment::MoveTo(x, y));
                (cx, cy, sx, sy) = (x, y, x, y);
                // Further coordinate pairs after M are line-tos.
                cmd = Some(if rel { b'l' } else { b'L' });
                last_ctrl = None;
            }
            b'L' => {
                let (x, y) = (p.num()? + ox, p.num()? + oy);
                out.push(Segment::LineTo(x, y));
                (cx, cy) = (x, y);
                last_ctrl = None;
            }
            b'H' => {
                let x = p.num()? + ox;
                out.push(Segment::LineTo(x, cy));
                cx = x;
                last_ctrl = None;
            }
            b'V' => {
                let y = p.num()? + oy;
                out.push(Segment::LineTo(cx, y));
                cy = y;
                last_ctrl = None;
            }
            b'C' => {
                let v = [p.num()?, p.num()?, p.num()?, p.num()?, p.num()?, p.num()?];
                let (x1, y1, x2, y2, x, y) = (
                    v[0] + ox,
                    v[1] + oy,
                    v[2] + ox,
                    v[3] + oy,
                    v[4] + ox,
                    v[5] + oy,
                );
                out.push(Segment::CubicTo(x1, y1, x2, y2, x, y));
                last_ctrl = Some(('C', x2, y2));
                (cx, cy) = (x, y);
            }
            b'S' => {
                let v = [p.num()?, p.num()?, p.num()?, p.num()?];
                let (x1, y1) = match last_ctrl {
                    Some(('C', lx, ly)) => (2.0 * cx - lx, 2.0 * cy - ly),
                    _ => (cx, cy),
                };
                let (x2, y2, x, y) = (v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy);
                out.push(Segment::CubicTo(x1, y1, x2, y2, x, y));
                last_ctrl = Some(('C', x2, y2));
                (cx, cy) = (x, y);
            }
            b'Q' => {
                let v = [p.num()?, p.num()?, p.num()?, p.num()?];
                let (x1, y1, x, y) = (v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy);
                out.push(Segment::QuadTo(x1, y1, x, y));
                last_ctrl = Some(('Q', x1, y1));
                (cx, cy) = (x, y);
            }
            b'T' => {
                let (x1, y1) = match last_ctrl {
                    Some(('Q', lx, ly)) => (2.0 * cx - lx, 2.0 * cy - ly),
                    _ => (cx, cy),
                };
                let (x, y) = (p.num()? + ox, p.num()? + oy);
                out.push(Segment::QuadTo(x1, y1, x, y));
                last_ctrl = Some(('Q', x1, y1));
                (cx, cy) = (x, y);
            }
            b'Z' => {
                out.push(Segment::Close);
                (cx, cy) = (sx, sy);
                last_ctrl = None;
                cmd = None;
            }
            b'A' => return Err("arcs (A) are not supported in sticker paths; use curves".into()),
            _ => return Err(format!("unknown path command {:?}", c as char)),
        }
        if out.len() > 20_000 {
            return Err("path has too many segments".into());
        }
    }
    match out.first() {
        Some(Segment::MoveTo(..)) => Ok(out),
        None => Err("path is empty".into()),
        _ => Err("path must start with M".into()),
    }
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn skip_ws(&mut self) {
        while self.i < self.s.len()
            && (self.s[self.i].is_ascii_whitespace() || self.s[self.i] == b',')
        {
            self.i += 1;
        }
    }

    fn num(&mut self) -> Result<f32, String> {
        self.skip_ws();
        let start = self.i;
        let s = self.s;
        if self.i < s.len() && (s[self.i] == b'+' || s[self.i] == b'-') {
            self.i += 1;
        }
        let mut dot = false;
        while self.i < s.len() && (s[self.i].is_ascii_digit() || (s[self.i] == b'.' && !dot)) {
            dot |= s[self.i] == b'.';
            self.i += 1;
        }
        if self.i < s.len() && (s[self.i] == b'e' || s[self.i] == b'E') {
            self.i += 1;
            if self.i < s.len() && (s[self.i] == b'+' || s[self.i] == b'-') {
                self.i += 1;
            }
            while self.i < s.len() && s[self.i].is_ascii_digit() {
                self.i += 1;
            }
        }
        let text = std::str::from_utf8(&s[start..self.i]).unwrap_or("");
        match text.parse::<f32>() {
            Ok(v) if v.is_finite() => Ok(v),
            _ => Err(format!("expected a number in path at character {start}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absolute_and_relative() {
        let p = parse_path("M10 10 l20 0 v10 H10 z").unwrap();
        assert_eq!(
            p,
            vec![
                Segment::MoveTo(10.0, 10.0),
                Segment::LineTo(30.0, 10.0),
                Segment::LineTo(30.0, 20.0),
                Segment::LineTo(10.0, 20.0),
                Segment::Close
            ]
        );
    }

    #[test]
    fn packed_numbers_and_smooth_curves() {
        let p = parse_path("M0,0C10,0,20,10,20,20S30,40,40,40q5-5 10 0t10 0").unwrap();
        assert_eq!(p[2], Segment::CubicTo(20.0, 30.0, 30.0, 40.0, 40.0, 40.0));
        assert_eq!(p[3], Segment::QuadTo(45.0, 35.0, 50.0, 40.0));
        assert_eq!(p[4], Segment::QuadTo(55.0, 45.0, 60.0, 40.0));
        let p = parse_path("M1-2.5.5.5").unwrap();
        assert_eq!(
            p,
            vec![Segment::MoveTo(1.0, -2.5), Segment::LineTo(0.5, 0.5)]
        );
    }

    #[test]
    fn rejects_bad_paths() {
        assert!(parse_path("").is_err());
        assert!(parse_path("L10 10").is_err());
        assert!(parse_path("M0 0 A5 5 0 0 1 10 10").is_err());
        assert!(parse_path("M0 0 L10").is_err());
        assert!(parse_path("10 10").is_err());
    }
}
