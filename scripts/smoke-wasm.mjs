// Loads the WebAssembly build in Node and runs the same flow the web app uses:
// open the sample banner, apply the AI-style edit, undo, redo, render a PNG.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "apps", "web", "src", "wasm");
const { default: init, Studio } = await import(join(pkg, "sgm_wasm.js"));
await init({ module_or_path: readFileSync(join(pkg, "sgm_wasm_bg.wasm")) });

const studio = new Studio(readFileSync(join(root, "examples", "banner-sale.json"), "utf8"));
studio.addPngAsset("product", readFileSync(join(root, "examples", "product-car.png")));
const before = studio.documentJson();

studio.apply(readFileSync(join(root, "examples", "ai-edit.json"), "utf8"));
assert.match(studio.documentJson(), /SALE CUỐI/);
assert.equal(studio.hitTest(150, 720), "price");

assert.ok(studio.undo());
assert.equal(studio.documentJson(), before);
assert.ok(studio.redo());

assert.throws(() => studio.apply('{"op":"remove_layer","id":"khong-co"}'), /no layer/);

const rgba = studio.renderRgba(0.5);
assert.equal(rgba.length, 540 * 540 * 4);
const png = studio.renderPng(1);
assert.deepEqual([...png.slice(1, 4)], [0x50, 0x4e, 0x47]); // "PNG"
// Slider drags: many changes with one merge key are one undo step.
const id = studio.nextId("pic");
studio.apply(JSON.stringify({ op: "add_layer", layer: { id, frame: { x: 0, y: 0, w: 300, h: 300 }, type: "image", asset: "product" } }));
const withPic = studio.documentJson();
for (const b of [0.1, 0.2, 0.3]) {
  studio.applyMerging(
    JSON.stringify({ op: "update_layer", id, patch: { content: { type: "image", asset: "product", adjust: { brightness: b }, mask: "heart", border: { color: "#FFFFFF", width: 6 } } } }),
    "adjust:brightness",
  );
}
studio.endMerge();
assert.match(studio.documentJson(), /"brightness": 0\.3/);
assert.ok(studio.undo());
assert.equal(studio.documentJson(), withPic);
assert.ok(studio.redo());

// Every built-in sticker is valid for the core and draws.
const { STICKERS } = await import("../apps/web/src/stickers.ts");
studio.apply(JSON.stringify(STICKERS.map((st, i) => ({
  op: "add_layer",
  layer: { id: `st-${st.id}`, frame: { x: (i % 6) * 100, y: Math.floor(i / 6) * 100, w: 90, h: 90 }, ...st.content },
}))));
studio.apply(JSON.stringify({ op: "update_layer", id: "st-heart", patch: { color: "#123456" } }));
assert.match(studio.documentJson(), /#123456/);
assert.ok(studio.undo());
assert.ok(!/#123456/.test(studio.documentJson()));
assert.throws(() => studio.apply(JSON.stringify({ op: "add_layer", layer: { id: "bad", frame: { x: 0, y: 0, w: 9, h: 9 }, type: "vector", view_box: [10, 10], paths: [{ d: "M0 0 A1 1 0 0 1 5 5", fill: "#000000" }] } })), /arcs/);

// Edge brush: erase a stroke across the product photo, then restore part of it.
const pic = JSON.parse(studio.documentJson()).layers.find((l) => l.id === id);
assert.ok(!studio.canRestore(pic.asset));
const erased = studio.brushLayer(id, new Float32Array([20, 150, 280, 150]), 30, 1, "erase");
assert.equal(erased, "product-nobg");
assert.ok(studio.canRestore(erased));
studio.apply(JSON.stringify({ op: "update_layer", id, patch: { content: { ...pic, asset: erased, id: undefined, frame: undefined } } }));
const restored = studio.brushLayer(id, new Float32Array([150, 150]), 20, 1, "restore");
assert.equal(restored, "product-nobg-2");
assert.throws(() => studio.brushLayer(id, new Float32Array([1, 1]), 5, 1, "paint"), /unknown brush mode/);

// Export formats and canvas resizing.
const jpg = studio.exportFile("jpg", 1);
assert.deepEqual([...jpg.slice(0, 3)], [0xff, 0xd8, 0xff]);
const pdf = studio.exportFile("pdf", 2);
assert.equal(new TextDecoder().decode(pdf.slice(0, 8)), "%PDF-1.4");
const zipped = studio.exportSizes("[[1080,1080],[1080,1920]]", "jpg");
assert.deepEqual([...zipped.slice(0, 2)], [0x50, 0x4b]);
assert.throws(() => studio.exportFile("gif", 1), /unknown format/);
const beforeFit = studio.documentJson();
studio.apply(studio.fitCommand(1080, 1920));
assert.equal(studio.height(), 1920);
assert.ok(studio.undo());
assert.equal(studio.documentJson(), beforeFit);

// Every template builds a valid document and renders, with and without the product photo.
const { TEMPLATES, buildTemplate } = await import("../apps/web/src/templates.ts");
const { DEFAULT_BRAND } = await import("../apps/web/src/brand.ts");
for (const t of TEMPLATES) {
  for (const hasProduct of [true, false]) {
    const d = buildTemplate(t.id, { ...DEFAULT_BRAND, heading: "Nunito", body: "Playfair Display" }, hasProduct, false);
    const s = new Studio(JSON.stringify(d));
    if (hasProduct) s.addPngAsset("product", readFileSync(join(root, "examples", "product-car.png")));
    assert.ok(s.renderPng(0.2).length > 1000, t.id);
    s.free();
  }
}

// Save to a .sgm project and open it again: same document, same pixels.
const project = studio.saveProject();
assert.deepEqual([...project.slice(0, 2)], [0x50, 0x4b]); // zip
const reopened = Studio.fromProject(project);
assert.equal(reopened.documentJson(), studio.documentJson());
// The cut-out and the photo it came from are both kept, so restoring still works later.
assert.deepEqual(reopened.assetIds(), ["product", "product-nobg"]);
assert.deepEqual(reopened.renderPng(0.5), studio.renderPng(0.5));
assert.throws(() => Studio.fromProject(new Uint8Array([1, 2, 3])));

const out = process.argv[2];
if (out) writeFileSync(out, png);
console.log(`wasm smoke test passed (${png.length} byte PNG)`);

// Tone curves: the core draws the same curve the editor shows, and refuses bad points.
{
  const { curveAt, CURVE_PRESETS } = await import("../apps/web/src/toneCurves.ts");
  const g = new Studio(JSON.stringify({ width: 4, height: 4, background: "#FFFFFF", layers: [] }));
  g.addRgbaAsset("grey", 1, 1, new Uint8Array([100, 100, 100, 255]));
  for (const preset of CURVE_PRESETS) {
    g.apply(JSON.stringify({ op: "add_layer", layer: { id: "g", frame: { x: 0, y: 0, w: 4, h: 4 }, type: "image", asset: "grey", fit: "fill", curves: preset.curves } }));
    const px = g.renderRgba(1).slice(0, 3);
    const all = (ch) => curveAt(preset.curves[ch] ?? [], curveAt(preset.curves.rgb ?? [], 100 / 255));
    const want = ["red", "green", "blue"].map((ch) => Math.round(all(ch) * 255));
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(px[i] - want[i]) <= 1, `${preset.label}: ${[...px]} vs ${want}`);
    g.apply('{"op":"remove_layer","id":"g"}');
  }
  assert.throws(
    () => g.apply(JSON.stringify({ op: "add_layer", layer: { id: "b", frame: { x: 0, y: 0, w: 4, h: 4 }, type: "image", asset: "grey", curves: { rgb: [[0.5, 0], [0.4, 1]] } } })),
    /rise/,
  );
  g.free();
  console.log("tone curves match the editor");
}

// Video timeline: clips play one after another, cuts and moves undo, layers show only in their time.
{
  const v = new Studio(JSON.stringify({ width: 90, height: 160, background: "#000000", layers: [] }));
  v.addRgbaAsset("still", 1, 1, new Uint8Array([0, 0, 0, 255]));
  const clip = (id, out_ms) => JSON.stringify({ op: "add_clip", clip: { id, asset: "still", in_ms: 0, out_ms } });
  v.apply(clip("clip-1", 4000));
  v.apply(clip(v.nextClipId("clip"), 3000));
  assert.equal(v.timelineMs(), 7000);
  assert.deepEqual([...v.clipAt(5000)], [1, 4000, 1000]);
  v.apply('{"op":"split_clip","id":"clip-1","at_ms":1500,"new_id":"clip-3"}');
  const ids = () => JSON.parse(v.documentJson()).clips.map((c) => c.id).join(",");
  assert.equal(ids(), "clip-1,clip-3,clip-2");
  assert.equal(v.timelineMs(), 7000);
  v.apply('{"op":"move_clip","id":"clip-2","index":0}');
  assert.equal(ids(), "clip-2,clip-1,clip-3");
  v.undo();
  v.undo();
  assert.equal(ids(), "clip-1,clip-2");
  assert.throws(() => v.apply('{"op":"update_clip","id":"clip-1","out_ms":10}'));

  v.apply(JSON.stringify({ op: "add_layer", layer: { id: "title", frame: { x: 0, y: 0, w: 90, h: 40 }, type: "shape", shape: "rect", fill: "#FFFFFF", time: { start_ms: 2000, end_ms: 3000 } } }));
  assert.deepEqual(v.layersAt(1000), []);
  assert.deepEqual(v.layersAt(2500), ["title"]);
  assert.equal(v.hitTestAt(10, 10, 2500), "title");
  assert.equal(v.hitTestAt(10, 10, 3000), undefined);
  const shown = v.renderOverlayRgba(1, 2500);
  const hidden = v.renderOverlayRgba(1, 1000);
  assert.deepEqual([...shown.slice(0, 4)], [255, 255, 255, 255]);
  assert.equal(hidden[3], 0); // see-through, the video shows below
  v.apply('{"op":"update_layer","id":"title","patch":{"time":null}}');
  assert.deepEqual(v.layersAt(6000), ["title"]);

  // Animations change the overlay key while they play, and only then.
  v.apply('{"op":"update_layer","id":"title","patch":{"anim_in":{"kind":"pop","duration_ms":1000}}}');
  assert.notEqual(v.overlayKey(200), v.overlayKey(400));
  assert.equal(v.overlayKey(2000), v.overlayKey(3000));
  // A transition sits on the cut and keeps the length.
  v.apply('{"op":"update_clip","id":"clip-2","transition":{"kind":"wipe","duration_ms":1000}}');
  assert.equal(v.timelineMs(), 7000);
  assert.deepEqual(JSON.parse(v.transitionAt(4200)), { index: 1, kind: "wipe", start_ms: 3500, end_ms: 4500 });
  assert.equal(v.transitionAt(5000), undefined);

  // A saved video project carries the video files of its clips, and nothing else.
  v.stageMedia("still", "quay.mp4", new Uint8Array([1, 2, 3]));
  v.stageMedia("other", "x.mp4", new Uint8Array([9]));
  const saved = v.saveProject();
  const back = Studio.fromProject(saved);
  assert.equal(back.documentJson(), v.documentJson());
  assert.deepEqual(back.openedMediaIds(), ["still"]);
  assert.equal(back.openedMediaName("still"), "quay.mp4");
  assert.deepEqual([...back.takeOpenedMedia("still")], [1, 2, 3]);
  assert.equal(back.takeOpenedMedia("still"), undefined);
  back.free();

  // Music, subtitles and a clip that fills the frame, all kept in the project.
  v.apply(JSON.stringify({ op: "add_audio", item: { id: "nhac-1", asset: "song", start_ms: 0, in_ms: 0, out_ms: 5000, fade_out_ms: 1000 } }));
  const caps = JSON.parse(Studio.captionsFromSrt("1\n00:00:01,000 --> 00:00:02,000\nXin chào\n"));
  assert.equal(caps[0].text, "Xin chào");
  v.apply(JSON.stringify({ op: "set_captions", captions: caps }));
  assert.match(v.captionsSrt(), /00:00:01,000 --> 00:00:02,000\nXin chào/);
  assert.ok(v.overlayKey(1500).includes("cap:"));
  v.apply('{"op":"update_clip","id":"clip-1","fit":"cover"}');
  v.stageMedia("still", "quay.mp4", new Uint8Array([1]));
  v.stageMedia("song", "bai-hat.mp3", new Uint8Array([7, 7]));
  const withMusic = Studio.fromProject(v.saveProject());
  assert.deepEqual(withMusic.openedMediaIds().sort(), ["song", "still"]);
  assert.equal(withMusic.documentJson(), v.documentJson());
  withMusic.free();

  // Speed, slow zoom, a photo clip, and cutting a stretch out (one undo puts it back).
  const before = v.timelineMs();
  v.apply('{"op":"update_clip","id":"clip-1","speed":2,"zoom":"in"}');
  assert.equal(v.timelineMs(), before - 2000);
  v.apply(JSON.stringify({ op: "add_clip", clip: { id: "photo-1", asset: "pic", in_ms: 0, out_ms: 3000, zoom: "out" } }));
  v.stageMedia("pic", "anh.png", new Uint8Array([5]));
  const withPhoto = Studio.fromProject(v.saveProject());
  assert.equal(withPhoto.openedMediaName("pic"), "anh.png");
  assert.equal(withPhoto.documentJson(), v.documentJson());
  withPhoto.free();
  const long = v.timelineMs();
  v.apply('{"op":"cut_range","start_ms":500,"end_ms":1500}');
  assert.equal(v.timelineMs(), long - 1000);
  v.undo();
  assert.equal(v.timelineMs(), long);
  // A clip's look (colour, crop, turn, mirror) is kept, and a bad one is refused.
  v.apply(JSON.stringify({ op: "update_clip", id: "clip-1", look: { adjust: { saturation: -1 }, crop: { x: 0.2, y: 0, w: 0.5, h: 1 }, rotate: 90, flip: true } }));
  assert.equal(JSON.parse(v.documentJson()).clips.find((c) => c.id === "clip-1").look.rotate, 90);
  assert.throws(() => v.apply('{"op":"update_clip","id":"clip-1","look":{"rotate":45}}'));
  v.apply(JSON.stringify({ op: "update_clip", id: "clip-1", look: { crop: { x: 0, y: 0, w: 0.5, h: 1 }, follow: [{ t: 0, x: 0.2, y: 0.5 }, { t: 1000, x: 0.8, y: 0.5 }] } }));
  assert.equal(JSON.parse(v.documentJson()).clips.find((c) => c.id === "clip-1").look.follow.length, 2);
  assert.throws(() => v.apply('{"op":"update_clip","id":"clip-1","look":{"follow":[{"t":5,"x":0.5,"y":0.5},{"t":1,"x":0.5,"y":0.5}]}}'));
  v.free();

  // Every video template is a valid edit: it replaces a busy video in one step, and undo brings it back.
  const { VIDEO_TEMPLATES, templateCommands, templateMs } = await import("../apps/web/src/videoTemplates.ts");
  for (const t of VIDEO_TEMPLATES) {
    const tv = new Studio(JSON.stringify({ width: 1080, height: 1920, background: "#000000", layers: [] }));
    tv.apply(JSON.stringify({ op: "add_clip", clip: { id: "old", asset: "x", in_ms: 0, out_ms: 3000 } }));
    tv.apply(JSON.stringify({ op: "add_layer", layer: { id: "old-text", frame: { x: 0, y: 0, w: 100, h: 40 }, type: "text", text: "Cũ", font_size: 40, color: "#FFFFFF" } }));
    const before = tv.documentJson();
    const d = JSON.parse(before);
    tv.apply(JSON.stringify({ op: "batch", commands: templateCommands(t, { clips: d.clips.map((c) => c.id), audio: [], layers: d.layers.map((l) => l.id) }, { width: 1080, height: 1920 }) }));
    assert.equal(tv.timelineMs(), templateMs(t), t.name);
    assert.equal(JSON.parse(tv.documentJson()).clips.length, t.scenes.length);
    tv.renderOverlayRgba(0.1, 1000);
    tv.undo();
    assert.equal(tv.documentJson(), before);
    tv.free();
  }

  console.log("video timeline works");

  // A sales video from product photos: a valid edit with scenes, text, voice and subtitles.
  const pv = await import("../apps/web/src/productVideo.ts");
  assert.equal(pv.parsePrice("199k"), 199000);
  assert.equal(pv.parsePrice("199.000đ"), 199000);
  assert.equal(pv.parsePrice("1,2tr"), 1200000);
  assert.equal(pv.parsePrice("abc"), null);
  assert.equal(pv.showPrice(199000), "199.000đ");
  assert.equal(pv.sayPrice(199000), "199 nghìn đồng");
  assert.equal(pv.sayPrice(1250000), "1 triệu 250 nghìn đồng");
  assert.equal(pv.discount(199000, 299000), 33);
  assert.equal(pv.discount(199000, 199000), null);
  for (const style of pv.PRODUCT_STYLES) {
    const info = { name: "xe điều khiển địa hình", price: "199k", oldPrice: "299k", points: ["chạy pin sạc", "Chống va đập", ""], offer: "Freeship toàn quốc", cta: "", style: style.id };
    const lines = pv.writeScript(info);
    assert.deepEqual(lines.map((l) => l.role), ["hook", "name", "point", "point", "price", "offer", "cta"]);
    assert.equal(lines[1].text, "Đây là xe điều khiển địa hình.");
    assert.equal(lines[2].text, "Chạy pin sạc.");
    assert.equal(lines[4].text, "Giá chỉ 199 nghìn đồng, giảm 33% so với giá gốc.");
    assert.equal(lines[6].text, pv.DEFAULT_CTA);
    const lens = lines.map((l) => pv.estimateMs(l.text));
    const sv = new Studio(JSON.stringify({ width: 1080, height: 1080, background: "#000000", layers: [] }));
    sv.apply(JSON.stringify({ op: "add_clip", clip: { id: "old", asset: "x", in_ms: 0, out_ms: 3000 } }));
    const before = sv.documentJson();
    const commands = pv.productVideoCommands({ info, lines, lens, photos: ["p1", "p2", "p3"], voices: lines.map((_, i) => `v${i}`), current: { clips: ["old"], audio: [], layers: [] } });
    sv.apply(JSON.stringify({ op: "batch", commands }));
    const d = JSON.parse(sv.documentJson());
    assert.equal([d.width, d.height].join("x"), "1080x1920");
    assert.equal(d.clips.length, 3);
    assert.equal(d.audio.length, lines.length);
    assert.equal(d.captions.length, lines.length);
    // The voice lines don't overlap, and the video lasts until the last line is said.
    for (let i = 1; i < d.audio.length; i++) assert.ok(d.audio[i].start_ms >= d.audio[i - 1].start_ms + lens[i - 1]);
    const last = d.captions[d.captions.length - 1];
    assert.ok(sv.timelineMs() >= last.end_ms, `${sv.timelineMs()} < ${last.end_ms}`);
    assert.ok(d.layers.some((l) => l.text === "199.000đ") && d.layers.some((l) => l.text === "-33%"));
    sv.renderOverlayRgba(0.1, d.captions[4].start_ms + 500);
    sv.undo();
    assert.equal(sv.documentJson(), before);
    sv.free();
  }
  console.log("sales video from photos works");
}
