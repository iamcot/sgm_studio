import type { Crop, Frame, ImageContent } from "./types";

/**
 * Geometry for the crop view. `full` is where the whole source image would sit on the canvas
 * at the layer's current scale, `box` is the part that is visible now. All in canvas pixels.
 */
export type CropState = { layerId: string; full: Frame; box: Frame; ratio: number | null };

const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 };

export function startCrop(layerId: string, frame: Frame, img: ImageContent, srcW: number, srcH: number): CropState {
  const c = img.crop ?? FULL;
  const cw = c.w * srcW;
  const ch = c.h * srcH;
  let sx = frame.w / cw;
  let sy = frame.h / ch;
  const fit = img.fit ?? "cover";
  if (fit === "contain") sx = sy = Math.min(sx, sy);
  if (fit === "cover") sx = sy = Math.max(sx, sy);
  // Where the cropped region is drawn (centred in the frame, like the renderer does).
  const region = {
    x: frame.x + (frame.w - cw * sx) / 2,
    y: frame.y + (frame.h - ch * sy) / 2,
    w: cw * sx,
    h: ch * sy,
  };
  const full = { x: region.x - c.x * srcW * sx, y: region.y - c.y * srcH * sy, w: srcW * sx, h: srcH * sy };
  return { layerId, full, box: intersect(frame, region), ratio: null };
}

function intersect(a: Frame, b: Frame): Frame {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const bt = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(1, r - x), h: Math.max(1, bt - y) };
}

/** The crop and frame to store when the user confirms. */
export function finishCrop(s: CropState): { crop: Crop; frame: Frame } {
  const { full, box } = s;
  const crop = {
    x: clamp01((box.x - full.x) / full.w),
    y: clamp01((box.y - full.y) / full.h),
    w: 0,
    h: 0,
  };
  crop.w = Math.min(1 - crop.x, box.w / full.w);
  crop.h = Math.min(1 - crop.y, box.h / full.h);
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return {
    crop: { x: r(crop.x), y: r(crop.y), w: r(crop.w), h: r(crop.h) },
    frame: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) },
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Largest box with the given width/height ratio, centred on the current box, inside `full`. */
export function applyRatio(s: CropState, ratio: number | null): CropState {
  if (!ratio) return { ...s, ratio: null };
  const { full, box } = s;
  let w = box.w;
  let h = w / ratio;
  if (h > box.h) {
    h = box.h;
    w = h * ratio;
  }
  // Grow back to as large as fits in the full image.
  const maxW = Math.min(full.w, full.h * ratio);
  if (w < maxW * 0.6) {
    w = maxW * 0.8;
    h = w / ratio;
  }
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return { ...s, ratio, box: keepInside(full, { x: cx - w / 2, y: cy - h / 2, w, h }) };
}

function keepInside(full: Frame, b: Frame): Frame {
  const w = Math.min(b.w, full.w);
  const h = Math.min(b.h, full.h);
  const x = Math.min(Math.max(b.x, full.x), full.x + full.w - w);
  const y = Math.min(Math.max(b.y, full.y), full.y + full.h - h);
  return { x, y, w, h };
}

export type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** New box after dragging `handle` by (dx, dy) canvas pixels, starting from `start`. */
export function dragBox(s: CropState, start: Frame, handle: Handle, dx: number, dy: number): Frame {
  const { full, ratio } = s;
  const min = 16;
  if (handle === "move") return keepInside(full, { ...start, x: start.x + dx, y: start.y + dy });

  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes("w")) left = Math.min(Math.max(full.x, left + dx), right - min);
  if (handle.includes("e")) right = Math.max(Math.min(full.x + full.w, right + dx), left + min);
  if (handle.includes("n")) top = Math.min(Math.max(full.y, top + dy), bottom - min);
  if (handle.includes("s")) bottom = Math.max(Math.min(full.y + full.h, bottom + dy), top + min);

  if (ratio) {
    // Keep the ratio: width leads, height follows, anchored on the opposite side.
    let w = right - left;
    let h = w / ratio;
    const maxH = handle.includes("n") ? start.y + start.h - full.y : full.y + full.h - start.y;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    if (handle.includes("w")) left = right - w;
    else right = left + w;
    if (handle.includes("n")) top = bottom - h;
    else bottom = top + h;
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export const RATIOS: { label: string; value: number | null }[] = [
  { label: "Tự do", value: null },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
  { label: "3:4", value: 3 / 4 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];
