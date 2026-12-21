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
const out = process.argv[2];
if (out) writeFileSync(out, png);
console.log(`wasm smoke test passed (${png.length} byte PNG)`);
