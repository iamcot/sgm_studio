//! Brushes that repaint an image's pixels: erase (make transparent) and restore (bring back
//! pixels from the original photo). Used to fix the edges after a background cut-out.
//!
//! A stroke never changes an existing asset. It returns a new image, which the caller stores
//! as a new asset and points the layer at with an ordinary `update_layer` command, so a whole
//! stroke is one undo step.

use sgm_core::{Content, Crop, ImageFit, Layer};

use tiny_skia::Pixmap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BrushMode {
    Erase,
    Restore,
}

/// Where a canvas point lands on an image layer's source asset, in asset pixels, plus how many
/// asset pixels one canvas pixel covers. `None` for non-image layers.
///
/// Mirrors how the renderer draws images: rotation about the frame centre, crop, then fit.
pub fn canvas_to_asset(
    layer: &Layer,
    asset_w: u32,
    asset_h: u32,
    x: f32,
    y: f32,
) -> Option<(f32, f32, f32)> {
    let Content::Image(img) = &layer.content else {
        return None;
    };
    let f = layer.frame;
    // Undo the rotation around the frame centre.
    let (cx, cy) = (f.x + f.w / 2.0, f.y + f.h / 2.0);
    let r = (-layer.rotation) * (std::f32::consts::PI / 180.0);
    let (sin, cos) = (libm::sinf(r), libm::cosf(r));
    let (dx, dy) = (x - cx, y - cy);
    let (mut lx, mut ly) = (
        dx * cos - dy * sin + f.w / 2.0,
        dx * sin + dy * cos + f.h / 2.0,
    );
    if layer.flip_x {
        lx = f.w - lx;
    }
    if layer.flip_y {
        ly = f.h - ly;
    }

    // The cropped source region, rounded the same way as the renderer.
    let (fw, fh) = (asset_w as f32, asset_h as f32);
    let (ox, oy, sw, sh) = match img.crop.filter(|c| *c != Crop::FULL) {
        Some(c) => {
            let x = (c.x * fw).round().clamp(0.0, fw - 1.0);
            let y = (c.y * fh).round().clamp(0.0, fh - 1.0);
            let w = (c.w * fw).round().clamp(1.0, fw - x);
            let h = (c.h * fh).round().clamp(1.0, fh - y);
            (x, y, w, h)
        }
        None => (0.0, 0.0, fw, fh),
    };
    let (tw, th) = (f.w.max(1e-3), f.h.max(1e-3));
    let (sx, sy) = match img.fit {
        ImageFit::Fill => (tw / sw, th / sh),
        ImageFit::Cover => {
            let s = (tw / sw).max(th / sh);
            (s, s)
        }
        ImageFit::Contain => {
            let s = (tw / sw).min(th / sh);
            (s, s)
        }
    };
    let (tx, ty) = ((tw - sw * sx) / 2.0, (th - sh * sy) / 2.0);
    let ax = (lx - tx) / sx + ox;
    let ay = (ly - ty) / sy + oy;
    Some((ax, ay, 2.0 / (sx + sy)))
}

impl crate::Renderer {
    /// Paints one stroke on an image layer, with `points` and `radius` in canvas pixels, and
    /// stores the result as a new asset. Returns the new asset id; point the layer at it with
    /// `update_layer` so the stroke can be undone.
    pub fn brush_layer(
        &mut self,
        layer: &Layer,
        points: &[(f32, f32)],
        radius: f32,
        hardness: f32,
        mode: BrushMode,
    ) -> Result<String, String> {
        let Content::Image(img) = &layer.content else {
            return Err(format!("layer {:?} is not an image", layer.id));
        };
        let image = self
            .assets
            .get(&img.asset)
            .ok_or_else(|| format!("image {:?} is not loaded", img.asset))?;
        let (w, h) = (image.width(), image.height());
        let mut mapped = Vec::with_capacity(points.len());
        let mut per = 1.0;
        for &(x, y) in points {
            let (ax, ay, p) = canvas_to_asset(layer, w, h, x, y).expect("image layer");
            mapped.push((ax, ay));
            per = p;
        }
        let base = original_of(&img.asset).unwrap_or(&img.asset).to_owned();
        let original = self.assets.get(&base);
        let out = stroke(image, original, &mapped, radius * per, hardness, mode)?;
        let id = (1..)
            .map(|n| {
                if n == 1 {
                    format!("{base}-nobg")
                } else {
                    format!("{base}-nobg-{n}")
                }
            })
            .find(|id| !self.assets.contains_key(id))
            .expect("free asset id");
        self.insert_asset(&id, out);
        Ok(id)
    }
}

/// Paints one stroke through `points` (asset pixels) on a copy of `image`.
///
/// `radius` is in asset pixels. `hardness` 0..1: 1 is a hard edge, lower values feather it.
/// Restore copies pixels from `original`, which must be the same size as `image`.
pub fn stroke(
    image: &Pixmap,
    original: Option<&Pixmap>,
    points: &[(f32, f32)],
    radius: f32,
    hardness: f32,
    mode: BrushMode,
) -> Result<Pixmap, String> {
    if points.is_empty() {
        return Err("a stroke needs at least one point".into());
    }
    if !(radius.is_finite() && radius > 0.0) {
        return Err("brush size must be above 0".into());
    }
    if mode == BrushMode::Restore {
        match original {
            Some(o) if o.width() == image.width() && o.height() == image.height() => {}
            Some(_) => return Err("the original photo has a different size".into()),
            None => return Err("the original photo is not available to restore from".into()),
        }
    }
    let (w, h) = (image.width() as i64, image.height() as i64);
    let inner = radius * hardness.clamp(0.0, 1.0);
    let mut out = image.clone();
    // Coverage per pixel over the stroke's bounding box, so overlapping dabs don't stack.
    let pad = radius.ceil() as i64 + 1;
    let x0 = (points.iter().map(|p| p.0).fold(f32::INFINITY, f32::min) as i64 - pad).max(0);
    let y0 = (points.iter().map(|p| p.1).fold(f32::INFINITY, f32::min) as i64 - pad).max(0);
    let x1 = (points.iter().map(|p| p.0).fold(f32::NEG_INFINITY, f32::max) as i64 + pad).min(w - 1);
    let y1 = (points.iter().map(|p| p.1).fold(f32::NEG_INFINITY, f32::max) as i64 + pad).min(h - 1);
    if x0 > x1 || y0 > y1 {
        return Ok(out);
    }
    let bw = (x1 - x0 + 1) as usize;
    let mut cov = vec![0f32; bw * (y1 - y0 + 1) as usize];
    let segs: Vec<((f32, f32), (f32, f32))> = if points.len() == 1 {
        vec![(points[0], points[0])]
    } else {
        points.windows(2).map(|p| (p[0], p[1])).collect()
    };
    for &(a, b) in &segs {
        let sx0 = ((a.0.min(b.0) - radius).floor() as i64).max(x0);
        let sx1 = ((a.0.max(b.0) + radius).ceil() as i64).min(x1);
        let sy0 = ((a.1.min(b.1) - radius).floor() as i64).max(y0);
        let sy1 = ((a.1.max(b.1) + radius).ceil() as i64).min(y1);
        for py in sy0..=sy1 {
            for px in sx0..=sx1 {
                let d = dist_to_segment(px as f32 + 0.5, py as f32 + 0.5, a, b);
                let c = if d <= inner {
                    1.0
                } else if d >= radius {
                    0.0
                } else {
                    let t = (radius - d) / (radius - inner).max(1e-3);
                    t * t * (3.0 - 2.0 * t)
                };
                let i = (py - y0) as usize * bw + (px - x0) as usize;
                if c > cov[i] {
                    cov[i] = c;
                }
            }
        }
    }
    let src = original.map(|o| o.data());
    let data = out.data_mut();
    for (row, py) in (y0..=y1).enumerate() {
        for (col, px) in (x0..=x1).enumerate() {
            let c = cov[row * bw + col];
            if c <= 0.0 {
                continue;
            }
            let i = ((py * w + px) * 4) as usize;
            for k in 0..4 {
                let cur = data[i + k] as f32;
                let target = match mode {
                    BrushMode::Erase => 0.0,
                    BrushMode::Restore => src.map(|s| s[i + k] as f32).unwrap_or(cur),
                };
                data[i + k] = (cur + (target - cur) * c).round() as u8;
            }
        }
    }
    Ok(out)
}

fn dist_to_segment(px: f32, py: f32, a: (f32, f32), b: (f32, f32)) -> f32 {
    let (vx, vy) = (b.0 - a.0, b.1 - a.1);
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 {
        (((px - a.0) * vx + (py - a.1) * vy) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let (dx, dy) = (px - (a.0 + t * vx), py - (a.1 + t * vy));
    (dx * dx + dy * dy).sqrt()
}

/// The asset a cut-out (or a brushed cut-out) came from: `photo-nobg-3` → `photo`.
pub fn original_of(asset: &str) -> Option<&str> {
    asset
        .rfind("-nobg")
        .map(|i| &asset[..i])
        .filter(|s| !s.is_empty())
}

/// Squared distance from each pixel to the nearest `inside` pixel (0 inside), exact
/// Euclidean (Felzenszwalb and Huttenlocher), in O(width × height).
pub fn distance_to_inside(inside: &[bool], w: usize, h: usize) -> Vec<f32> {
    const FAR: f32 = 1e20;
    let mut d: Vec<f32> = inside.iter().map(|&i| if i { 0.0 } else { FAR }).collect();
    let n = w.max(h);
    let (mut f, mut out) = (vec![0f32; n], vec![0f32; n]);
    let (mut v, mut z) = (vec![0usize; n], vec![0f32; n + 1]);
    for x in 0..w {
        for y in 0..h {
            f[y] = d[y * w + x];
        }
        edt_1d(&f[..h], &mut out[..h], &mut v, &mut z);
        for y in 0..h {
            d[y * w + x] = out[y];
        }
    }
    for y in 0..h {
        f[..w].copy_from_slice(&d[y * w..y * w + w]);
        edt_1d(&f[..w], &mut out[..w], &mut v, &mut z);
        d[y * w..y * w + w].copy_from_slice(&out[..w]);
    }
    d
}

fn edt_1d(f: &[f32], d: &mut [f32], v: &mut [usize], z: &mut [f32]) {
    let n = f.len();
    if n == 0 {
        return;
    }
    let mut k = 0usize;
    v[0] = 0;
    z[0] = f32::NEG_INFINITY;
    z[1] = f32::INFINITY;
    for q in 1..n {
        loop {
            let p = v[k];
            let s = ((f[q] + (q * q) as f32) - (f[p] + (p * p) as f32))
                / (2.0 * q as f32 - 2.0 * p as f32);
            // z[0] is minus infinity, so this never steps below the first parabola.
            if s <= z[k] {
                k -= 1;
                continue;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f32::INFINITY;
            break;
        }
    }
    k = 0;
    for (q, dq) in d.iter_mut().enumerate() {
        while z[k + 1] < q as f32 {
            k += 1;
        }
        let p = v[k];
        let dx = q as f32 - p as f32;
        *dq = dx * dx + f[p];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sgm_core::{Frame, Image};

    fn solid(w: u32, h: u32, rgba: [u8; 4]) -> Pixmap {
        let mut p = Pixmap::new(w, h).unwrap();
        for px in p.data_mut().as_chunks_mut::<4>().0 {
            *px = rgba;
        }
        p
    }

    #[test]
    fn distance_transform_is_exact() {
        let (w, h) = (9, 7);
        let mut inside = vec![false; w * h];
        inside[3 * w + 4] = true;
        let d = distance_to_inside(&inside, w, h);
        for y in 0..h {
            for x in 0..w {
                let e = (x as f32 - 4.0).powi(2) + (y as f32 - 3.0).powi(2);
                assert_eq!(d[y * w + x], e, "at {x},{y}");
            }
        }
        // Nothing inside: everything stays far.
        assert!(distance_to_inside(&[false; 4], 2, 2)
            .iter()
            .all(|&v| v > 1e10));
    }

    #[test]
    fn erase_then_restore() {
        let orig = solid(40, 20, [200, 100, 50, 255]);
        let cut = solid(40, 20, [0, 0, 0, 0]);
        // Restore a line across the middle, then erase part of it again.
        let r = stroke(
            &cut,
            Some(&orig),
            &[(5.0, 10.0), (35.0, 10.0)],
            4.0,
            1.0,
            BrushMode::Restore,
        )
        .unwrap();
        let at = |p: &Pixmap, x: usize, y: usize| p.data()[(y * 40 + x) * 4 + 3];
        assert_eq!(at(&r, 20, 10), 255);
        assert_eq!(at(&r, 20, 2), 0);
        let e = stroke(&r, None, &[(20.0, 10.0)], 3.0, 0.5, BrushMode::Erase).unwrap();
        assert_eq!(at(&e, 20, 10), 0);
        assert_eq!(at(&e, 30, 10), 255);
        // The input is never changed.
        assert_eq!(at(&cut, 20, 10), 0);
        assert!(stroke(&cut, None, &[(1.0, 1.0)], 2.0, 1.0, BrushMode::Restore).is_err());
        assert!(stroke(
            &cut,
            Some(&solid(5, 5, [0; 4])),
            &[(1.0, 1.0)],
            2.0,
            1.0,
            BrushMode::Restore
        )
        .is_err());
    }

    #[test]
    fn canvas_points_map_to_asset_pixels() {
        let mut img = Image::new("a");
        img.fit = ImageFit::Fill;
        let layer = Layer::new(
            "l",
            Frame::new(100.0, 50.0, 200.0, 100.0),
            Content::Image(img.clone()),
        );
        // A 400x200 asset in a 200x100 frame: half size.
        let (x, y, per) = canvas_to_asset(&layer, 400, 200, 150.0, 75.0).unwrap();
        assert_eq!((x, y, per), (100.0, 50.0, 2.0));
        // With the right half cropped away, the same point is half as far into the asset.
        img.crop = Some(Crop {
            x: 0.0,
            y: 0.0,
            w: 0.5,
            h: 1.0,
        });
        let layer = Layer::new(
            "l",
            Frame::new(100.0, 50.0, 200.0, 100.0),
            Content::Image(img),
        );
        let (x, _, _) = canvas_to_asset(&layer, 400, 200, 150.0, 75.0).unwrap();
        assert_eq!(x, 50.0);
        // Rotated 180°: the top-left corner of the frame maps to the bottom-right of the image.
        let mut l2 = layer.clone();
        l2.rotation = 180.0;
        let (x, y, _) = canvas_to_asset(&l2, 400, 200, 100.0, 50.0).unwrap();
        assert!(
            (x - 200.0).abs() < 0.01 && (y - 200.0).abs() < 0.01,
            "{x},{y}"
        );
    }

    #[test]
    fn flipped_layers_map_mirrored() {
        let mut img = Image::new("a");
        img.fit = ImageFit::Fill;
        let mut layer = Layer::new("l", Frame::new(0.0, 0.0, 100.0, 100.0), Content::Image(img));
        layer.flip_x = true;
        let (x, y, _) = canvas_to_asset(&layer, 100, 100, 10.0, 20.0).unwrap();
        assert_eq!((x, y), (90.0, 20.0));
    }

    #[test]
    fn original_asset_names() {
        assert_eq!(original_of("photo-nobg"), Some("photo"));
        assert_eq!(original_of("photo-nobg-3"), Some("photo"));
        assert_eq!(original_of("photo"), None);
    }
}
