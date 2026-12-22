// Turns recognised speech into subtitle lines: drops what Whisper is known to invent on silence,
// and splits long stretches into lines short enough to read.
import type { Caption } from "./types";

export type SpeechChunk = { timestamp: [number, number | null]; text: string };

/** Speech models trained on online videos often "hear" these sign-offs in silence or music. */
const INVENTED = [
  /subscribe/i,
  /đăng ký kênh/i,
  /ghiền mì gõ/i,
  /cảm ơn (các bạn )?đã (theo dõi|xem)/i,
  /hẹn gặp lại (các bạn )?(trong|ở) (những )?video/i,
  /^\s*[.…♪\s-]*\s*$/,
];

export function isInvented(text: string): boolean {
  return INVENTED.some((re) => re.test(text));
}

/** Lines shorter than this flash past too fast to read. */
const MIN_SHOW_MS = 300;

/** Words compared without case or punctuation. */
function norm(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?…;:"“”'()[\]-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Removes a phrase repeated back to back ("A B C A B C A B C" becomes "A B C"), a loop speech
 * models fall into. A single word has to come three times in a row, because Vietnamese doubles
 * words on purpose ("dần dần", "từ từ").
 */
export function collapseRepeats(text: string): string {
  const words = text.split(" ").filter(Boolean);
  const key = (w: string) => norm(w);
  let changed = true;
  while (changed) {
    changed = false;
    for (let n = 1; n * 2 <= words.length && !changed; n++) {
      for (let i = 0; i + 2 * n <= words.length; i++) {
        let same = true;
        for (let k = 0; k < n && same; k++) same = key(words[i + k]) === key(words[i + n + k]);
        if (!same) continue;
        if (n === 1) {
          let run = 1;
          while (i + run < words.length && key(words[i + run]) === key(words[i])) run++;
          if (run < 3) continue;
          words.splice(i + 1, run - 1);
          changed = true;
          break;
        }
        words.splice(i + n, n);
        changed = true;
        break;
      }
    }
  }
  return words.join(" ");
}

/** At most two lines of this many characters fit nicely across a vertical video. */
export const MAX_CHARS = 42;

/**
 * Subtitle lines from recognised chunks (times in seconds). `totalMs` closes a chunk that has no
 * end. Ids come from `newId`, called once per line.
 */
export function chunksToCaptions(chunks: SpeechChunk[], totalMs: number, newId: () => string): Caption[] {
  const out: Caption[] = [];
  for (const c of chunks) {
    const text = collapseRepeats(c.text.replace(/\s+/g, " ").trim());
    if (!text || isInvented(text)) continue;
    const start = Math.max(0, Math.round(c.timestamp[0] * 1000));
    const end = Math.min(totalMs, Math.round((c.timestamp[1] ?? totalMs / 1000) * 1000));
    if (end - start < 200) continue;
    // Share the chunk's time among its pieces by their length.
    const pieces = splitText(text, MAX_CHARS * 2);
    const letters = pieces.reduce((n, p) => n + p.length, 0);
    let t = start;
    pieces.forEach((p, i) => {
      const len = i === pieces.length - 1 ? end - t : Math.round(((end - start) * p.length) / letters);
      const piece = { id: "", start_ms: t, end_ms: Math.min(totalMs, Math.max(t + 200, t + len)), text: p };
      out.push(piece);
      t = piece.end_ms;
    });
  }
  // Whisper often hears the same words twice where its 30-second windows overlap, or loops on a
  // phrase: one line, lasting as long as both.
  out.sort((a, b) => a.start_ms - b.start_ms);
  const merged: Caption[] = [];
  for (const c of out) {
    const prev = merged[merged.length - 1];
    const a = prev ? norm(prev.text) : "";
    const b = norm(c.text);
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    const repeat = a === b || (long.includes(short) && short.length >= long.length * 0.6);
    if (prev && c.start_ms <= prev.end_ms + 1500 && repeat) {
      if (b.length > a.length) prev.text = c.text;
      prev.end_ms = Math.max(prev.end_ms, c.end_ms);
      continue;
    }
    merged.push(c);
  }
  // Never overlapping, always in order, never too short to read.
  for (let i = 0; i + 1 < merged.length; i++) {
    if (merged[i].end_ms > merged[i + 1].start_ms) merged[i].end_ms = merged[i + 1].start_ms;
  }
  const kept = merged.filter((c) => c.end_ms - c.start_ms >= MIN_SHOW_MS);
  for (const c of kept) c.id = newId();
  return kept;
}

/** Splits words into pieces of at most `max` characters, breaking after punctuation when it can. */
export function splitText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const words = text.split(" ");
  const pieces: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > max && cur) {
      pieces.push(cur);
      cur = w;
    } else {
      cur = next;
      // A sentence end is a good place to start a new line once the line is half full.
      if (/[.!?…]$/.test(w) && cur.length > max / 2) {
        pieces.push(cur);
        cur = "";
      }
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

/**
 * Commands that cut these stretches of the timeline out, as one undo step. Overlapping or touching
 * stretches join; the last is cut first so the earlier times still point at the same moments.
 */
export function cutCommands(ranges: [number, number][], totalMs: number): { op: "cut_range"; start_ms: number; end_ms: number }[] {
  const sorted = ranges
    .map(([a, b]) => [Math.max(0, Math.round(a)), Math.min(totalMs, Math.round(b))] as [number, number])
    .filter(([a, b]) => b - a >= 50)
    .sort((x, y) => x[0] - y[0]);
  const joined: [number, number][] = [];
  for (const r of sorted) {
    const last = joined[joined.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else joined.push([...r]);
  }
  return joined.reverse().map(([start_ms, end_ms]) => ({ op: "cut_range", start_ms, end_ms }));
}

/**
 * Quiet stretches of at least `minMs` in a sound (mono samples at `rate`), each kept `padMs` short
 * at both ends so words don't get clipped. The level counts as quiet when it is well under the
 * speech around it, judged from the sound itself.
 */
export function quietStretches(audio: Float32Array, rate: number, minMs = 600, padMs = 150): [number, number][] {
  const step = Math.round(rate / 50); // 20 ms
  const levels: number[] = [];
  for (let i = 0; i < audio.length; i += step) {
    let e = 0;
    const end = Math.min(audio.length, i + step);
    for (let j = i; j < end; j++) e += audio[j] * audio[j];
    levels.push(Math.sqrt(e / Math.max(1, end - i)));
  }
  if (!levels.length) return [];
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  if (loud < 0.003) return [];
  const quiet = Math.max(0.002, Math.min(loud * 0.1, floor * 3 + loud * 0.02));
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= levels.length; i++) {
    const still = i < levels.length && levels[i] < quiet;
    if (still && from < 0) from = i;
    if (!still && from >= 0) {
      const a = from * 20;
      const b = Math.min(i * 20, Math.round((audio.length / rate) * 1000));
      if (b - a >= minMs) {
        // The very start and end of the video need no breathing room.
        const s = a === 0 ? 0 : a + padMs;
        const e = i === levels.length ? b : b - padMs;
        if (e - s >= 100) out.push([s, e]);
      }
      from = -1;
    }
  }
  return out;
}
