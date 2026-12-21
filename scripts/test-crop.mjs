// Unit tests for the crop view geometry (apps/web/src/crop.ts). Node 22 runs the TypeScript directly.
import assert from "node:assert/strict";
import { applyRatio, dragBox, finishCrop, startCrop } from "../apps/web/src/crop.ts";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

// A 1000x500 photo shown whole in a 400x200 frame at (100, 50).
let s = startCrop("pic", { x: 100, y: 50, w: 400, h: 200 }, { type: "image", asset: "a", fit: "fill" }, 1000, 500);
assert.deepEqual(s.full, { x: 100, y: 50, w: 400, h: 200 });
assert.deepEqual(s.box, s.full);

// Drag the left edge 100px right and the bottom edge 50px up: keeps the right 3/4, top 3/4.
let box = dragBox(s, s.box, "w", 100, 0);
box = dragBox({ ...s, box }, box, "s", 0, -50);
let out = finishCrop({ ...s, box });
assert.deepEqual(out.frame, { x: 200, y: 50, w: 300, h: 150 });
assert.deepEqual(out.crop, { x: 0.25, y: 0, w: 0.75, h: 0.75 });

// Re-entering the crop view on the cropped layer shows the same full image position.
s = startCrop("pic", out.frame, { type: "image", asset: "a", fit: "fill", crop: out.crop }, 1000, 500);
near(s.full.x, 100, "full.x");
near(s.full.y, 50, "full.y");
near(s.full.w, 400, "full.w");
near(s.full.h, 200, "full.h");
assert.deepEqual(s.box, { x: 200, y: 50, w: 300, h: 150 });

// Moving the box can't leave the image.
box = dragBox(s, s.box, "move", 500, 500);
assert.deepEqual(box, { x: 200, y: 100, w: 300, h: 150 });

// A square ratio gives a square box inside the image, and corners keep it square.
s = applyRatio({ ...s, box: s.full }, 1);
near(s.box.w, s.box.h, "square");
assert.ok(s.box.x >= 100 && s.box.y >= 50 && s.box.x + s.box.w <= 500.01 && s.box.y + s.box.h <= 250.01);
box = dragBox(s, s.box, "se", -40, 0);
near(box.w, box.h, "square after drag");

// A "cover" layer whose frame is narrower than the photo: the visible part becomes the box.
s = startCrop("pic", { x: 0, y: 0, w: 200, h: 200 }, { type: "image", asset: "a", fit: "cover" }, 1000, 500);
assert.deepEqual(s.box, { x: 0, y: 0, w: 200, h: 200 });
near(s.full.w, 400, "cover full width");
near(s.full.x, -100, "cover full x");
out = finishCrop(s);
assert.deepEqual(out.crop, { x: 0.25, y: 0, w: 0.5, h: 1 });

console.log("crop geometry tests passed");
