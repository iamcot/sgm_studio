// Collage layouts: where each photo goes on the canvas. Pure geometry, tested in
// scripts/test-collage.mjs.
import type { Frame } from "./types";

export type CollageLayout = "2h" | "2v" | "3" | "4" | "6" | "9";

export const LAYOUTS: { id: CollageLayout; label: string; slots: number }[] = [
  { id: "2h", label: "2 ngang", slots: 2 },
  { id: "2v", label: "2 dọc", slots: 2 },
  { id: "3", label: "3 ảnh", slots: 3 },
  { id: "4", label: "4 ảnh", slots: 4 },
  { id: "6", label: "6 ảnh", slots: 6 },
  { id: "9", label: "9 ảnh", slots: 9 },
];

/** The layout that fits a number of photos best. */
export function layoutFor(count: number, width: number, height: number): CollageLayout {
  if (count <= 2) return width >= height ? "2h" : "2v";
  if (count === 3) return "3";
  if (count === 4) return "4";
  if (count <= 6) return "6";
  return "9";
}

/**
 * Slots for a layout on a `width` x `height` canvas, with `gap` pixels between photos and
 * around the edge. Cells are as `[col, row, colSpan, rowSpan]` on a grid.
 */
export function collageFrames(layout: CollageLayout, width: number, height: number, gap: number): Frame[] {
  const landscape = width >= height;
  const grids: Record<CollageLayout, { cols: number; rows: number; cells: number[][] }> = {
    "2h": { cols: 2, rows: 1, cells: [[0, 0, 1, 1], [1, 0, 1, 1]] },
    "2v": { cols: 1, rows: 2, cells: [[0, 0, 1, 1], [0, 1, 1, 1]] },
    // One big photo, two small ones beside it (landscape) or under it (portrait).
    "3": landscape
      ? { cols: 2, rows: 2, cells: [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]] }
      : { cols: 2, rows: 2, cells: [[0, 0, 2, 1], [0, 1, 1, 1], [1, 1, 1, 1]] },
    "4": { cols: 2, rows: 2, cells: grid(2, 2) },
    "6": landscape ? { cols: 3, rows: 2, cells: grid(3, 2) } : { cols: 2, rows: 3, cells: grid(2, 3) },
    "9": { cols: 3, rows: 3, cells: grid(3, 3) },
  };
  const { cols, rows, cells } = grids[layout];
  const g = Math.max(0, gap);
  const cw = (width - g * (cols + 1)) / cols;
  const ch = (height - g * (rows + 1)) / rows;
  return cells.map(([c, r, cs, rs]) => {
    const x = Math.round(g + c * (cw + g));
    const y = Math.round(g + r * (ch + g));
    const x2 = Math.round(g + (c + cs) * (cw + g) - g);
    const y2 = Math.round(g + (r + rs) * (ch + g) - g);
    return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
  });
}

function grid(cols: number, rows: number): number[][] {
  const cells: number[][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r, 1, 1]);
  return cells;
}
