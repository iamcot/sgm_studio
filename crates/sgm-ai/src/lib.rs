//! On-device AI for SGM Studio.
//!
//! Runs in pure Rust (tract), so the same code works in the desktop app and in WebAssembly
//! without a native ONNX Runtime. Models are passed in as bytes; the app decides where they
//! come from (bundled, or downloaded on first use).

use tract_onnx::prelude::*;

/// Side of the square image the U²-Net models look at.
const SIDE: usize = 320;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];

#[derive(Debug, thiserror::Error)]
pub enum AiError {
    #[error("could not load the model: {0}")]
    Model(String),
    #[error("could not run the model: {0}")]
    Run(String),
    #[error("image must be {0} bytes of RGBA, got {1}")]
    BadImage(usize, usize),
}

type Plan = std::sync::Arc<TypedRunnableModel>;

/// Cuts the main subject out of a photo with a U²-Net style model (`u2netp.onnx`).
pub struct BackgroundRemover {
    plan: Plan,
}

impl BackgroundRemover {
    /// Loads a U²-Net ONNX model (input `[1, 3, 320, 320]`, first output is the mask).
    pub fn from_onnx(bytes: &[u8]) -> Result<Self, AiError> {
        let plan = (|| -> TractResult<Plan> {
            tract_onnx::onnx()
                .model_for_read(&mut std::io::Cursor::new(bytes))?
                .with_input_fact(0, f32::fact([1, 3, SIDE, SIDE]).into())?
                .into_optimized()?
                .into_runnable()
        })()
        .map_err(|e| AiError::Model(e.to_string()))?;
        Ok(Self { plan })
    }

    /// Returns one alpha value per pixel: 255 where the subject is, 0 for background.
    pub fn mask(&self, width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, AiError> {
        let (w, h) = (width as usize, height as usize);
        let want = w * h * 4;
        if rgba.len() != want || w == 0 || h == 0 {
            return Err(AiError::BadImage(want, rgba.len()));
        }

        // 1. Resize to 320x320, scale so the brightest channel value is 1, then normalise
        //    with ImageNet mean and std, as the model was trained.
        let small = resize_rgb(rgba, w, h, SIDE, SIDE);
        let max = small.iter().copied().fold(1e-6f32, f32::max);
        let mut data = vec![0f32; 3 * SIDE * SIDE];
        for c in 0..3 {
            for i in 0..SIDE * SIDE {
                data[c * SIDE * SIDE + i] = (small[i * 3 + c] / max - MEAN[c]) / STD[c];
            }
        }
        let input = Tensor::from_shape(&[1, 3, SIDE, SIDE], &data).map_err(run_err)?;

        // 2. Run the model and normalise its first output to 0..1.
        let out = self.plan.run(tvec!(input.into())).map_err(run_err)?;
        let view = out[0].to_plain_array_view::<f32>().map_err(run_err)?;
        let pred: Vec<f32> = view.iter().copied().collect();
        if pred.len() < SIDE * SIDE {
            return Err(AiError::Run(format!(
                "unexpected output size {}",
                pred.len()
            )));
        }
        let pred = &pred[..SIDE * SIDE];
        let (lo, hi) = pred
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), &v| (a.min(v), b.max(v)));
        let span = (hi - lo).max(1e-6);
        let small_mask: Vec<f32> = pred.iter().map(|v| (v - lo) / span).collect();

        // 3. Scale back to the photo's size. A gentle contrast curve removes the faint halo
        //    U²-Net leaves around objects while keeping soft edges.
        let mut mask = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let sx = (x as f32 + 0.5) * SIDE as f32 / w as f32 - 0.5;
                let sy = (y as f32 + 0.5) * SIDE as f32 / h as f32 - 0.5;
                let v = sample(&small_mask, SIDE, SIDE, sx, sy);
                let v = ((v - 0.08) / 0.84).clamp(0.0, 1.0);
                mask.push((v * 255.0).round() as u8);
            }
        }
        Ok(mask)
    }

    /// Same photo with the background made transparent.
    pub fn remove(&self, width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, AiError> {
        let mask = self.mask(width, height, rgba)?;
        let mut out = rgba.to_vec();
        for (px, m) in out.as_chunks_mut::<4>().0.iter_mut().zip(mask) {
            px[3] = ((px[3] as u16 * m as u16 + 127) / 255) as u8;
        }
        Ok(out)
    }
}

fn run_err(e: impl std::fmt::Display) -> AiError {
    AiError::Run(e.to_string())
}

/// Bilinear sample of a single-channel image, clamped at the edges.
fn sample(img: &[f32], w: usize, h: usize, x: f32, y: f32) -> f32 {
    let x = x.clamp(0.0, (w - 1) as f32);
    let y = y.clamp(0.0, (h - 1) as f32);
    let (x0, y0) = (x.floor() as usize, y.floor() as usize);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (fx, fy) = (x - x0 as f32, y - y0 as f32);
    let top = img[y0 * w + x0] * (1.0 - fx) + img[y0 * w + x1] * fx;
    let bottom = img[y1 * w + x0] * (1.0 - fx) + img[y1 * w + x1] * fx;
    top * (1.0 - fy) + bottom * fy
}

/// Area-averaging resize of RGBA to RGB floats (0 to 255). Transparent pixels count as white,
/// like a photo on paper.
fn resize_rgb(rgba: &[u8], w: usize, h: usize, ow: usize, oh: usize) -> Vec<f32> {
    let mut out = vec![0f32; ow * oh * 3];
    for oy in 0..oh {
        let y0 = (oy * h / oh).min(h - 1);
        let y1 = ((oy + 1) * h / oh).max(y0 + 1).min(h);
        for ox in 0..ow {
            let x0 = (ox * w / ow).min(w - 1);
            let x1 = ((ox + 1) * w / ow).max(x0 + 1).min(w);
            let mut acc = [0f32; 3];
            let mut n = 0f32;
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * w + x) * 4;
                    let a = rgba[i + 3] as f32 / 255.0;
                    for (c, slot) in acc.iter_mut().enumerate() {
                        *slot += rgba[i + c] as f32 * a + 255.0 * (1.0 - a);
                    }
                    n += 1.0;
                }
            }
            for (c, v) in acc.iter().enumerate() {
                out[(oy * ow + ox) * 3 + c] = v / n;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resize_keeps_flat_colour() {
        let rgba: Vec<u8> = std::iter::repeat_n([10u8, 20, 30, 255], 7 * 5)
            .flatten()
            .collect();
        let small = resize_rgb(&rgba, 7, 5, 3, 3);
        for px in small.as_chunks::<3>().0 {
            assert!((px[0] - 10.0).abs() < 0.01 && (px[2] - 30.0).abs() < 0.01);
        }
    }

    #[test]
    fn sample_interpolates() {
        let img = [0.0, 1.0, 0.0, 1.0];
        assert!((sample(&img, 2, 2, 0.5, 0.5) - 0.5).abs() < 1e-6);
    }
}
