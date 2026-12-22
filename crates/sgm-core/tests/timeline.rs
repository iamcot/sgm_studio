use sgm_core::*;

fn clip(id: &str, in_ms: u64, out_ms: u64) -> Clip {
    Clip {
        id: id.into(),
        asset: "video-1".into(),
        in_ms,
        out_ms,
        volume: 1.0,
    }
}

fn video() -> Editor {
    let mut ed = Editor::new(Document::new(1080, 1920));
    ed.apply(&Command::Batch {
        label: None,
        commands: vec![
            Command::AddClip {
                clip: clip("a", 1000, 4000),
                index: None,
            },
            Command::AddClip {
                clip: clip("b", 0, 2000),
                index: None,
            },
        ],
    })
    .unwrap();
    ed
}

#[test]
fn clips_play_back_to_back() {
    let ed = video();
    let d = ed.document();
    assert_eq!(d.timeline_ms(), 5000);
    assert_eq!(d.clip_starts(), vec![0, 3000]);
    let at = d.clip_at(3500).unwrap();
    assert_eq!((at.index, at.start_ms, at.source_ms), (1, 3000, 500));
    assert_eq!(d.clip_at(0).unwrap().source_ms, 1000);
    // Past the end shows the last frame of the last clip.
    assert_eq!(d.clip_at(9000).unwrap().source_ms, 1999);
    assert!(Document::new(10, 10).clip_at(0).is_none());
}

#[test]
fn split_trim_move_and_undo() {
    let mut ed = video();
    let before = ed.document().clone();
    ed.apply(&Command::SplitClip {
        id: "a".into(),
        at_ms: 1200,
        new_id: "a2".into(),
    })
    .unwrap();
    let d = ed.document();
    assert_eq!(d.clips.len(), 3);
    assert_eq!((d.clips[0].in_ms, d.clips[0].out_ms), (1000, 2200));
    assert_eq!(
        (d.clips[1].id.as_str(), d.clips[1].in_ms, d.clips[1].out_ms),
        ("a2", 2200, 4000)
    );
    assert_eq!(d.timeline_ms(), 5000, "a split keeps the length");
    assert!(ed.undo());
    assert_eq!(ed.document(), &before);

    // Too close to an edge, or a taken id: refused, nothing changes.
    assert!(ed
        .apply(&Command::SplitClip {
            id: "a".into(),
            at_ms: 50,
            new_id: "x".into()
        })
        .is_err());
    assert!(ed
        .apply(&Command::SplitClip {
            id: "a".into(),
            at_ms: 1500,
            new_id: "b".into()
        })
        .is_err());
    assert_eq!(ed.document(), &before);

    ed.apply(&Command::UpdateClip {
        id: "b".into(),
        in_ms: Some(500),
        out_ms: None,
        volume: Some(0.0),
    })
    .unwrap();
    assert_eq!(ed.document().timeline_ms(), 4500);
    ed.apply(&Command::MoveClip {
        id: "b".into(),
        index: 0,
    })
    .unwrap();
    assert_eq!(ed.document().clips[0].id, "b");
    assert!(
        ed.apply(&Command::UpdateClip {
            id: "b".into(),
            in_ms: Some(1990),
            out_ms: None,
            volume: None
        })
        .is_err(),
        "shorter than 100 ms"
    );
    assert!(ed.undo());
    assert!(ed.undo());
    assert_eq!(ed.document(), &before);
}

#[test]
fn layers_show_only_in_their_time() {
    let mut ed = video();
    let shape: Content =
        serde_json::from_str(r##"{"type": "shape", "shape": "rect", "fill": "#FF0000"}"##).unwrap();
    let mut title = Layer::new("title", Frame::new(0.0, 0.0, 500.0, 200.0), shape);
    title.time = Some(TimeRange::new(1000, 2500));
    ed.apply(&Command::AddLayer {
        layer: title,
        index: None,
    })
    .unwrap();
    let d = ed.document();
    assert!(d.hit_test_at(10.0, 10.0, Some(1500)).is_some());
    assert!(d.hit_test_at(10.0, 10.0, Some(2500)).is_none());
    assert!(
        d.hit_test_at(10.0, 10.0, None).is_some(),
        "a design ignores time"
    );

    // `time: null` in a patch shows the layer the whole time; undo brings the range back.
    let patch: LayerPatch = serde_json::from_str(r#"{"time": null}"#).unwrap();
    ed.apply(&Command::UpdateLayer {
        id: "title".into(),
        patch,
    })
    .unwrap();
    assert!(ed.document().layer("title").unwrap().time.is_none());
    assert!(ed.undo());
    assert_eq!(
        ed.document().layer("title").unwrap().time,
        Some(TimeRange::new(1000, 2500))
    );
    let bad: LayerPatch =
        serde_json::from_str(r#"{"time": {"start_ms": 900, "end_ms": 900}}"#).unwrap();
    assert!(ed
        .apply(&Command::UpdateLayer {
            id: "title".into(),
            patch: bad
        })
        .is_err());
}

#[test]
fn video_documents_round_trip() {
    let ed = video();
    let json = ed.document().to_json_pretty();
    assert!(json.contains("\"clips\""));
    assert_eq!(&Document::from_json(&json).unwrap(), ed.document());
    // A design has no clips in its JSON at all.
    assert!(!Document::new(10, 10).to_json_pretty().contains("clips"));
    // Ids are shared between clips and layers.
    let dup = json.replace("\"b\"", "\"a\"");
    assert!(Document::from_json(&dup).is_err());
}
