// Checks how recognised speech becomes subtitle lines (apps/web/src/autoCaptions.ts).
import assert from "node:assert/strict";
const { chunksToCaptions, collapseRepeats, splitText, isInvented, MAX_CHARS } = await import("../apps/web/src/autoCaptions.ts");

let n = 0;
const id = () => `cap-${++n}`;
const caps = chunksToCaptions(
  [
    { timestamp: [0.2, 2.0], text: " Xin chào cả nhà." },
    { timestamp: [2.0, 2.1], text: "à" },
    {
      timestamp: [2.5, 9.0],
      text: " Hôm nay shop có hàng mới về, toàn đồ chơi gỗ cho bé từ một tới sáu tuổi, giá chỉ từ chín mươi chín nghìn thôi nhé.",
    },
    { timestamp: [9.0, null], text: " Hãy subscribe cho kênh Ghiền Mì Gõ để không bỏ lỡ những video hấp dẫn" },
  ],
  10_000,
  id,
);
assert.equal(caps[0].text, "Xin chào cả nhà.");
assert.deepEqual([caps[0].start_ms, caps[0].end_ms], [200, 2000]);
// The long chunk is cut into lines that fit, sharing its time, in order and without overlap.
const long = caps.filter((c) => c.start_ms >= 2500);
assert.ok(long.length >= 2, JSON.stringify(caps));
assert.ok(long.every((c) => c.text.length <= MAX_CHARS * 2));
assert.equal(long[0].start_ms, 2500);
assert.equal(long[long.length - 1].end_ms, 9000);
for (let i = 1; i < caps.length; i++) assert.ok(caps[i].start_ms >= caps[i - 1].end_ms);
// Too short and invented lines are dropped; ids are unique.
assert.ok(!caps.some((c) => c.text === "à" || isInvented(c.text)));
assert.equal(new Set(caps.map((c) => c.id)).size, caps.length);
assert.deepEqual(splitText("ngắn thôi", 84), ["ngắn thôi"]);

// Loops and repeats from the speech model collapse; doubled words Vietnamese uses on purpose stay.
assert.equal(
  collapseRepeats("các khách sức khả năng trong các khách sức khả năng trong các khách sức khả năng,"),
  "các khách sức khả năng trong các khách sức khả năng,",
);
assert.equal(collapseRepeats("đi từ từ thôi"), "đi từ từ thôi");
assert.equal(collapseRepeats("N N N N N"), "N");
assert.equal(collapseRepeats("cảm ơn cảm ơn mọi người"), "cảm ơn mọi người");
n = 0;
const dup = chunksToCaptions(
  [
    { timestamp: [10, 12], text: "Hôm nay mình giới thiệu" },
    { timestamp: [11.5, 12.6], text: "hôm nay mình giới thiệu." },
    { timestamp: [12.6, 12.7], text: "à" },
    { timestamp: [12.7, 12.75], text: "ừ" },
    { timestamp: [13, 15], text: "Sản phẩm mới" },
    { timestamp: [15, 17], text: "Sản phẩm mới" },
    { timestamp: [17, 19], text: "và" },
  ],
  30_000,
  id,
);
assert.deepEqual(
  dup.map((c) => [c.text, c.start_ms, c.end_ms]),
  [
    ["Hôm nay mình giới thiệu", 10000, 12600],
    ["Sản phẩm mới", 13000, 17000],
    ["và", 17000, 19000],
  ],
);
console.log(`auto subtitles: ${caps.length} lines`);

// Cutting: stretches join, the last is cut first.
const { cutCommands, quietStretches } = await import("../apps/web/src/autoCaptions.ts");
assert.deepEqual(cutCommands([[1000, 2000], [1500, 2500], [5000, 6000], [9000, 12000]], 10_000), [
  { op: "cut_range", start_ms: 9000, end_ms: 10_000 },
  { op: "cut_range", start_ms: 5000, end_ms: 6000 },
  { op: "cut_range", start_ms: 1000, end_ms: 2500 },
]);
// A sound that speaks 0–1 s, is quiet 1–3 s, speaks 3–4 s, has a short breath at 4–4.3 s and
// speaks to 5 s: only the long quiet goes, with a little room left at each side.
{
  const rate = 16000;
  const a = new Float32Array(rate * 5);
  for (let i = 0; i < a.length; i++) {
    const t = i / rate;
    const speaking = t < 1 || (t >= 3 && t < 4) || t >= 4.3;
    a[i] = (speaking ? 0.3 : 0.001) * Math.sin(2 * Math.PI * 220 * t) + 0.0005 * (Math.random() - 0.5);
  }
  const q = quietStretches(a, rate);
  assert.equal(q.length, 1, JSON.stringify(q));
  assert.ok(Math.abs(q[0][0] - 1150) <= 20 && Math.abs(q[0][1] - 2850) <= 20, JSON.stringify(q));
  assert.deepEqual(quietStretches(new Float32Array(rate), rate), []);
}
console.log("cutting: ok");
