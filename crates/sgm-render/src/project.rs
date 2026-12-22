//! SGM Studio project files (`.sgm`): a zip holding the document JSON and every image it uses
//! as PNG, so a project opens the same on any computer.
//!
//! ```text
//! project.sgm
//!   meta.json       { "format": 1, "app": "SGM Studio", "assets": { "<id>": "assets/0.png" } }
//!   document.json   the document, exactly as the editor stores it
//!   assets/0.png    one PNG per image used by a layer
//!   media/0.mp4     one file per video the clips use, byte for byte as it was added
//! ```

use crate::Renderer;
use serde::{Deserialize, Serialize};
use sgm_core::{Content, Document};
use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};

pub const PROJECT_FORMAT: u32 = 1;
/// Limits that keep a damaged or hostile file from using up memory.
const MAX_ENTRY_BYTES: u64 = 256 * 1024 * 1024;
/// Videos may be bigger than images, but still have to fit in a WebAssembly memory.
const MAX_MEDIA_BYTES: u64 = 1536 * 1024 * 1024;
const MAX_ENTRIES: usize = 2000;

#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    #[error("this is not an SGM Studio project: {0}")]
    NotAProject(String),
    #[error("the project was saved by a newer SGM Studio (format {0})")]
    TooNew(u32),
    #[error("the project document is invalid: {0}")]
    BadDocument(String),
    #[error("image {0:?} in the project is damaged: {1}")]
    BadAsset(String, String),
    #[error("could not write the project: {0}")]
    Write(String),
}

#[derive(Serialize, Deserialize)]
struct Meta {
    format: u32,
    #[serde(default)]
    app: String,
    /// Asset id to path inside the zip.
    #[serde(default)]
    assets: BTreeMap<String, String>,
    /// Video id to its file inside the zip and the name it had when added.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    media: BTreeMap<String, MediaEntry>,
}

#[derive(Serialize, Deserialize)]
struct MediaEntry {
    path: String,
    name: String,
}

/// A video file kept inside a project.
#[derive(Clone, Debug, PartialEq)]
pub struct Media {
    pub id: String,
    /// The file's name when it was added, such as `quay-1.mp4`.
    pub name: String,
    pub bytes: Vec<u8>,
}

/// Asset ids that layers of `doc` refer to.
pub fn used_assets(doc: &Document) -> Vec<String> {
    let mut ids: Vec<String> = doc
        .layers
        .iter()
        .filter_map(|l| match &l.content {
            Content::Image(i) => Some(i.asset.clone()),
            _ => None,
        })
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

/// Writes `doc` and the images it uses into `.sgm` bytes. Images the renderer doesn't have are
/// skipped (they show as a grey placeholder, as they do now).
pub fn save(doc: &Document, renderer: &Renderer) -> Result<Vec<u8>, ProjectError> {
    save_with_media(doc, renderer, &[])
}

/// Like `save`, and also keeps the video files that clips of `doc` use. Files no clip uses
/// are left out.
pub fn save_with_media(
    doc: &Document,
    renderer: &Renderer,
    media: &[Media],
) -> Result<Vec<u8>, ProjectError> {
    let w = |e: zip::result::ZipError| ProjectError::Write(e.to_string());
    let io = |e: std::io::Error| ProjectError::Write(e.to_string());
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let deflate = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    // PNGs are already compressed.
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

    let mut meta = Meta {
        format: PROJECT_FORMAT,
        app: "SGM Studio".into(),
        assets: BTreeMap::new(),
        media: BTreeMap::new(),
    };
    // Keep the photo each cut-out came from, so the restore brush still works after reopening.
    let mut ids = used_assets(doc);
    let originals: Vec<String> = ids
        .iter()
        .filter_map(|id| crate::brush::original_of(id))
        .filter(|o| renderer.has_asset(o))
        .map(str::to_owned)
        .collect();
    ids.extend(originals);
    ids.sort();
    ids.dedup();
    for (n, id) in ids.into_iter().enumerate() {
        let Some(png) = renderer.asset_png(&id) else {
            continue;
        };
        let path = format!("assets/{n}.png");
        zip.start_file(path.as_str(), stored).map_err(w)?;
        zip.write_all(&png).map_err(io)?;
        meta.assets.insert(id, path);
    }
    let mut n = 0;
    for m in media {
        let used = doc
            .clips
            .iter()
            .any(|c| c.asset == m.id || c.float.as_ref().is_some_and(|f| f.asset == m.id))
            || doc.audio.iter().any(|a| a.asset == m.id);
        if !used || meta.media.contains_key(&m.id) {
            continue;
        }
        // Keep the extension so the file still opens on its own after unzipping.
        let ext = m
            .name
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .filter(|e| {
                !e.is_empty() && e.len() <= 5 && e.chars().all(|c| c.is_ascii_alphanumeric())
            })
            .unwrap_or_else(|| "bin".into());
        let path = format!("media/{n}.{ext}");
        n += 1;
        zip.start_file(
            path.as_str(),
            stored.large_file(m.bytes.len() as u64 >= 0xFFFF_FFFF),
        )
        .map_err(w)?;
        zip.write_all(&m.bytes).map_err(io)?;
        meta.media.insert(
            m.id.clone(),
            MediaEntry {
                path,
                name: m.name.clone(),
            },
        );
    }
    zip.start_file("document.json", deflate).map_err(w)?;
    zip.write_all(doc.to_json_pretty().as_bytes()).map_err(io)?;
    zip.start_file("meta.json", deflate).map_err(w)?;
    zip.write_all(&serde_json::to_vec_pretty(&meta).expect("meta serialises"))
        .map_err(io)?;
    Ok(zip.finish().map_err(w)?.into_inner())
}

/// A project read from `.sgm` bytes.
pub struct Project {
    pub document: Document,
    /// Asset id and PNG bytes.
    pub assets: Vec<(String, Vec<u8>)>,
    /// The video files of the clips.
    pub media: Vec<Media>,
}

impl Project {
    /// Loads every image into `renderer`.
    pub fn load_assets_into(&self, renderer: &mut Renderer) -> Result<(), ProjectError> {
        for (id, png) in &self.assets {
            renderer
                .add_png_asset(id, png)
                .map_err(|e| ProjectError::BadAsset(id.clone(), e.to_string()))?;
        }
        Ok(())
    }
}

pub fn open(bytes: &[u8]) -> Result<Project, ProjectError> {
    let bad = |e: &dyn std::fmt::Display| ProjectError::NotAProject(e.to_string());
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| bad(&e))?;
    if zip.len() > MAX_ENTRIES {
        return Err(bad(&"too many files inside"));
    }
    let mut read_up_to = |name: &str, max: u64| -> Result<Vec<u8>, ProjectError> {
        let file = zip
            .by_name(name)
            .map_err(|_| bad(&format!("{name} is missing")))?;
        if file.size() > max {
            return Err(bad(&format!("{name} is too large")));
        }
        let mut out = Vec::with_capacity(file.size() as usize);
        file.take(max).read_to_end(&mut out).map_err(|e| bad(&e))?;
        Ok(out)
    };
    let mut read = |name: &str| read_up_to(name, MAX_ENTRY_BYTES);
    let meta: Meta = serde_json::from_slice(&read("meta.json")?).map_err(|e| bad(&e))?;
    if meta.format > PROJECT_FORMAT {
        return Err(ProjectError::TooNew(meta.format));
    }
    let json = String::from_utf8(read("document.json")?).map_err(|e| bad(&e))?;
    let document =
        Document::from_json(&json).map_err(|e| ProjectError::BadDocument(e.to_string()))?;
    let mut assets = Vec::new();
    for (id, path) in &meta.assets {
        assets.push((id.clone(), read(path)?));
    }
    let mut media = Vec::new();
    for (id, entry) in &meta.media {
        media.push(Media {
            id: id.clone(),
            name: entry.name.clone(),
            bytes: read_up_to(&entry.path, MAX_MEDIA_BYTES)?,
        });
    }
    Ok(Project {
        document,
        assets,
        media,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sgm_core::{Frame, Image, Layer};

    #[test]
    fn round_trip_keeps_document_and_images() {
        let mut r = Renderer::new();
        let rgba: Vec<u8> = (0..16 * 8)
            .flat_map(|i| [i as u8, 255 - i as u8, 7, 255])
            .collect();
        r.add_rgba_asset("ảnh 1/../x", 16, 8, &rgba).unwrap();
        r.add_rgba_asset("unused", 1, 1, &[0, 0, 0, 255]).unwrap();
        let mut doc = Document::new(300, 200);
        doc.layers.push(Layer::new(
            "pic",
            Frame::new(0.0, 0.0, 100.0, 50.0),
            Content::Image(Image::new("ảnh 1/../x")),
        ));
        let bytes = save(&doc, &r).unwrap();

        let project = open(&bytes).unwrap();
        assert_eq!(project.document, doc);
        assert_eq!(project.assets.len(), 1, "only used images are saved");
        let mut r2 = Renderer::new();
        project.load_assets_into(&mut r2).unwrap();
        assert_eq!(r2.asset_rgba("ảnh 1/../x").unwrap().2, rgba);
        assert_eq!(
            r.render_png(&doc, 1.0).unwrap(),
            r2.render_png(&doc, 1.0).unwrap(),
            "reopened project renders the same"
        );
    }

    #[test]
    fn round_trip_keeps_videos_the_clips_use() {
        let r = Renderer::new();
        let mut doc = Document::new(1080, 1920);
        doc.clips.push(sgm_core::Clip {
            id: "clip-1".into(),
            asset: "vid-1".into(),
            in_ms: 0,
            out_ms: 2000,
            volume: 1.0,
            transition: None,
            fit: Default::default(),
            speed: 1.0,
            zoom: None,
            float: None,
            look: Default::default(),
        });
        let media = [
            Media {
                id: "vid-1".into(),
                name: "Quay ở biển.MP4".into(),
                bytes: vec![1, 2, 3, 4],
            },
            Media {
                id: "unused".into(),
                name: "x.mov".into(),
                bytes: vec![9],
            },
        ];
        let bytes = save_with_media(&doc, &r, &media).unwrap();
        let project = open(&bytes).unwrap();
        assert_eq!(project.document, doc);
        assert_eq!(project.media, vec![media[0].clone()]);
        // Projects without videos still open, with none.
        let still = open(&save(&Document::new(10, 10), &r).unwrap()).unwrap();
        assert!(still.media.is_empty());
    }

    #[test]
    fn rejects_other_files() {
        assert!(matches!(
            open(b"not a zip"),
            Err(ProjectError::NotAProject(_))
        ));
    }
}
