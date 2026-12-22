use sgm_core::*;

fn clip(id: &str, in_ms: u64, out_ms: u64) -> Clip {
    Clip {
        id: id.into(),
        asset: "video-1".into(),
        in_ms,
        out_ms,
        volume: 1.0,
        transition: None,
        fit: ClipFit::Contain,
        speed: 1.0,
        zoom: None,
        look: ClipLook::default(),
        float: None,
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
        fit: None,
        speed: None,
        zoom: None,
        look: None,
        asset: None,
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
            fit: None,
            speed: None,
            zoom: None,
            look: None,
            asset: None,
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
        fit: None,
        speed: None,
        zoom: None,
        look: None,
        asset: None,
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
        fit: None,
        speed: None,
        zoom: None,
        look: None,
        asset: None,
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
        fit: None,
        speed: None,
        zoom: None,
        look: None,
        asset: None,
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

#[test]
fn music_captions_and_fit_undo() {
    let mut ed = video();
    let song = AudioItem {
        id: "nhac".into(),
        asset: "song-1".into(),
        start_ms: 500,
        in_ms: 10_000,
        out_ms: 14_000,
        volume: 0.8,
        fade_in_ms: 1000,
        fade_out_ms: 1000,
    };
    ed.apply(&Command::AddAudio {
        item: song.clone(),
        index: None,
    })
    .unwrap();
    let a = ed.document().audio_item("nhac").unwrap();
    assert_eq!(a.level_at(400), 0.0);
    assert_eq!(a.level_at(1000), 0.4);
    assert_eq!(a.level_at(2500), 0.8);
    assert_eq!(a.level_at(4000), 0.4);
    // Ids are shared with layers and clips.
    assert!(ed
        .apply(&Command::AddAudio {
            item: AudioItem {
                id: "a".into(),
                ..song.clone()
            },
            index: None
        })
        .is_err());
    ed.apply(&Command::UpdateAudio {
        id: "nhac".into(),
        start_ms: Some(0),
        in_ms: None,
        out_ms: None,
        volume: Some(0.5),
        fade_in_ms: None,
        fade_out_ms: Some(0),
    })
    .unwrap();
    assert_eq!(ed.document().audio[0].volume, 0.5);
    // Fades longer than the sound are refused.
    assert!(ed
        .apply(&Command::UpdateAudio {
            id: "nhac".into(),
            start_ms: None,
            in_ms: None,
            out_ms: None,
            volume: None,
            fade_in_ms: Some(9000),
            fade_out_ms: None,
        })
        .is_err());

    let caps = srt::parse(
        "1\n00:00:00,500 --> 00:00:02,000\nXin chào\n\n2\n00:00:02,000 --> 00:00:04,000\nMua ngay",
    );
    ed.apply(&Command::SetCaptions {
        captions: caps.clone(),
    })
    .unwrap();
    assert_eq!(ed.document().caption_at(2100).unwrap().text, "Mua ngay");
    assert!(ed.document().caption_at(4500).is_none());
    ed.apply(&Command::UpdateCaption {
        id: "cap-2".into(),
        start_ms: None,
        end_ms: None,
        text: Some("Mua ngay hôm nay".into()),
    })
    .unwrap();
    ed.apply(&Command::SetCaptionStyle {
        style: Some(CaptionStyle {
            position: 0.5,
            ..CaptionStyle::default()
        }),
    })
    .unwrap();
    ed.apply(&Command::UpdateClip {
        id: "a".into(),
        in_ms: None,
        out_ms: None,
        volume: None,
        transition: None,
        fit: Some(ClipFit::Cover),
        speed: None,
        zoom: None,
        look: None,
        asset: None,
    })
    .unwrap();
    assert_eq!(ed.document().clips[0].fit, ClipFit::Cover);
    let json = ed.document().to_json_pretty();
    assert_eq!(&Document::from_json(&json).unwrap(), ed.document());
    for _ in 0..6 {
        ed.undo();
    }
    let d = ed.document();
    assert!(d.audio.is_empty() && d.captions.is_empty() && d.caption_style.is_none());
    assert_eq!(d.clips[0].fit, ClipFit::Contain);
}

#[test]
fn speed_changes_length_and_source_time() {
    let mut ed = video();
    ed.apply(&Command::UpdateClip {
        id: "a".into(),
        in_ms: None,
        out_ms: None,
        volume: None,
        transition: None,
        fit: None,
        speed: Some(2.0),
        zoom: Some(Some(ClipZoom::In)),
        look: None,
        asset: None,
    })
    .unwrap();
    let d = ed.document();
    // 3 s of source at twice the speed plays for 1.5 s.
    assert_eq!(d.timeline_ms(), 3500);
    assert_eq!(d.clip_at(1000).unwrap().source_ms, 3000);
    assert_eq!(d.clip_at(1600).unwrap().source_ms, 100);
    assert_eq!(ClipZoom::In.scale_at(0.5), 1.1);
    assert_eq!(ClipZoom::Out.scale_at(1.0), 1.0);
    let json = d.to_json_pretty();
    assert_eq!(&Document::from_json(&json).unwrap(), d);
    // Too slow is refused.
    assert!(ed
        .apply(&Command::UpdateClip {
            id: "a".into(),
            in_ms: None,
            out_ms: None,
            volume: None,
            transition: None,
            fit: None,
            speed: Some(0.1),
            zoom: None,
            look: None,
            asset: None,
        })
        .is_err());
    ed.undo();
    assert_eq!(ed.document().clips[0].speed, 1.0);
    assert_eq!(ed.document().clips[0].zoom, None);
}

#[test]
fn cutting_a_stretch_closes_the_gap() {
    let mut ed = video();
    let caps = srt::parse(
        "1\n00:00:00,500 --> 00:00:01,500\nMot\n\n2\n00:00:02,000 --> 00:00:02,800\nHai\n\n3\n00:00:03,500 --> 00:00:04,500\nBa",
    );
    ed.apply(&Command::SetCaptions { captions: caps }).unwrap();
    let before = ed.document().clone();
    // Cut 1.8 s .. 3.2 s: the end of clip a and the start of clip b.
    ed.apply(&Command::CutRange {
        start_ms: 1800,
        end_ms: 3200,
    })
    .unwrap();
    let d = ed.document();
    assert_eq!(d.timeline_ms(), 3600);
    assert_eq!(d.clips.len(), 2);
    assert_eq!((d.clips[0].in_ms, d.clips[0].out_ms), (1000, 2800));
    assert_eq!((d.clips[1].in_ms, d.clips[1].out_ms), (200, 2000));
    // The line inside the cut is gone; the later one moved up.
    let texts: Vec<_> = d.captions.iter().map(|c| c.text.as_str()).collect();
    assert_eq!(texts, ["Mot", "Ba"]);
    assert_eq!((d.captions[1].start_ms, d.captions[1].end_ms), (2100, 3100));
    // Cutting inside one clip splits it in two.
    ed.apply(&Command::CutRange {
        start_ms: 500,
        end_ms: 1000,
    })
    .unwrap();
    let d = ed.document();
    assert_eq!(d.clips.len(), 3);
    assert_eq!(d.timeline_ms(), 3100);
    assert_ne!(d.clips[0].id, d.clips[1].id);
    // The whole video cannot be cut.
    assert!(ed
        .apply(&Command::CutRange {
            start_ms: 0,
            end_ms: 9000,
        })
        .is_err());
    ed.undo();
    ed.undo();
    assert_eq!(ed.document(), &before);
}

#[test]
fn clip_look_round_trips_and_is_checked() {
    let mut ed = video();
    let look = ClipLook {
        adjust: Adjust {
            brightness: 0.1,
            saturation: -1.0,
            ..Adjust::default()
        },
        crop: Some(Crop::new(0.1, 0.0, 0.5, 1.0)),
        rotate: 90,
        flip: true,
        follow: vec![],
    };
    let update = |look| Command::UpdateClip {
        id: "a".into(),
        in_ms: None,
        out_ms: None,
        volume: None,
        transition: None,
        fit: None,
        speed: None,
        zoom: None,
        look: Some(look),
        asset: None,
    };
    ed.apply(&update(look.clone())).unwrap();
    let d = ed.document();
    assert_eq!(d.clips[0].look, look);
    assert_eq!(&Document::from_json(&d.to_json_pretty()).unwrap(), d);
    // Plain clips write no look at all.
    assert!(!serde_json::to_string(&d.clips[1]).unwrap().contains("look"));
    for bad in [
        ClipLook {
            rotate: 45,
            ..look.clone()
        },
        ClipLook {
            crop: Some(Crop::new(0.6, 0.0, 0.5, 1.0)),
            ..look.clone()
        },
        ClipLook {
            adjust: Adjust {
                contrast: 2.0,
                ..Adjust::default()
            },
            ..look.clone()
        },
        ClipLook {
            follow: vec![
                FollowPoint {
                    t: 500,
                    x: 0.5,
                    y: 0.5,
                },
                FollowPoint {
                    t: 100,
                    x: 0.5,
                    y: 0.5,
                },
            ],
            ..look.clone()
        },
    ] {
        assert!(ed.apply(&update(bad)).is_err());
    }
    ed.undo();
    assert!(ed.document().clips[0].look.is_plain());

    // A following crop moves its centre along the points and stays inside the picture.
    let follow = ClipLook {
        crop: Some(Crop::new(0.0, 0.0, 0.5, 1.0)),
        follow: vec![
            FollowPoint {
                t: 1000,
                x: 0.3,
                y: 0.5,
            },
            FollowPoint {
                t: 2000,
                x: 0.7,
                y: 0.5,
            },
            FollowPoint {
                t: 3000,
                x: 0.95,
                y: 0.5,
            },
        ],
        ..ClipLook::default()
    };
    let at = |t| follow.crop_at(t).unwrap().x;
    assert!((at(0) - 0.05).abs() < 1e-6);
    assert!((at(1500) - 0.25).abs() < 1e-6);
    assert!((at(3000) - 0.5).abs() < 1e-6);
    ed.apply(&update(follow)).unwrap();
}

#[test]
fn a_clip_can_take_another_file() {
    let mut ed = video();
    ed.apply(&Command::UpdateClip {
        id: "b".into(),
        in_ms: Some(0),
        out_ms: Some(1500),
        volume: None,
        transition: None,
        fit: None,
        speed: None,
        zoom: None,
        look: None,
        asset: Some("photo-1".into()),
    })
    .unwrap();
    assert_eq!(ed.document().clips[1].asset, "photo-1");
    assert_eq!(ed.document().timeline_ms(), 4500);
    ed.undo();
    assert_eq!(ed.document().clips[1].asset, "video-1");
    assert_eq!(ed.document().timeline_ms(), 5000);
}

#[test]
fn pans_stay_inside_the_frame_and_cut_outs_float() {
    for z in [
        ClipZoom::PanLeft,
        ClipZoom::PanRight,
        ClipZoom::PanUp,
        ClipZoom::PanDown,
    ] {
        let spare = (z.scale_at(0.5) - 1.0) / 2.0;
        for p in [0.0, 0.3, 1.0] {
            let (dx, dy) = z.offset_at(p);
            assert!(
                dx.abs() <= spare && dy.abs() <= spare,
                "{z:?} shows an edge at {p}"
            );
        }
        // It really moves.
        assert_ne!(z.offset_at(0.0), z.offset_at(1.0));
    }
    assert_eq!(ClipZoom::PanLeft.offset_at(0.0).0, 0.065);
    assert_eq!(ClipZoom::In.offset_at(0.7), (0.0, 0.0));

    let f = ClipFloat {
        asset: "sp".into(),
        x: 0.25,
        y: 0.25,
        w: 0.5,
        h: 0.4,
    };
    // Still camera: it only bobs, by at most 1.2 % of the frame.
    let (x0, y0, w0, _) = f.box_at(None, 0.0, 0.0);
    assert!((x0 - 0.25).abs() < 1e-5 && (y0 - 0.25).abs() < 1e-5 && (w0 - 0.5).abs() < 1e-5);
    let (_, y1, _, _) = f.box_at(None, 0.0, 600.0);
    assert!((y1 - 0.25 - 0.012).abs() < 1e-4);
    // With the camera moving in, it grows faster than the picture behind it (20 % → 30 %).
    let (_, _, w, _) = f.box_at(Some(ClipZoom::In), 1.0, 0.0);
    assert!((w - 0.65).abs() < 1e-4);

    let mut doc = Document::new(1080, 1920);
    let mut c = clip("a", 0, 2000);
    c.zoom = Some(ClipZoom::PanUp);
    c.float = Some(f);
    doc.clips.push(c);
    let json = doc.to_json_pretty();
    assert!(json.contains("\"pan_up\"") && json.contains("\"float\""));
    assert_eq!(Document::from_json(&json).unwrap(), doc);
}
