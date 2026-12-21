// The shop's brand kit: colours, fonts and logo, saved on this device. Templates and new text
// use it, and colour pickers show its colours as one-tap swatches.

export const FONTS = ["Be Vietnam Pro", "Nunito", "Playfair Display", "Dancing Script"] as const;
export type FontName = (typeof FONTS)[number];

export type Brand = {
  name: string;
  /** Main colour, accent, dark (text), light (backgrounds). */
  primary: string;
  accent: string;
  dark: string;
  light: string;
  heading: FontName;
  body: FontName;
  /** Logo as a PNG data URL, at most 512 px on its longer side. */
  logo?: string;
};

export const DEFAULT_BRAND: Brand = {
  name: "",
  primary: "#E11D48",
  accent: "#FACC15",
  dark: "#1F2937",
  light: "#FFF7ED",
  heading: "Be Vietnam Pro",
  body: "Be Vietnam Pro",
};

const KEY = "sgm.brand.v1";

export function loadBrand(): Brand {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_BRAND;
    const b = { ...DEFAULT_BRAND, ...JSON.parse(raw) } as Brand;
    const hex = /^#[0-9A-Fa-f]{6}$/;
    for (const k of ["primary", "accent", "dark", "light"] as const) if (!hex.test(b[k])) b[k] = DEFAULT_BRAND[k];
    if (!FONTS.includes(b.heading)) b.heading = DEFAULT_BRAND.heading;
    if (!FONTS.includes(b.body)) b.body = DEFAULT_BRAND.body;
    return b;
  } catch {
    return DEFAULT_BRAND;
  }
}

export function saveBrand(b: Brand): string | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(b));
    return null;
  } catch {
    return "Không lưu được bộ nhận diện (bộ nhớ trình duyệt đầy?)";
  }
}

export const brandColors = (b: Brand) => [b.primary, b.accent, b.dark, b.light];

/** The font a text gets: big text uses the heading font, the rest the body font. */
export const fontFor = (b: Brand, fontSize: number) => (fontSize >= 48 ? b.heading : b.body);

/** Reads an image file into a PNG data URL no larger than `max` px on its longer side. */
export async function logoDataUrl(file: File, max = 512): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * s));
  c.height = Math.max(1, Math.round(bitmap.height * s));
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}

export function dataUrlBytes(url: string): Uint8Array {
  const bin = atob(url.slice(url.indexOf(",") + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
