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

/** At most two lines of this many characters fit nicely across a vertical video. */
export const MAX_CHARS = 42;

/**
 * Subtitle lines from recognised chunks (times in seconds). `totalMs` closes a chunk that has no
 * end. Ids come from `newId`, called once per line.
 */
export function chunksToCaptions(chunks: SpeechChunk[], totalMs: number, newId: () => string): Caption[] {
  const out: Caption[] = [];
  for (const c of chunks) {
    const text = c.text.replace(/\s+/g, " ").trim();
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
      const piece = { id: "", start_ms: t, end_ms: Math.max(t + 200, t + len), text: p };
      out.push(piece);
      t = piece.end_ms;
    });
  }
  // Never overlapping, always in order.
  out.sort((a, b) => a.start_ms - b.start_ms);
  for (let i = 0; i + 1 < out.length; i++) {
    if (out[i].end_ms > out[i + 1].start_ms) out[i].end_ms = Math.max(out[i].start_ms + 100, out[i + 1].start_ms);
  }
  const kept = out.filter((c) => c.end_ms > c.start_ms);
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
