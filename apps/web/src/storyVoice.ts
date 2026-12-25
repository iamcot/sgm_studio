// One voice take for the whole story (25/12/2026). Reading each line on its own made the voice
// drop at the end of every line and start over, like captions read out one by one. Now the
// story is read in one go, so it flows, and the app finds where each line starts and ends in
// that take from its pauses: the expected place of each boundary, from how long each line is,
// moved to the nearest breath. That works for every voice service and for a voice the owner
// recorded, without word timings from the service.

/** The whole story as one text to read, every line closed so the voice breathes between them. */
export function storyText(lines: string[], tags?: (string | undefined)[]): string {
  return lines
    .map((l, i) => ({ l: l.trim(), tag: tags?.[i] }))
    .filter((x) => x.l)
    .map(({ l, tag }) => `${tag ? `[${tag}] ` : ""}${/[.!?…]$/.test(l) ? l : `${l}.`}`)
    .join(" ");
}

/** Whether these voice settings read audio tags: ElevenLabs v3, v4 and v4 Turbo do. */
export const readsTags = (v: { service: string; elModel?: string }) => v.service === "elevenlabs" && /^eleven_v(3|4)/.test(v.elModel ?? "");

/** How long a line takes relative to the others: its letters, plus a little for each pause in it. */
const weight = (line: string) => {
  const t = line.trim();
  const pauses = (t.match(/[,;:]/g) ?? []).length;
  return Math.max(1, t.replace(/\s+/g, "").length + pauses * 4 + 6);
};

type Span = { start: number; end: number };

/** The quiet stretches of a take (ms), at least `minMs` long, between its first and last sound. */
export function pauses(samples: Float32Array, rate: number, minMs = 110): { speech: Span; quiet: Span[] } {
  const hop = Math.max(1, Math.round(rate / 100)); // 10 ms windows
  const n = Math.floor(samples.length / hop);
  const rms: number[] = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += samples[j] * samples[j];
    rms.push(Math.sqrt(sum / hop));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const gate = Math.max(floor * 2, loud * 0.08, 0.004);
  const on = rms.map((v) => v > gate);
  const first = on.indexOf(true);
  const last = on.lastIndexOf(true);
  if (first < 0) return { speech: { start: 0, end: Math.round((samples.length / rate) * 1000) }, quiet: [] };
  const quiet: Span[] = [];
  let run = -1;
  for (let i = first; i <= last + 1; i++) {
    if (i <= last && !on[i]) {
      if (run < 0) run = i;
    } else if (run >= 0) {
      if ((i - run) * 10 >= minMs) quiet.push({ start: run * 10, end: i * 10 });
      run = -1;
    }
  }
  return { speech: { start: first * 10, end: (last + 1) * 10 }, quiet };
}

/**
 * Where each line is said in a take (ms from the start of the take). Each boundary goes to the
 * pause nearest where it should be by the lines' lengths; with no pause near, it stays there.
 */
export function alignLines(samples: Float32Array, rate: number, lines: string[]): Span[] {
  const { speech, quiet } = pauses(samples, rate);
  if (!lines.length) return [];
  const w = lines.map(weight);
  const sum = w.reduce((a, b) => a + b, 0);
  const len = speech.end - speech.start;
  const out: Span[] = [];
  let start = speech.start;
  let acc = 0;
  let used = -1;
  for (let i = 0; i < lines.length - 1; i++) {
    acc += w[i];
    const expect = speech.start + (len * acc) / sum;
    const reach = Math.max(700, (len * w[i]) / sum / 2);
    let best = -1;
    let bestD = Infinity;
    for (let k = used + 1; k < quiet.length; k++) {
      const mid = (quiet[k].start + quiet[k].end) / 2;
      const d = Math.abs(mid - expect);
      // Longer pauses are likelier to be between sentences.
      const score = d - Math.min(250, quiet[k].end - quiet[k].start);
      if (d <= reach && mid > start + 300 && score < bestD) {
        bestD = score;
        best = k;
      }
    }
    if (best >= 0) {
      out.push({ start, end: quiet[best].start });
      start = quiet[best].end;
      used = best;
    } else {
      const at = Math.round(expect);
      out.push({ start, end: at });
      start = at;
    }
  }
  out.push({ start, end: speech.end });
  return out.map((s) => ({ start: Math.round(s.start), end: Math.round(Math.max(s.end, s.start + 200)) }));
}
