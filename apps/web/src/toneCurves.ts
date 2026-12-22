// Tone curve maths, shared by the editor and the tests. Matches `curve_lut` in sgm-core.
import type { Curves } from "./types.ts";

export type Channel = keyof Curves;
export type Point = [number, number];

export const CHANNELS: { id: Channel; label: string; color: string }[] = [
  { id: "rgb", label: "Chung", color: "var(--ink)" },
  { id: "red", label: "Đỏ", color: "#dc2626" },
  { id: "green", label: "Lục", color: "#16a34a" },
  { id: "blue", label: "Lam", color: "#2563eb" },
];

export const LINE: Point[] = [
  [0, 0],
  [1, 1],
];

export const CURVE_PRESETS: { label: string; curves: Curves }[] = [
  { label: "Thẳng", curves: {} },
  { label: "Tương phản", curves: { rgb: [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]] } },
  { label: "Dịu", curves: { rgb: [[0, 0.06], [0.25, 0.3], [0.75, 0.72], [1, 0.95]] } },
  { label: "Sáng vùng tối", curves: { rgb: [[0, 0], [0.25, 0.38], [1, 1]] } },
  {
    label: "Phim cũ",
    curves: {
      rgb: [[0, 0.1], [0.5, 0.52], [1, 0.9]],
      red: [[0, 0.04], [1, 1]],
      blue: [[0, 0], [1, 0.88]],
    },
  },
];

/** Same maths as `curve_lut` in sgm-core: Fritsch-Carlson tangents, flat past the ends. */
export function curveAt(points: Point[], x: number): number {
  const n = points.length;
  if (!n) return x;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  if (n === 1 || x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const d = xs.slice(0, -1).map((_, i) => (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) continue;
    const h0 = xs[i] - xs[i - 1];
    const h1 = xs[i + 1] - xs[i];
    const w1 = 2 * h1 + h0;
    const w2 = h1 + 2 * h0;
    m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
  }
  let k = 0;
  while (k < n - 2 && x >= xs[k + 1]) k++;
  const h = xs[k + 1] - xs[k];
  const t = (x - xs[k]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const y =
    (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1];
  return Math.min(1, Math.max(0, y));
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * True for an empty curve or the bare straight line from corner to corner. A straight line with
 * extra points is kept, so a point just added on the line survives while it is dragged.
 */
export function isStraight(points: Point[] | undefined): boolean {
  if (!points?.length) return true;
  return points.length === 2 && points.every(([x, y], i) => x === i && Math.abs(y - i) < 0.002);
}

/** Drops untouched curves, so an untouched image has no `curves` at all. */
export function cleanCurves(c: Curves | undefined): Curves | undefined {
  const out: Curves = {};
  for (const { id } of CHANNELS) {
    const pts = c?.[id];
    if (pts && !isStraight(pts)) out[id] = pts.map(([x, y]) => [round(x), round(y)] as Point);
  }
  return Object.keys(out).length ? out : undefined;
}

export function sameCurves(a: Curves | undefined, b: Curves | undefined): boolean {
  return JSON.stringify(cleanCurves(a) ?? {}) === JSON.stringify(cleanCurves(b) ?? {});
}

