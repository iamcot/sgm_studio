// Alignment, even spacing and snapping for layer frames. Pure geometry, tested in
// scripts/test-align.mjs.
import type { Frame } from "./types";

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

/** Bounding box of several frames. */
export function bounds(frames: Frame[]): Frame {
  const x = Math.min(...frames.map((f) => f.x));
  const y = Math.min(...frames.map((f) => f.y));
  const x2 = Math.max(...frames.map((f) => f.x + f.w));
  const y2 = Math.max(...frames.map((f) => f.y + f.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/**
 * Lines up frames along one edge or centre. With one frame it aligns to `canvas`; with several,
 * to their shared bounding box.
 */
export function alignFrames(frames: Frame[], mode: AlignMode, canvas: Frame): Frame[] {
  const box = frames.length === 1 ? canvas : bounds(frames);
  return frames.map((f) => {
    switch (mode) {
      case "left":
        return { ...f, x: box.x };
      case "hcenter":
        return { ...f, x: Math.round(box.x + (box.w - f.w) / 2) };
      case "right":
        return { ...f, x: box.x + box.w - f.w };
      case "top":
        return { ...f, y: box.y };
      case "vcenter":
        return { ...f, y: Math.round(box.y + (box.h - f.h) / 2) };
      case "bottom":
        return { ...f, y: box.y + box.h - f.h };
    }
  });
}

/** Spaces frames evenly between the first and last along an axis; order follows position. */
export function distribute(frames: Frame[], axis: "x" | "y"): Frame[] {
  if (frames.length < 3) return frames;
  const size = axis === "x" ? "w" : "h";
  const order = frames.map((f, i) => ({ f, i })).sort((a, b) => a.f[axis] - b.f[axis]);
  const first = order[0].f;
  const last = order[order.length - 1].f;
  const total = order.reduce((s, o) => s + o.f[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - total) / (order.length - 1);
  const out = [...frames];
  let pos = first[axis];
  for (const { f, i } of order) {
    out[i] = { ...f, [axis]: Math.round(pos) };
    pos += f[size] + gap;
  }
  return out;
}

export type Snap = { dx: number; dy: number; guidesX: number[]; guidesY: number[] };

/**
 * Snaps a moving box (already moved by dx, dy) to the canvas edges and centre and to the
 * edges and centres of `others`, when within `threshold`. Returns the adjusted move and the
 * lines it snapped to, for drawing guides.
 */
export function snapMove(box: Frame, dx: number, dy: number, others: Frame[], canvas: Frame, threshold: number): Snap {
  const xs = [canvas.x, canvas.x + canvas.w / 2, canvas.x + canvas.w];
  const ys = [canvas.y, canvas.y + canvas.h / 2, canvas.y + canvas.h];
  for (const o of others) {
    xs.push(o.x, o.x + o.w / 2, o.x + o.w);
    ys.push(o.y, o.y + o.h / 2, o.y + o.h);
  }
  const fit = (start: number, size: number, lines: number[]) => {
    let best: { delta: number; line: number } | null = null;
    for (const edge of [start, start + size / 2, start + size]) {
      for (const line of lines) {
        const d = line - edge;
        if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, line };
      }
    }
    return best;
  };
  const sx = fit(box.x + dx, box.w, xs);
  const sy = fit(box.y + dy, box.h, ys);
  const ndx = dx + (sx?.delta ?? 0);
  const ndy = dy + (sy?.delta ?? 0);
  // Every line the snapped box now touches, so all matching guides show.
  const touch = (start: number, size: number, lines: number[]) =>
    [...new Set(lines.filter((l) => [start, start + size / 2, start + size].some((e) => Math.abs(e - l) < 0.5)))];
  return {
    dx: ndx,
    dy: ndy,
    guidesX: sx ? touch(box.x + ndx, box.w, xs) : [],
    guidesY: sy ? touch(box.y + ndy, box.h, ys) : [],
  };
}
