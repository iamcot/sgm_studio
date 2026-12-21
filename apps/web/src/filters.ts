// Filters are named presets of the colour adjustments the Rust renderer applies.
import type { Adjust } from "./types";

export const ADJUSTMENTS: { key: keyof Adjust; label: string }[] = [
  { key: "brightness", label: "Độ sáng" },
  { key: "contrast", label: "Tương phản" },
  { key: "saturation", label: "Độ rực màu" },
  { key: "warmth", label: "Ấm lạnh" },
];

export const FILTERS: { label: string; adjust: Adjust }[] = [
  { label: "Gốc", adjust: {} },
  { label: "Tươi", adjust: { brightness: 0.05, contrast: 0.15, saturation: 0.35 } },
  { label: "Ấm", adjust: { warmth: 0.45, saturation: 0.1, brightness: 0.03 } },
  { label: "Lạnh", adjust: { warmth: -0.45, contrast: 0.05 } },
  { label: "Đen trắng", adjust: { saturation: -1, contrast: 0.2 } },
  { label: "Cổ điển", adjust: { warmth: 0.3, saturation: -0.35, contrast: -0.15, brightness: 0.05 } },
];

/** Drops zero values, so "Gốc" and an untouched image compare equal. */
export function cleanAdjust(a: Adjust | undefined): Adjust {
  const out: Adjust = {};
  for (const { key } of ADJUSTMENTS) {
    const v = Math.round((a?.[key] ?? 0) * 100) / 100;
    if (v !== 0) out[key] = Math.max(-1, Math.min(1, v));
  }
  return out;
}

export function sameAdjust(a: Adjust | undefined, b: Adjust | undefined): boolean {
  const x = cleanAdjust(a);
  const y = cleanAdjust(b);
  return ADJUSTMENTS.every(({ key }) => (x[key] ?? 0) === (y[key] ?? 0));
}
