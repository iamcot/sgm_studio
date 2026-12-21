//! Moving a design to another canvas size by hand: everything is scaled to fit the new
//! canvas and centred, so nothing is cut off. (Rearranging per size is a job for the AI.)

use crate::command::{Command, LayerPatch};
use crate::model::{Content, Document, Frame};

/// One undoable command that resizes the canvas to `width` x `height` and scales every layer
/// (position, size, font sizes, outlines, shadows) to fit, centred.
pub fn fit_to_canvas(doc: &Document, width: u32, height: u32) -> Command {
    let s = (width as f32 / doc.width as f32).min(height as f32 / doc.height as f32);
    let ox = (width as f32 - doc.width as f32 * s) / 2.0;
    let oy = (height as f32 - doc.height as f32 * s) / 2.0;
    let mut commands = vec![Command::SetCanvas {
        width: Some(width),
        height: Some(height),
        background: None,
    }];
    for l in &doc.layers {
        let f = l.frame;
        let mut content = l.content.clone();
        match &mut content {
            Content::Text(t) => {
                t.font_size = (t.font_size * s).max(1.0);
                if let Some(st) = &mut t.stroke {
                    st.width *= s;
                }
            }
            Content::Shape(sh) => {
                sh.corner_radius *= s;
                if let Some(st) = &mut sh.stroke {
                    st.width *= s;
                }
            }
            Content::Image(i) => {
                i.corner_radius *= s;
                if let Some(b) = &mut i.border {
                    b.width *= s;
                }
                if let Some(o) = &mut i.outline {
                    o.width *= s;
                }
            }
            // Vector strokes are in view-box units and scale with the frame already.
            Content::Vector(_) => {}
        }
        let shadow = l.shadow.map(|mut sh| {
            sh.x *= s;
            sh.y *= s;
            sh.blur *= s;
            sh
        });
        commands.push(Command::UpdateLayer {
            id: l.id.clone(),
            patch: LayerPatch {
                frame: Some(Frame::new(f.x * s + ox, f.y * s + oy, f.w * s, f.h * s)),
                content: Some(content),
                shadow: l.shadow.map(|_| shadow),
                ..LayerPatch::default()
            },
        });
    }
    Command::Batch {
        label: Some(format!("Đổi cỡ khung {width}×{height}")),
        commands,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{apply, model::*, Color};

    #[test]
    fn fits_and_centres() {
        let mut d = Document::new(1000, 1000);
        d.layers.push(Layer::new(
            "t",
            Frame::new(100.0, 100.0, 800.0, 200.0),
            Content::Text(Text {
                text: "A".into(),
                font_size: 100.0,
                color: Color::BLACK,
                weight: FontWeight::Bold,
                align: TextAlign::Center,
                line_height: 1.2,
                stroke: None,
                curve: 0.0,
                letter_spacing: 0.0,
                font: String::new(),
            }),
        ));
        let before = d.clone();
        // Into a 9:16 story: half the width, so scale 1.08 by width, centred vertically.
        let inverse = apply(&mut d, &fit_to_canvas(&before, 1080, 1920)).unwrap();
        assert_eq!((d.width, d.height), (1080, 1920));
        let l = &d.layers[0];
        assert!((l.frame.x - 108.0).abs() < 0.01 && (l.frame.w - 864.0).abs() < 0.01);
        assert!((l.frame.y - (420.0 + 108.0)).abs() < 0.01, "{}", l.frame.y);
        match &l.content {
            Content::Text(t) => assert!((t.font_size - 108.0).abs() < 0.01),
            _ => unreachable!(),
        }
        apply(&mut d, &inverse).unwrap();
        assert_eq!(d, before);
    }
}
