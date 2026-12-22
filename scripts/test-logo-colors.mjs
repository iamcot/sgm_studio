// Checks that brand colours come out of simple logos: a red circle with a yellow star on white,
// a blue word on a transparent background, and a plain black logo.
import assert from "node:assert/strict";
import { colorsFromPixels } from "../apps/web/src/logoColors.ts";

function canvas(w, h, fill) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fill(x, y);
      px.set(c, (y * w + x) * 4);
    }
  return px;
}

const hexRGB = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (h, rgb, tol = 40) => Math.hypot(...hexRGB(h).map((v, i) => v - rgb[i])) < tol;

// Red disc, yellow centre, white card around it.
const W = 120;
const red = canvas(W, W, (x, y) => {
  const d = Math.hypot(x - 60, y - 60);
  if (d < 15) return [250, 204, 21, 255];
  if (d < 45) return [220, 38, 38, 255];
  return [255, 255, 255, 255];
});
const a = colorsFromPixels(red, W, W);
assert.ok(near(a.primary, [220, 38, 38]), `primary ${a.primary}`);
assert.ok(near(a.accent, [250, 204, 21]), `accent ${a.accent}`);
assert.ok(hexRGB(a.light).every((v) => v > 230), `light ${a.light}`);
assert.ok(hexRGB(a.dark).every((v) => v < 90), `dark ${a.dark}`);

// Blue bar with a dark grey stripe on transparent.
const blue = canvas(W, 60, (x, y) => (y > 20 && y < 40 ? (x < 20 ? [30, 30, 40, 255] : [37, 99, 235, 255]) : [0, 0, 0, 0]));
const b = colorsFromPixels(blue, W, 60);
assert.ok(near(b.primary, [37, 99, 235]), `primary ${b.primary}`);
assert.ok(near(b.dark, [30, 30, 40]), `dark ${b.dark}`);

// Black text only: still gives colours, no crash.
const black = canvas(W, 60, (x, y) => (y > 20 && y < 40 ? [10, 10, 10, 255] : [255, 255, 255, 255]));
assert.ok(colorsFromPixels(black, W, 60));

// Fully transparent: nothing to use.
assert.equal(colorsFromPixels(new Uint8ClampedArray(W * W * 4), W, W), null);
console.log("logo colours work", a, b);
