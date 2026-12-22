use sgm_core::*;

fn clip(id: &str, in_ms: u64, out_ms: u64) -> Clip {
    Clip {
        id: id.into(),
        asset: "video-1".into(),
        in_ms,
        out_ms,
        volume: 1.0,
        transition: None,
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
        transition: None,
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
            volume: None,
            transition: None,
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

#[test]
fn transitions_sit_on_the_cut_and_undo() {
    let mut ed = video();
    let fade = Transition {
        kind: TransitionKind::Fade,
        duration_ms: 1000,
    };
    ed.apply(&Command::UpdateClip {
        id: "b".into(),
        in_ms: None,
        out_ms: None,
        volume: None,
        transition: Some(Some(fade)),
    })
    .unwrap();
    let d = ed.document();
    // Cut at 3000: half a second each side, and the video keeps its length.
    assert_eq!(d.timeline_ms(), 5000);
    let tr = d.transition_at(3200).unwrap();
    assert_eq!((tr.index, tr.start_ms, tr.end_ms), (1, 2500, 3500));
    assert_eq!(tr.progress(3000), 0.5);
    assert!(d.transition_at(2499).is_none());
    assert!(d.transition_at(3500).is_none());
    // The first clip has nothing before it.
    assert!(d.transition_at_cut(0).is_none());

    // Never longer than the shorter clip.
    ed.apply(&Command::UpdateClip {
        id: "b".into(),
        in_ms: None,
        out_ms: Some(400),
        volume: None,
        transition: None,
    })
    .unwrap();
    let tr = ed.document().transition_at_cut(1).unwrap();
    assert_eq!(tr.end_ms - tr.start_ms, 400);

    // Splitting the clip that has it keeps it on the first half only.
    ed.apply(&Command::SplitClip {
        id: "b".into(),
        at_ms: 3200,
        new_id: "b2".into(),
    })
    .unwrap();
    assert_eq!(ed.document().clips[1].transition, Some(fade));
    assert_eq!(ed.document().clips[2].transition, None);

    ed.undo();
    ed.undo();
    ed.undo();
    assert_eq!(ed.document().clips[1].transition, None);

    let too_long = Command::UpdateClip {
        id: "b".into(),
        in_ms: None,
        out_ms: None,
        volume: None,
        transition: Some(Some(Transition {
            kind: TransitionKind::Wipe,
            duration_ms: 5000,
        })),
    };
    assert!(ed.apply(&too_long).is_err());
}

#[test]
fn layers_animate_in_and_out() {
    let mut layer: Layer = serde_json::from_str(
        r##"{"id":"t","frame":{"x":100,"y":100,"w":400,"h":100},"type":"text","text":"Xin chào","font_size":40,"color":"#FFFFFF"}"##,
    )
    .unwrap();
    layer.time = Some(TimeRange::new(1000, 4000));
    assert!(layer.motion_at(1000, 9000).is_still());
    layer.anim_in = Some(Anim {
        kind: AnimKind::Rise,
        duration_ms: 500,
    });
    layer.anim_out = Some(Anim {
        kind: AnimKind::Fade,
        duration_ms: 1000,
    });
    let start = layer.motion_at(1000, 9000);
    assert_eq!(start.alpha, 0.0);
    assert!(start.dy > 0.0, "starts below");
    assert!(layer.motion_at(2000, 9000).is_still());
    let leaving = layer.motion_at(3500, 9000);
    assert_eq!(leaving.alpha, 0.5);

    // Letter by letter on text; on a shape it fades instead.
    layer.anim_in = Some(Anim {
        kind: AnimKind::Type,
        duration_ms: 1000,
    });
    let m = layer.motion_at(1500, 9000);
    assert_eq!((m.reveal, m.alpha), (0.5, 1.0));
    let mut shape: Layer = serde_json::from_str(
        r##"{"id":"s","frame":{"x":0,"y":0,"w":10,"h":10},"type":"shape","shape":"rect","fill":"#FFFFFF"}"##,
    )
    .unwrap();
    shape.time = layer.time;
    shape.anim_in = layer.anim_in;
    let m = shape.motion_at(1500, 9000);
    assert_eq!((m.reveal, m.alpha), (1.0, 0.5));

    // Without a time range the layer leaves at the end of the video.
    layer.time = None;
    assert_eq!(layer.motion_at(8500, 9000).alpha, 0.5);

    let mut ed = Editor::new(Document::new(1080, 1920));
    ed.apply(&Command::AddLayer {
        layer: layer.clone(),
        index: None,
    })
    .unwrap();
    let patch: Command = serde_json::from_str(
        r#"{"op":"update_layer","id":"t","patch":{"anim_in":null,"anim_out":{"kind":"pop","duration_ms":300}}}"#,
    )
    .unwrap();
    ed.apply(&patch).unwrap();
    let l = ed.document().layer("t").unwrap();
    assert_eq!(l.anim_in, None);
    assert_eq!(l.anim_out.unwrap().kind, AnimKind::Pop);
    ed.undo();
    assert_eq!(ed.document().layer("t").unwrap(), &layer);
    let bad: Command = serde_json::from_str(
        r#"{"op":"update_layer","id":"t","patch":{"anim_in":{"kind":"fade","duration_ms":0}}}"#,
    )
    .unwrap();
    assert!(ed.apply(&bad).is_err());
}
