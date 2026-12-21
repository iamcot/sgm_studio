// Unit tests for alignment, even spacing and snapping (apps/web/src/align.ts).
import assert from "node:assert/strict";
import { alignFrames, bounds, distribute, snapMove } from "../apps/web/src/align.ts";

const canvas = { x: 0, y: 0, w: 1000, h: 500 };
const a = { x: 10, y: 10, w: 100, h: 50 };
const b = { x: 300, y: 80, w: 50, h: 100 };
const c = { x: 600, y: 40, w: 200, h: 20 };

assert.deepEqual(bounds([a, b]), { x: 10, y: 10, w: 340, h: 170 });
// One frame aligns to the canvas.
assert.deepEqual(alignFrames([a], "hcenter", canvas), [{ ...a, x: 450 }]);
assert.deepEqual(alignFrames([a], "bottom", canvas), [{ ...a, y: 450 }]);
// Several align to their shared box.
assert.deepEqual(alignFrames([a, b], "right", canvas).map((f) => f.x + f.w), [350, 350]);
assert.deepEqual(alignFrames([a, b], "top", canvas).map((f) => f.y), [10, 10]);
assert.deepEqual(alignFrames([a, b], "vcenter", canvas).map((f) => f.y + f.h / 2), [95, 95]);

// Even spacing keeps the outer two and equalises the gaps, whatever the input order.
const d = distribute([c, a, b], "x");
const sorted = [...d].sort((p, q) => p.x - q.x);
const gaps = [sorted[1].x - (sorted[0].x + sorted[0].w), sorted[2].x - (sorted[1].x + sorted[1].w)];
assert.ok(Math.abs(gaps[0] - gaps[1]) <= 1, `gaps ${gaps}`);
assert.equal(d[1].x, 10);
assert.equal(d[0].x, 600);
assert.deepEqual(distribute([a, b], "x"), [a, b]);

// Snapping: moving `a` so its centre is 3 px off the canvas centre snaps onto it.
let s = snapMove(a, 387, 0, [], canvas, 6);
assert.equal(s.dx, 390);
assert.deepEqual(s.guidesX, [500]);
// Left edge to another layer's right edge.
s = snapMove(a, 337, 100, [b], canvas, 6);
assert.equal(a.x + s.dx, 350);
assert.ok(s.guidesX.includes(350));
// Far from everything: no change, no guides.
s = snapMove(a, 137, 133, [b], canvas, 6);
assert.deepEqual(s, { dx: 137, dy: 133, guidesX: [], guidesY: [] });

console.log("align and snap tests passed");
