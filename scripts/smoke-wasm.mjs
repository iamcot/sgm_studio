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

// Save to a .sgm project and open it again: same document, same pixels.
const project = studio.saveProject();
assert.deepEqual([...project.slice(0, 2)], [0x50, 0x4b]); // zip
const reopened = Studio.fromProject(project);
assert.equal(reopened.documentJson(), studio.documentJson());
assert.deepEqual(reopened.assetIds(), ["product"]);
assert.deepEqual(reopened.renderPng(0.5), studio.renderPng(0.5));
assert.throws(() => Studio.fromProject(new Uint8Array([1, 2, 3])));

const out = process.argv[2];
if (out) writeFileSync(out, png);
console.log(`wasm smoke test passed (${png.length} byte PNG)`);
