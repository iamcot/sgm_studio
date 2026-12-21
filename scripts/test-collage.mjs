// Unit tests for collage layouts and filter presets. Node 22 runs the TypeScript directly.
import assert from "node:assert/strict";
import { collageFrames, layoutFor, LAYOUTS } from "../apps/web/src/collage.ts";
import { FILTERS, cleanAdjust, sameAdjust } from "../apps/web/src/filters.ts";

for (const [w, h] of [[1200, 628], [1080, 1350], [1000, 1000]]) {
  for (const { id, slots } of LAYOUTS) {
    for (const gap of [0, 16]) {
      const frames = collageFrames(id, w, h, gap);
      assert.equal(frames.length, slots, `${id} slots`);
      for (const f of frames) {
        assert.ok(f.x >= gap && f.y >= gap, `${id} inside the margin`);
        assert.ok(f.x + f.w <= w - gap + 1 && f.y + f.h <= h - gap + 1, `${id} inside canvas`);
      }
      // No two photos overlap.
      for (let i = 0; i < frames.length; i++)
        for (let j = i + 1; j < frames.length; j++) {
          const a = frames[i], b = frames[j];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          assert.ok(!overlap, `${id} ${i} and ${j} overlap`);
        }
      // With no gap the photos cover the whole canvas.
      if (gap === 0) assert.equal(frames.reduce((s, f) => s + f.w * f.h, 0), w * h, `${id} covers`);
    }
  }
}

assert.deepEqual(collageFrames("2h", 1000, 500, 10), [
  { x: 10, y: 10, w: 485, h: 480 },
  { x: 505, y: 10, w: 485, h: 480 },
]);
assert.equal(layoutFor(2, 1080, 1350), "2v");
assert.equal(layoutFor(5, 1200, 628), "6");
assert.equal(layoutFor(9, 1200, 628), "9");

assert.deepEqual(cleanAdjust({ brightness: 0, contrast: 0.123, saturation: -2 }), { contrast: 0.12, saturation: -1 });
assert.ok(sameAdjust({}, { warmth: 0 }));
assert.ok(sameAdjust(FILTERS[1].adjust, cleanAdjust(FILTERS[1].adjust)));
assert.equal(new Set(FILTERS.map((f) => f.label)).size, FILTERS.length);

console.log("collage and filter tests passed");
