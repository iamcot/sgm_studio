//! Export formats beyond PNG: JPG, PDF (one page with the design as a high-resolution image)
//! and several canvas sizes at once, zipped.

use crate::{RenderError, Renderer};
use sgm_core::{resize::fit_to_canvas, Document};
use std::io::{Cursor, Write};
use tiny_skia::Pixmap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Png,
    Jpg,
    Pdf,
}

impl Format {
    pub fn parse(s: &str) -> Option<Format> {
        match s {
            "png" => Some(Format::Png),
            "jpg" | "jpeg" => Some(Format::Jpg),
            "pdf" => Some(Format::Pdf),
            _ => None,
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Format::Png => "png",
            Format::Jpg => "jpg",
            Format::Pdf => "pdf",
        }
    }
}

/// JPEG has no transparency: transparent parts become white.
pub fn encode_jpeg(p: &Pixmap, quality: u8) -> Result<Vec<u8>, RenderError> {
    let (w, h) = (p.width(), p.height());
    if w > u16::MAX as u32 || h > u16::MAX as u32 {
        return Err(RenderError::Encode("image too large for JPEG".into()));
    }
    let mut rgb = Vec::with_capacity((w * h * 3) as usize);
    for px in p.data().as_chunks::<4>().0 {
        // Premultiplied colour over white.
        let inv = 255 - px[3] as u16;
        for c in &px[..3] {
            rgb.push((*c as u16 + inv).min(255) as u8);
        }
    }
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, quality.clamp(1, 100))
        .encode(&rgb, w as u16, h as u16, jpeg_encoder::ColorType::Rgb)
        .map_err(|e| RenderError::Encode(e.to_string()))?;
    Ok(out)
}

/// A one-page PDF showing `jpeg` (pixels `w` x `h`) on a page of `page_w` x `page_h` points.
pub fn pdf_with_jpeg(jpeg: &[u8], w: u32, h: u32, page_w: f32, page_h: f32) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut offsets = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    let mut obj = |out: &mut Vec<u8>, body: &[u8]| {
        offsets.push(out.len());
        let n = offsets.len();
        out.extend_from_slice(format!("{n} 0 obj\n").as_bytes());
        out.extend_from_slice(body);
        out.extend_from_slice(b"\nendobj\n");
    };
    obj(&mut out, b"<< /Type /Catalog /Pages 2 0 R >>");
    obj(&mut out, b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    obj(
        &mut out,
        format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.2} {page_h:.2}] \
             /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"
        )
        .as_bytes(),
    );
    let mut image = format!(
        "<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB \
         /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
        jpeg.len()
    )
    .into_bytes();
    image.extend_from_slice(jpeg);
    image.extend_from_slice(b"\nendstream");
    obj(&mut out, &image);
    let draw = format!("q {page_w:.2} 0 0 {page_h:.2} 0 0 cm /Im0 Do Q");
    obj(
        &mut out,
        format!("<< /Length {} >>\nstream\n{draw}\nendstream", draw.len()).as_bytes(),
    );
    let xref = out.len();
    out.extend_from_slice(
        format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len() + 1).as_bytes(),
    );
    for o in &offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            offsets.len() + 1
        )
        .as_bytes(),
    );
    out
}

impl Renderer {
    /// Renders `doc` to bytes in `format`. `scale` 1 = canvas pixels. PDF pages are sized at
    /// 96 pixels per inch with the picture drawn at `scale` (use 2 or more for print).
    pub fn export(
        &mut self,
        doc: &Document,
        format: Format,
        scale: f32,
    ) -> Result<Vec<u8>, RenderError> {
        let p = self.render(doc, scale)?;
        match format {
            Format::Png => p
                .encode_png()
                .map_err(|e| RenderError::Encode(e.to_string())),
            Format::Jpg => encode_jpeg(&p, 92),
            Format::Pdf => {
                let jpeg = encode_jpeg(&p, 95)?;
                let pt = 0.75; // 72 points per inch / 96 pixels per inch
                Ok(pdf_with_jpeg(
                    &jpeg,
                    p.width(),
                    p.height(),
                    doc.width as f32 * pt,
                    doc.height as f32 * pt,
                ))
            }
        }
    }

    /// The design at several canvas sizes (scaled to fit each, centred), as a zip of files
    /// named like `1080x1920.png`.
    pub fn export_sizes(
        &mut self,
        doc: &Document,
        sizes: &[(u32, u32)],
        format: Format,
    ) -> Result<Vec<u8>, RenderError> {
        let err = |e: zip::result::ZipError| RenderError::Encode(e.to_string());
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for &(w, h) in sizes {
            if w == 0 || h == 0 || w > 16384 || h > 16384 {
                return Err(RenderError::Encode(format!("bad size {w}x{h}")));
            }
            let mut sized = doc.clone();
            sgm_core::apply(&mut sized, &fit_to_canvas(doc, w, h))
                .map_err(|e| RenderError::Encode(e.to_string()))?;
            let bytes = self.export(
                &sized,
                format,
                if format == Format::Pdf { 2.0 } else { 1.0 },
            )?;
            zip.start_file(format!("{w}x{h}.{}", format.extension()), opts)
                .map_err(err)?;
            zip.write_all(&bytes)
                .map_err(|e| RenderError::Encode(e.to_string()))?;
        }
        Ok(zip.finish().map_err(err)?.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sgm_core::{Color, Content, Frame, Layer, Shape, ShapeKind};

    fn doc() -> Document {
        let mut d = Document::new(200, 100);
        d.background = Color::rgb(255, 255, 255);
        d.layers.push(Layer::new(
            "r",
            Frame::new(50.0, 25.0, 100.0, 50.0),
            Content::Shape(Shape {
                shape: ShapeKind::Rect,
                fill: Color::rgb(255, 0, 0),
                corner_radius: 0.0,
                stroke: None,
            }),
        ));
        d
    }

    #[test]
    fn jpg_and_pdf_are_well_formed() {
        let mut r = Renderer::new();
        let jpg = r.export(&doc(), Format::Jpg, 1.0).unwrap();
        assert_eq!(&jpg[..3], &[0xFF, 0xD8, 0xFF]);
        assert_eq!(&jpg[jpg.len() - 2..], &[0xFF, 0xD9]);
        let pdf = r.export(&doc(), Format::Pdf, 2.0).unwrap();
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.contains("/MediaBox [0 0 150.00 75.00]"));
        assert!(text.contains("/Width 400 /Height 200"));
        assert!(text.trim_end().ends_with("%%EOF"));
        // The cross-reference offsets point at the objects.
        let xref_at: usize = text
            .split("startxref\n")
            .nth(1)
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .parse()
            .unwrap();
        // Offsets are in bytes (the JPEG inside is binary).
        assert!(pdf[xref_at..].starts_with(b"xref"));
        let table = String::from_utf8_lossy(&pdf[xref_at..]);
        let first = table.lines().nth(3).unwrap();
        let off: usize = first[..10].parse().unwrap();
        assert!(pdf[off..].starts_with(b"1 0 obj"));
    }

    #[test]
    fn several_sizes_in_one_zip() {
        let mut r = Renderer::new();
        let z = r
            .export_sizes(&doc(), &[(1080, 1080), (1080, 1920)], Format::Png)
            .unwrap();
        let mut zip = zip::ZipArchive::new(Cursor::new(z)).unwrap();
        let names: Vec<String> = (0..zip.len())
            .map(|i| zip.by_index(i).unwrap().name().unwrap().to_string())
            .collect();
        assert_eq!(names, ["1080x1080.png", "1080x1920.png"]);
        let mut png = Vec::new();
        std::io::Read::read_to_end(&mut zip.by_index(1).unwrap(), &mut png).unwrap();
        let p = Pixmap::decode_png(&png).unwrap();
        assert_eq!((p.width(), p.height()), (1080, 1920));
        assert!(r.export_sizes(&doc(), &[(0, 10)], Format::Png).is_err());
    }
}
