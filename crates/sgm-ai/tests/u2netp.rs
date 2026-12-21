//! Runs the bundled u2netp model on a synthetic product photo: a toy car on a busy
//! background. The car must stay, the background must go.

use sgm_ai::BackgroundRemover;

const MODEL: &[u8] = include_bytes!("../../../assets/models/u2netp.onnx");

fn photo() -> (u32, u32, Vec<u8>) {
    let (w, h) = (640u32, 480u32);
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            // Busy, low-contrast background: wood-like stripes.
            let stripe = (((x as f32 * 0.05).sin() + (y as f32 * 0.013).cos()) * 12.0) as i32;
            let mut px = [
                (196 + stripe) as u8,
                (170 + stripe) as u8,
                (130 + stripe) as u8,
                255,
            ];
            // A red car body with dark wheels in the middle.
            let (cx, cy) = (x as i32 - 320, y as i32 - 250);
            let body = cx.abs() < 170 && cy > -40 && cy < 50;
            let roof = cx.abs() < 90 && cy > -110 && cy <= -40;
            let wheel = |wx: i32| (cx - wx).pow(2) + (cy - 60).pow(2) < 45 * 45;
            if body || roof {
                px = [220, 38, 38, 255];
            }
            if roof && cx.abs() < 70 && cy > -95 && cy < -50 {
                px = [180, 210, 250, 255];
            }
            if wheel(-100) || wheel(100) {
                px = [25, 25, 30, 255];
            }
            rgba.extend_from_slice(&px);
        }
    }
    (w, h, rgba)
}

#[test]
fn keeps_the_car_and_drops_the_wood() {
    let remover = BackgroundRemover::from_onnx(MODEL).expect("model loads");
    let (w, h, rgba) = photo();
    let mask = remover.mask(w, h, &rgba).expect("model runs");
    let at = |x: u32, y: u32| mask[(y * w + x) as usize];

    let car = [(320, 250), (250, 260), (390, 230), (220, 310), (420, 310)];
    let wood = [
        (20, 20),
        (620, 20),
        (20, 460),
        (620, 460),
        (40, 240),
        (600, 240),
    ];
    let car_avg = car.iter().map(|&(x, y)| at(x, y) as u32).sum::<u32>() / car.len() as u32;
    let wood_avg = wood.iter().map(|&(x, y)| at(x, y) as u32).sum::<u32>() / wood.len() as u32;
    println!("car alpha {car_avg}, background alpha {wood_avg}");
    assert!(car_avg > 180, "car should be kept, alpha {car_avg}");
    assert!(
        wood_avg < 40,
        "background should be removed, alpha {wood_avg}"
    );

    let cut = remover.remove(w, h, &rgba).unwrap();
    assert_eq!(cut.len(), rgba.len());
    assert_eq!(cut[(250 * w as usize + 320) * 4], 220, "colour is kept");
}
