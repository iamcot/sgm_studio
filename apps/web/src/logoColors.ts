// Brand colours from a logo: the logo's own strongest colour becomes the main colour, a second
// clearly different one the accent, and the text and background colours are a deep shade and a
// pale tint that go with them. Works on raw RGBA pixels, so it runs (and is tested) without a page.

export type LogoColors = { primary: string; accent: string; dark: string; light: string };

type RGB = [number, number, number];

const hex = ([r, g, b]: RGB) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();

function hsl([r, g, b]: RGB): [number, number, number] {
  const R = r / 255,
    G = g / 255,
    B = b / 255;
  const max = Math.max(R, G, B),
    min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** Brand colours from a logo's RGBA pixels, or null when the logo has no usable colour. */
export function colorsFromPixels(rgba: ArrayLike<number>, width: number, height: number): LogoColors | null {
  const at = (x: number, y: number): [number, number, number, number] => {
    const i = (y * width + x) * 4;
    return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
  };
  // A solid background (white card, coloured square) shows in the corners: leave it out.
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)].filter((c) => c[3] > 200);
  const bg: RGB | null =
    corners.length >= 3 && corners.every((c) => dist(c.slice(0, 3) as RGB, corners[0].slice(0, 3) as RGB) < 30)
      ? (corners[0].slice(0, 3) as RGB)
      : null;

  // Group similar pixels (5 bits a channel) and keep each group's average.
  const groups = new Map<number, { n: number; sum: RGB }>();
  let solid = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = at(x, y);
      if (a < 128) continue;
      const c: RGB = [r, g, b];
      if (bg && dist(c, bg) < 40) continue;
      solid++;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const grp = groups.get(key) ?? { n: 0, sum: [0, 0, 0] };
      grp.n++;
      grp.sum[0] += r;
      grp.sum[1] += g;
      grp.sum[2] += b;
      groups.set(key, grp);
    }
  if (!solid) return null;

  // Merge neighbouring groups so anti-aliased edges don't split one colour into many.
  const raw = [...groups.values()].map((g) => ({ n: g.n, c: g.sum.map((v) => v / g.n) as RGB })).sort((a, b) => b.n - a.n);
  const merged: { n: number; c: RGB }[] = [];
  for (const g of raw) {
    const near = merged.find((m) => dist(m.c, g.c) < 36);
    if (near) {
      near.c = mix(near.c, g.c, g.n / (near.n + g.n));
      near.n += g.n;
    } else merged.push({ ...g });
  }
  const min = solid * 0.02;
  const colours = merged.filter((m) => m.n >= min).map((m) => ({ ...m, hsl: hsl(m.c) }));
  // Colourful enough to be a brand colour: not grey, not almost white or black.
  const vivid = colours
    .filter((m) => m.hsl[1] > 0.25 && m.hsl[2] > 0.12 && m.hsl[2] < 0.9)
    .sort((a, b) => b.n * (0.5 + b.hsl[1]) - a.n * (0.5 + a.hsl[1]));

  const main = vivid[0] ?? colours.sort((a, b) => b.n - a.n)[0];
  if (!main) return null;
  const second = vivid.find((m) => m !== main && (hueGap(m.hsl[0], main.hsl[0]) > 30 || Math.abs(m.hsl[2] - main.hsl[2]) > 0.25));
  // A dark colour the logo already uses makes the text colour; otherwise a deep shade of the main one.
  const darkInLogo = colours.filter((m) => m.hsl[2] < 0.25).sort((a, b) => b.n - a.n)[0];
  const dark = darkInLogo ? darkInLogo.c : mix(main.c, [0, 0, 0], 0.75);
  const accent = second ? second.c : mix(main.c, hsl(main.c)[2] > 0.5 ? [0, 0, 0] : [255, 255, 255], 0.45);
  return { primary: hex(main.c), accent: hex(accent), dark: hex(dark), light: hex(mix(main.c, [255, 255, 255], 0.92)) };
}

/** Brand colours from a logo image (a data URL or any image URL). */
export async function colorsFromLogo(url: string): Promise<LogoColors | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const s = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * s));
  const h = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return colorsFromPixels(ctx.getImageData(0, 0, w, h).data, w, h);
}
