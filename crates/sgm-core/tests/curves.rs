use sgm_core::*;

#[test]
fn straight_line_changes_nothing() {
    assert!(curve_lut(&[]).is_none());
    assert!(curve_lut(&[[0.0, 0.0], [1.0, 1.0]]).is_none());
    assert!(curve_lut(&[[0.0, 0.0], [0.5, 0.5], [1.0, 1.0]]).is_none());
    let c = Curves {
        rgb: vec![[0.0, 0.0], [1.0, 1.0]],
        ..Default::default()
    };
    assert!(c.is_neutral());
    assert!(c.luts().is_none());
}

#[test]
fn s_curve_is_smooth_and_never_overshoots() {
    let lut = curve_lut(&[[0.0, 0.0], [0.25, 0.15], [0.75, 0.85], [1.0, 1.0]]).unwrap();
    assert_eq!(lut[0], 0);
    assert_eq!(lut[255], 255);
    assert!(lut[64] < 64, "shadows get darker");
    assert!(lut[191] > 191, "highlights get lighter");
    assert!(
        lut.windows(2).all(|w| w[1] >= w[0]),
        "rising points give a rising curve"
    );
}

#[test]
fn flat_outside_the_points_and_channels_fold_in() {
    // Lifting the black point: nothing gets darker than 0.2.
    let lut = curve_lut(&[[0.0, 0.2], [1.0, 1.0]]).unwrap();
    assert_eq!(lut[0], 51);
    let c = Curves {
        rgb: vec![[0.0, 0.0], [0.5, 0.75], [1.0, 1.0]],
        red: vec![[0.0, 0.0], [1.0, 0.5]],
        ..Default::default()
    };
    let [r, g, b] = c.luts().unwrap();
    assert_eq!(g, b);
    assert!(g[128] > 128);
    // Red goes through the all-colours curve, then is halved.
    assert_eq!(r[128], ((g[128] as f32 / 2.0) + 0.5) as u8);
}

#[test]
fn bad_points_are_refused() {
    let bad = |pts: Vec<[f32; 2]>| {
        Curves {
            blue: pts,
            ..Default::default()
        }
        .validate()
        .is_err()
    };
    assert!(bad(vec![[0.0, 0.0], [1.2, 1.0]]));
    assert!(bad(vec![[0.5, 0.0], [0.5, 1.0]]));
    assert!(bad(vec![[0.0, 0.0], [f32::NAN, 1.0]]));
    assert!(bad((0..17).map(|i| [i as f32 / 16.0, 0.5]).collect()));
    assert!(!bad(vec![[0.0, 0.1], [1.0, 0.9]]));
}

#[test]
fn curves_round_trip_and_stay_out_of_json_when_unused() {
    let mut img = Image::new("photo");
    let plain = serde_json::to_string(&img).unwrap();
    assert!(!plain.contains("curves"));
    img.curves.rgb = vec![[0.0, 0.0], [0.5, 0.6], [1.0, 1.0]];
    let json = serde_json::to_string(&img).unwrap();
    assert!(json.contains("\"curves\":{\"rgb\""));
    assert_eq!(serde_json::from_str::<Image>(&json).unwrap(), img);
}
