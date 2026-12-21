// Loads the AI WebAssembly module in Node and removes the background of a synthetic photo.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "apps", "web", "src", "wasm-ai");
const { default: init, BackgroundRemover } = await import(join(pkg, "sgm_ai_wasm.js"));
await init({ module_or_path: readFileSync(join(pkg, "sgm_ai_wasm_bg.wasm")) });

const t0 = performance.now();
const remover = new BackgroundRemover(readFileSync(join(root, "assets", "models", "u2netp.onnx")));
const t1 = performance.now();

// Red square on a grey striped background.
const w = 400, h = 300;
const rgba = new Uint8Array(w * h * 4);
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = Math.abs(x - 200) < 80 && Math.abs(y - 150) < 70;
    const g = 150 + 20 * Math.sin(x * 0.08);
    rgba.set(inside ? [210, 40, 40, 255] : [g, g, g - 10, 255], i);
  }
const out = remover.remove(w, h, rgba);
const t2 = performance.now();
const alpha = (x, y) => out[(y * w + x) * 4 + 3];
assert.ok(alpha(200, 150) > 200, `subject kept (alpha ${alpha(200, 150)})`);
assert.ok(alpha(10, 10) < 40, `background removed (alpha ${alpha(10, 10)})`);
console.log(
  `wasm AI smoke test passed: model load ${Math.round(t1 - t0)} ms, cut-out ${Math.round(t2 - t1)} ms`,
);
