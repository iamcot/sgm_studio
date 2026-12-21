//! Command-line tool for SGM Studio documents.
//!
//!   sgm render <doc.json> -o out.png|.jpg|.pdf [--scale 1.0] [--asset id=file.png]...
//!   sgm apply  <doc.json> <commands.json> -o out.json
//!   sgm remove-bg <photo.png> -o out.png
//!
//! `apply` runs the same commands the app and the AI assistant send, so it doubles as a test
//! harness and as the first step towards the MCP server.

use sgm_core::{parse_commands, Document, Editor};
use sgm_render::Renderer;
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

const USAGE: &str = "usage:
  sgm render <doc.json> -o out.png|.jpg|.pdf [--scale 1.0] [--asset id=file.png]...
  sgm apply  <doc.json> <commands.json> -o out.json
  sgm remove-bg <photo.png> -o out.png";

const BG_MODEL: &[u8] = include_bytes!("../../../assets/models/u2netp.onnx");

fn run(args: Vec<String>) -> Result<(), String> {
    let mut it = args.into_iter();
    let cmd = it.next().ok_or(USAGE)?;
    let mut positional = Vec::new();
    let mut out: Option<PathBuf> = None;
    let mut scale = 1.0f32;
    let mut assets = Vec::new();
    while let Some(a) = it.next() {
        match a.as_str() {
            "-o" | "--out" => out = Some(it.next().ok_or("-o needs a path")?.into()),
            "--scale" => {
                scale = it
                    .next()
                    .ok_or("--scale needs a number")?
                    .parse()
                    .map_err(|_| "--scale needs a number")?
            }
            "--asset" => {
                let spec = it.next().ok_or("--asset needs id=file.png")?;
                let (id, path) = spec.split_once('=').ok_or("--asset needs id=file.png")?;
                assets.push((id.to_string(), PathBuf::from(path)));
            }
            "-h" | "--help" => return Err(USAGE.into()),
            _ => positional.push(a),
        }
    }
    let read = |p: &str| std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}"));
    let out = out.ok_or("missing -o <output>")?;

    match cmd.as_str() {
        "render" => {
            let [doc_path] = positional.as_slice() else {
                return Err(USAGE.into());
            };
            let doc = Document::from_json(&read(doc_path)?).map_err(|e| e.to_string())?;
            let mut renderer = Renderer::new();
            for (id, path) in assets {
                let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
                renderer
                    .add_png_asset(&id, &bytes)
                    .map_err(|e| e.to_string())?;
            }
            // The output's extension picks the format: .png, .jpg or .pdf.
            let ext = out
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("png")
                .to_ascii_lowercase();
            let format = sgm_render::export::Format::parse(&ext)
                .ok_or_else(|| format!("unknown output format .{ext} (use .png, .jpg or .pdf)"))?;
            let bytes = renderer
                .export(&doc, format, scale)
                .map_err(|e| e.to_string())?;
            std::fs::write(&out, bytes).map_err(|e| format!("{}: {e}", out.display()))?;
            println!("wrote {}", out.display());
            Ok(())
        }
        "apply" => {
            let [doc_path, cmd_path] = positional.as_slice() else {
                return Err(USAGE.into());
            };
            let doc = Document::from_json(&read(doc_path)?).map_err(|e| e.to_string())?;
            let command = parse_commands(&read(cmd_path)?).map_err(|e| e.to_string())?;
            let mut editor = Editor::new(doc);
            editor.apply(&command).map_err(|e| e.to_string())?;
            std::fs::write(&out, editor.document().to_json_pretty())
                .map_err(|e| format!("{}: {e}", out.display()))?;
            println!("wrote {}", out.display());
            Ok(())
        }
        "remove-bg" => {
            let [photo] = positional.as_slice() else {
                return Err(USAGE.into());
            };
            let png = std::fs::read(photo).map_err(|e| format!("{photo}: {e}"))?;
            let mut store = Renderer::new();
            store
                .add_png_asset("photo", &png)
                .map_err(|e| e.to_string())?;
            let (w, h, rgba) = store.asset_rgba("photo").expect("just added");
            let remover =
                sgm_ai::BackgroundRemover::from_onnx(BG_MODEL).map_err(|e| e.to_string())?;
            let cut = remover.remove(w, h, &rgba).map_err(|e| e.to_string())?;
            store
                .add_rgba_asset("cut", w, h, &cut)
                .map_err(|e| e.to_string())?;
            let out_png = store.asset_png("cut").ok_or("could not encode PNG")?;
            std::fs::write(&out, out_png).map_err(|e| format!("{}: {e}", out.display()))?;
            println!("wrote {}", out.display());
            Ok(())
        }
        _ => Err(USAGE.into()),
    }
}
