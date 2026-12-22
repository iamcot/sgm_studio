use sgm_core::*;

fn text_layer(id: &str, text: &str) -> Layer {
    Layer::new(
        id,
        Frame::new(10.0, 20.0, 300.0, 80.0),
        Content::Text(Text {
            text: text.into(),
            font_size: 48.0,
            color: Color::BLACK,
            weight: FontWeight::Bold,
            align: TextAlign::Left,
            line_height: 1.25,
            stroke: None,
            curve: 0.0,
            letter_spacing: 0.0,
            font: String::new(),
        }),
    )
}

fn rect_layer(id: &str) -> Layer {
    Layer::new(
        id,
        Frame::new(0.0, 0.0, 100.0, 100.0),
        Content::Shape(Shape {
            shape: ShapeKind::Rect,
            fill: Color::rgb(255, 0, 0),
            corner_radius: 8.0,
            stroke: None,
        }),
    )
}

fn sample() -> Document {
    let mut doc = Document::new(1080, 1080);
    doc.layers.push(rect_layer("bg"));
    doc.layers.push(text_layer("title", "Siêu sale 12.12"));
    doc
}

#[test]
fn json_round_trip_keeps_everything() {
    let doc = sample();
    let json = doc.to_json_pretty();
    let back = Document::from_json(&json).unwrap();
    assert_eq!(doc, back);
    assert!(json.contains("\"type\": \"text\""));
    assert!(json.contains("Siêu sale 12.12"));
}

#[test]
fn minimal_json_uses_defaults() {
    let doc = Document::from_json(
        r##"{"width": 800, "height": 600, "layers": [
            {"id": "t", "type": "text", "frame": {"x":0,"y":0,"w":100,"h":40},
             "text": "Xin chào", "font_size": 24, "color": "#112233"}]}"##,
    )
    .unwrap();
    let l = doc.layer("t").unwrap();
    assert_eq!(l.opacity, 1.0);
    assert!(l.visible);
    assert_eq!(doc.background, Color::WHITE);
}

#[test]
fn every_command_undoes_exactly() {
    let commands = vec![
        Command::AddLayer {
            layer: text_layer("price", "199k"),
            index: None,
        },
        Command::AddLayer {
            layer: rect_layer("badge"),
            index: Some(0),
        },
        Command::UpdateLayer {
            id: "title".into(),
            patch: LayerPatch {
                text: Some("Sale cuối năm".into()),
                color: Some(Color::rgb(200, 0, 0)),
                frame: Some(Frame::new(5.0, 5.0, 500.0, 120.0)),
                rotation: Some(-8.0),
                ..Default::default()
            },
        },
        Command::UpdateLayer {
            id: "bg".into(),
            patch: LayerPatch {
                content: Some(Content::Shape(Shape {
                    shape: ShapeKind::Ellipse,
                    fill: Color::rgb(0, 0, 255),
                    corner_radius: 0.0,
                    stroke: Some(Stroke {
                        color: Color::BLACK,
                        width: 4.0,
                    }),
                })),
                opacity: Some(0.5),
                ..Default::default()
            },
        },
        Command::MoveLayer {
            id: "bg".into(),
            index: 1,
        },
        Command::RemoveLayer { id: "title".into() },
        Command::SetCanvas {
            width: Some(1080),
            height: Some(1920),
            background: Some(Color::rgb(250, 240, 230)),
        },
    ];

    for cmd in &commands {
        let mut doc = sample();
        let before = doc.clone();
        let inverse = apply(&mut doc, cmd).unwrap();
        assert_ne!(doc, before, "{cmd:?} should change the document");
        apply(&mut doc, &inverse).unwrap();
        assert_eq!(doc, before, "undo of {cmd:?} should restore the document");
    }
}

#[test]
fn editor_undo_redo_walks_history() {
    let mut ed = Editor::new(sample());
    let v0 = ed.document().clone();
    ed.apply(&Command::UpdateLayer {
        id: "title".into(),
        patch: LayerPatch {
            text: Some("Giá sốc".into()),
            ..Default::default()
        },
    })
    .unwrap();
    let v1 = ed.document().clone();
    ed.apply(&Command::RemoveLayer { id: "bg".into() }).unwrap();
    let v2 = ed.document().clone();

    assert_eq!(ed.undo_label(), Some("Xóa bg"));
    assert!(ed.undo());
    assert_eq!(ed.document(), &v1);
    assert!(ed.undo());
    assert_eq!(ed.document(), &v0);
    assert!(!ed.undo());
    assert!(ed.redo());
    assert!(ed.redo());
    assert_eq!(ed.document(), &v2);
    assert!(!ed.redo());

    // A new edit after undo drops the redo history.
    ed.undo();
    ed.apply(&Command::MoveLayer {
        id: "title".into(),
        index: 0,
    })
    .unwrap();
    assert!(!ed.can_redo());
}

#[test]
fn failed_batch_changes_nothing() {
    let mut doc = sample();
    let before = doc.clone();
    let batch = Command::Batch {
        label: Some("AI: làm banner".into()),
        commands: vec![
            Command::AddLayer {
                layer: text_layer("price", "199k"),
                index: None,
            },
            Command::RemoveLayer { id: "bg".into() },
            Command::RemoveLayer {
                id: "missing".into(),
            },
        ],
    };
    assert!(matches!(
        apply(&mut doc, &batch),
        Err(CoreError::LayerNotFound(_))
    ));
    assert_eq!(doc, before);
}

#[test]
fn invalid_edits_are_rejected_and_leave_doc_alone() {
    let mut doc = sample();
    let before = doc.clone();
    let bad = [
        Command::AddLayer {
            layer: text_layer("title", "dup"),
            index: None,
        },
        Command::UpdateLayer {
            id: "title".into(),
            patch: LayerPatch {
                opacity: Some(1.5),
                ..Default::default()
            },
        },
        Command::UpdateLayer {
            id: "bg".into(),
            patch: LayerPatch {
                text: Some("rect has no text".into()),
                ..Default::default()
            },
        },
        Command::MoveLayer {
            id: "bg".into(),
            index: 9,
        },
        Command::SetCanvas {
            width: Some(0),
            height: None,
            background: None,
        },
    ];
    for cmd in &bad {
        assert!(apply(&mut doc, cmd).is_err(), "{cmd:?} should fail");
        assert_eq!(doc, before);
    }
}

#[test]
fn commands_parse_from_ai_style_json() {
    let cmd = parse_commands(
        r##"[
          {"op": "add_layer", "layer": {"id": "price", "type": "text",
            "frame": {"x": 60, "y": 800, "w": 400, "h": 120},
            "text": "Chỉ 199k", "font_size": 96, "color": "#E11D48", "weight": "extra_bold"}},
          {"op": "update_layer", "id": "title", "patch": {"text": "Xe điều khiển"}}
        ]"##,
    )
    .unwrap();
    let mut ed = Editor::new(sample());
    ed.apply(&cmd).unwrap();
    assert!(ed.document().layer("price").is_some());
    // The whole AI batch is one undo step.
    assert!(ed.undo());
    assert_eq!(ed.document(), &sample());
}

/// Random edits, then undo everything: we must land back on the start.
#[test]
fn random_sequences_undo_to_start() {
    let mut seed: u64 = 0x5EED;
    let mut next = move |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    for _round in 0..50 {
        let start = sample();
        let mut ed = Editor::new(start.clone());
        for step in 0..30 {
            let doc = ed.document();
            let ids: Vec<String> = doc.layers.iter().map(|l| l.id.clone()).collect();
            let pick = |r: u64| ids[(r as usize) % ids.len()].clone();
            let cmd = match (next(5), ids.is_empty()) {
                (0, _) | (_, true) => Command::AddLayer {
                    layer: rect_layer(&doc.next_id("r")),
                    index: Some(next(ids.len() as u64 + 1) as usize),
                },
                (1, false) => Command::RemoveLayer { id: pick(next(99)) },
                (2, false) => Command::MoveLayer {
                    id: pick(next(99)),
                    index: next(ids.len() as u64) as usize,
                },
                (3, false) => Command::UpdateLayer {
                    id: pick(next(99)),
                    patch: LayerPatch {
                        frame: Some(Frame::new(step as f32, 1.0, 50.0, 60.0)),
                        opacity: Some(0.25),
                        ..Default::default()
                    },
                },
                _ => Command::SetCanvas {
                    width: Some(500 + next(500) as u32),
                    height: None,
                    background: Some(Color::rgb(next(255) as u8, 0, 0)),
                },
            };
            ed.apply(&cmd).unwrap();
        }
        while ed.undo() {}
        assert_eq!(ed.document(), &start);
    }
}

fn image_layer(id: &str) -> Layer {
    Layer::new(
        id,
        Frame::new(0.0, 0.0, 400.0, 300.0),
        Content::Image(Image {
            fit: ImageFit::Cover,
            crop: None,
            ..Image::new("photo")
        }),
    )
}

#[test]
fn crop_is_one_undoable_step_with_the_frame() {
    let mut ed = Editor::new(sample());
    ed.apply(&Command::AddLayer {
        layer: image_layer("pic"),
        index: None,
    })
    .unwrap();
    let before = ed.document().clone();
    ed.apply(&Command::UpdateLayer {
        id: "pic".into(),
        patch: LayerPatch {
            frame: Some(Frame::new(50.0, 40.0, 200.0, 200.0)),
            content: Some(Content::Image(Image {
                fit: ImageFit::Fill,
                crop: Some(Crop::new(0.25, 0.1, 0.5, 0.8)),
                ..Image::new("photo")
            })),
            ..Default::default()
        },
    })
    .unwrap();
    let json = ed.document().to_json_pretty();
    assert!(json.contains("\"crop\""));
    assert_eq!(Document::from_json(&json).unwrap(), *ed.document());
    assert!(ed.undo());
    assert_eq!(ed.document(), &before);
}

#[test]
fn crop_outside_the_image_is_rejected() {
    let mut doc = sample();
    for bad in [
        Crop::new(0.6, 0.0, 0.5, 1.0),
        Crop::new(-0.2, 0.0, 0.5, 0.5),
        Crop::new(0.0, 0.0, 0.0, 0.5),
        Crop::new(0.0, 0.0, f32::NAN, 0.5),
    ] {
        let mut layer = image_layer("pic");
        if let Content::Image(i) = &mut layer.content {
            i.crop = Some(bad);
        }
        assert!(
            apply(&mut doc, &Command::AddLayer { layer, index: None }).is_err(),
            "{bad:?} should be rejected"
        );
    }
}

#[test]
fn slider_drags_merge_into_one_undo_step() {
    let mut ed = Editor::new(sample());
    let start = ed.document().clone();
    for v in [0.1, 0.2, 0.3, 0.4] {
        ed.apply_merging(
            &Command::UpdateLayer {
                id: "title".into(),
                patch: LayerPatch {
                    opacity: Some(1.0 - v),
                    ..Default::default()
                },
            },
            Some("opacity:title"),
        )
        .unwrap();
    }
    assert_eq!(ed.document().layer("title").unwrap().opacity, 0.6);
    ed.end_merge();
    // A second drag is a new step.
    ed.apply_merging(
        &Command::UpdateLayer {
            id: "title".into(),
            patch: LayerPatch {
                opacity: Some(0.2),
                ..Default::default()
            },
        },
        Some("opacity:title"),
    )
    .unwrap();
    assert!(ed.undo());
    assert_eq!(ed.document().layer("title").unwrap().opacity, 0.6);
    assert!(ed.undo());
    assert_eq!(ed.document(), &start);
    assert!(!ed.undo());
}

#[test]
fn flip_shadow_and_group_patch_and_undo() {
    let mut ed = Editor::new(sample());
    let before = ed.document().clone();
    let cmd = parse_commands(
        r##"{"op":"update_layer","id":"title","patch":{"flip_x":true,"group":"g1",
            "shadow":{"color":"#00000080","x":4,"y":6,"blur":8}}}"##,
    )
    .unwrap();
    ed.apply(&cmd).unwrap();
    let l = ed.document().layer("title").unwrap();
    assert!(l.flip_x && !l.flip_y);
    assert_eq!(l.group, "g1");
    assert_eq!(l.shadow.unwrap().blur, 8.0);
    // null removes the shadow; a missing field leaves it alone.
    let off =
        parse_commands(r#"{"op":"update_layer","id":"title","patch":{"shadow":null}}"#).unwrap();
    ed.apply(&off).unwrap();
    assert!(ed.document().layer("title").unwrap().shadow.is_none());
    assert!(ed.undo());
    assert!(ed.document().layer("title").unwrap().shadow.is_some());
    assert!(ed.undo());
    assert_eq!(ed.document(), &before);
    let bad = parse_commands(
        r##"{"op":"update_layer","id":"title","patch":{"shadow":{"color":"#000000","blur":-1}}}"##,
    )
    .unwrap();
    assert!(ed.apply(&bad).is_err());
}

#[test]
fn track_hiding_round_trips() {
    let mut doc = Document::new(100, 100);
    let hide = Command::SetTrackHidden {
        track: Track::Audio,
        hidden: true,
    };
    let undo = apply(&mut doc, &hide).unwrap();
    assert!(doc.is_hidden(Track::Audio));
    // Hiding twice keeps one entry.
    apply(&mut doc, &hide).unwrap();
    assert_eq!(doc.hidden, vec![Track::Audio]);
    let json = serde_json::to_string(&doc).unwrap();
    assert!(json.contains("\"hidden\":[\"audio\"]"), "{json}");
    apply(&mut doc, &undo).unwrap();
    assert!(!doc.is_hidden(Track::Audio));
    assert!(!doc.to_json_pretty().contains("hidden"));
}
