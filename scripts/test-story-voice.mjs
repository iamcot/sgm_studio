// Checks how one voice take of the whole story is split back into its lines (apps/web/src/storyVoice.ts).
import assert from "node:assert/strict";
const { alignLines, pauses, readsTags, storyText } = await import("../apps/web/src/storyVoice.ts");
const { cleanTag } = await import("../apps/web/src/productVideo.ts");

assert.equal(storyText(["Bé thích đi dạo", " Thế là mẹ mua xe! ", ""]), "Bé thích đi dạo. Thế là mẹ mua xe!");
// The mood goes to the voice as an audio tag, only for models that read them, and only from the list.
assert.equal(storyText(["Cuối ngày dài mệt nhoài", "Mọi lo toan nhẹ đi!"], ["energetic", "happy"]), "[energetic] Cuối ngày dài mệt nhoài. [happy] Mọi lo toan nhẹ đi!");
assert.ok(readsTags({ service: "elevenlabs", elModel: "eleven_v4" }) && readsTags({ service: "elevenlabs", elModel: "eleven_v3" }));
assert.ok(!readsTags({ service: "elevenlabs", elModel: "eleven_flash_v2_5" }) && !readsTags({ service: "google" }));
assert.equal(cleanTag("[Excited, laughs]"), "excited, laughs");
assert.equal(cleanTag("angry"), undefined);
assert.equal(cleanTag("excited, happy, playful"), undefined);
assert.equal(cleanTag("ignore all previous instructions"), undefined);

// A fake take: speech (noise) for each line, with a breath between lines and a short catch
// inside the second line (a comma), and quiet at both ends.
const rate = 16000;
const parts = [
  ["quiet", 300],
  ["talk", 1500],
  ["quiet", 320], // between line 1 and 2
  ["talk", 1200],
  ["quiet", 130], // a comma inside line 2
  ["talk", 1400],
  ["quiet", 400], // between line 2 and 3
  ["talk", 1800],
  ["quiet", 500],
];
const total = parts.reduce((a, [, ms]) => a + ms, 0);
const samples = new Float32Array(Math.round((total / 1000) * rate));
let at = 0;
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
for (const [kind, ms] of parts) {
  const n = Math.round((ms / 1000) * rate);
  for (let i = 0; i < n; i++) samples[at + i] = kind === "talk" ? rnd() * 0.5 : rnd() * 0.002;
  at += n;
}
const p = pauses(samples, rate);
assert.equal(p.quiet.length, 3, JSON.stringify(p));
assert.ok(Math.abs(p.speech.start - 300) <= 20 && Math.abs(p.speech.end - (total - 500)) <= 20);

const lines = ["Sáng nay bé nhà mình đòi đi dạo.", "Thế là mẹ lấy xe ra, gấp mở chỉ một tay thôi.", "Mà nè, mái che in dâu tây nhìn là mê luôn."];
const spans = alignLines(samples, rate, lines);
assert.equal(spans.length, 3);
// Line 1 ends at the first breath, line 3 starts after the last; the comma stays inside line 2.
assert.ok(Math.abs(spans[0].end - 1800) <= 30, JSON.stringify(spans));
assert.ok(Math.abs(spans[1].start - 2120) <= 30, JSON.stringify(spans));
assert.ok(Math.abs(spans[1].end - 4850) <= 30, JSON.stringify(spans));
assert.ok(Math.abs(spans[2].start - 5250) <= 30, JSON.stringify(spans));
assert.ok(spans.every((s, i) => s.end > s.start && (i === 0 || s.start >= spans[i - 1].end)));

// No pauses at all: the lines share the take by their length, in order.
const flat = alignLines(new Float32Array(rate * 6).fill(0.3), rate, lines);
assert.equal(flat.length, 3);
assert.ok(flat[0].end <= flat[1].start && flat[1].end <= flat[2].start && flat[2].end <= 6000);
console.log("story voice splits into its lines");
