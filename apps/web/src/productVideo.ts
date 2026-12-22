// A short vertical sales video from a few product photos: the spoken script, the scenes, the
// on-screen text and the subtitles. Everything comes out as ordinary commands, one undo step,
// so the result is a normal video project the user can keep editing by hand.
// No model writes the script yet: it is built from what the user typed, in a few set shapes.
import type { AnimKind, Caption, CaptionStyle, ClipFloat, ClipZoom, Command, Layer, TransitionKind } from "./types";
import { pill, text } from "./videoTemplates.ts";

export const PV_WIDTH = 1080;
export const PV_HEIGHT = 1920;

export type ProductStyleId = "nang-dong" | "sang-trong" | "de-thuong";

export type ProductStyle = {
  id: ProductStyleId;
  name: string;
  note: string;
  /** Top and bottom of the background gradient behind the product. */
  bg: [string, string];
  /** The price badge and call to action. */
  accent: string;
  accentInk: string;
  /** Text over the background. */
  ink: string;
  /** The small tag at the top. */
  tag: string;
  tagFill: string;
  tagInk: string;
  hook: string;
  font?: string;
  transitions: TransitionKind[];
  anim: AnimKind;
  /** Dark text on a light background reads better without a shadow. */
  shadow: boolean;
  caption: CaptionStyle;
};

export const PRODUCT_STYLES: ProductStyle[] = [
  {
    id: "nang-dong",
    name: "Năng động",
    note: "Đỏ cam, chữ to, lướt nhanh",
    bg: ["#FF4D6D", "#FF9F1C"],
    accent: "#FFE14D",
    accentInk: "#1A1A1A",
    ink: "#FFFFFF",
    tag: "HÀNG HOT",
    tagFill: "#1A1A1A",
    tagInk: "#FFE14D",
    hook: "Hàng hot về rồi nè cả nhà ơi!",
    transitions: ["slide", "zoom", "slide", "wipe"],
    anim: "pop",
    shadow: true,
    caption: { size: 0.042, position: 0.88, color: "#FFFFFF", background: "#00000099", bold: true },
  },
  {
    id: "sang-trong",
    name: "Sang trọng",
    note: "Đen vàng, chữ có chân, chuyển mềm",
    bg: ["#16130E", "#3A2F1E"],
    accent: "#E8C77A",
    accentInk: "#16130E",
    ink: "#F8F1E3",
    tag: "CAO CẤP",
    tagFill: "#E8C77A",
    tagInk: "#16130E",
    hook: "Một món đáng để sở hữu.",
    font: "Playfair Display",
    transitions: ["fade", "dip", "fade", "dip"],
    anim: "fade",
    shadow: true,
    caption: { size: 0.04, position: 0.88, color: "#F8F1E3", background: "#00000080", font: "Playfair Display" },
  },
  {
    id: "de-thuong",
    name: "Dễ thương",
    note: "Hồng bạc hà, chữ tròn, nhẹ nhàng",
    bg: ["#FFD1E3", "#BDEFE0"],
    accent: "#FF5C9A",
    accentInk: "#FFFFFF",
    ink: "#3B2547",
    tag: "SIÊU XINH",
    tagFill: "#FFFFFF",
    tagInk: "#FF5C9A",
    hook: "Xinh xỉu luôn cả nhà ơi!",
    font: "Nunito",
    transitions: ["fade", "slide", "fade", "zoom"],
    anim: "rise",
    shadow: false,
    caption: { size: 0.042, position: 0.88, color: "#3B2547", background: "#FFFFFFCC", bold: true, font: "Nunito" },
  },
];

export const productStyle = (id: ProductStyleId) => PRODUCT_STYLES.find((s) => s.id === id) ?? PRODUCT_STYLES[0];

export type ProductInfo = {
  name: string;
  /** As typed: "199000", "199k", "199.000đ". */
  price: string;
  oldPrice: string;
  points: string[];
  offer: string;
  cta: string;
  style: ProductStyleId;
};

export const DEFAULT_CTA = "Bấm vào giỏ hàng để đặt ngay nhé!";

export type LineRole = "hook" | "name" | "point" | "price" | "offer" | "cta";
export type ScriptLine = { role: LineRole; text: string };

export const ROLE_LABEL: Record<LineRole, string> = {
  hook: "Mở đầu",
  name: "Tên sản phẩm",
  point: "Điểm nổi bật",
  price: "Giá",
  offer: "Ưu đãi",
  cta: "Kêu gọi đặt hàng",
};

/** A price as typed, in đồng, or null. "199k" is 199000, "1,2tr" is 1200000. */
export function parsePrice(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const m = t.match(/^(\d+(?:[.,]\d+)*)(k|nghìn|ngàn|tr|triệu|m)?(đ|d|vnd|vnđ)?$/);
  if (!m) return null;
  const unit = m[2];
  let num: number;
  if (unit) {
    // With a unit, a comma or dot is a decimal mark: "1,2tr".
    num = parseFloat(m[1].replace(",", "."));
    num *= unit === "k" || unit === "nghìn" || unit === "ngàn" ? 1000 : 1_000_000;
  } else {
    // Without one, dots and commas group thousands: "199.000".
    num = parseInt(m[1].replace(/[.,]/g, ""), 10);
  }
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/** 199000 → "199.000đ". */
export const showPrice = (n: number) => `${n.toLocaleString("vi-VN").replace(/,/g, ".")}đ`;

/** A price the way a person says it, so every voice reads it right: 199000 → "199 nghìn đồng". */
export function sayPrice(n: number): string {
  const tr = Math.floor(n / 1_000_000);
  const ng = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (tr) parts.push(`${tr} triệu`);
  if (ng) parts.push(`${ng} nghìn`);
  if (rest) parts.push(`${rest}`);
  return `${parts.join(" ") || "0"} đồng`;
}

/** Percent off, or null when there is no real discount. */
export function discount(price: number | null, old: number | null): number | null {
  if (!price || !old || old <= price) return null;
  const pct = Math.round((1 - price / old) * 100);
  return pct >= 1 ? pct : null;
}

const sentence = (s: string) => {
  const t = s.trim();
  if (!t) return t;
  const first = t[0].toLocaleUpperCase("vi-VN") + t.slice(1);
  return /[.!?…]$/.test(first) ? first : `${first}.`;
};

/** The spoken script, one sentence a line, from what the user typed. */
export function writeScript(p: ProductInfo): ScriptLine[] {
  const style = productStyle(p.style);
  const lines: ScriptLine[] = [{ role: "hook", text: style.hook }];
  if (p.name.trim()) lines.push({ role: "name", text: sentence(`Đây là ${p.name.trim()}`) });
  for (const pt of p.points.map((x) => x.trim()).filter(Boolean).slice(0, 4)) lines.push({ role: "point", text: sentence(pt) });
  const price = parsePrice(p.price);
  const pct = discount(price, parsePrice(p.oldPrice));
  if (price) {
    lines.push({
      role: "price",
      text: pct ? `Giá chỉ ${sayPrice(price)}, giảm ${pct}% so với giá gốc.` : `Giá chỉ ${sayPrice(price)} thôi.`,
    });
  }
  if (p.offer.trim()) lines.push({ role: "offer", text: sentence(p.offer) });
  lines.push({ role: "cta", text: sentence(p.cta.trim() || DEFAULT_CTA) });
  return lines.filter((l) => l.text.length > 0);
}

/** How long a line takes to say without a voice to measure: about three syllables a second. */
export function estimateMs(line: string): number {
  const words = line.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1500, Math.round(words * 330 + 500));
}

/** Where each line starts and ends, from how long each one takes to say, with a short breath between. */
export function lineTimes(lens: number[], gap = 250): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let at = 300;
  for (const len of lens) {
    out.push({ start: at, end: at + len });
    at += len + gap;
  }
  return out;
}

/** Long text lines get a smaller font so they stay in the frame. */
const fit = (s: string, big: number, perLine: number) => (s.length <= perLine ? big : Math.max(Math.round(big * 0.62), Math.round((big * perLine) / s.length)));

/**
 * The commands for the whole video, as one undo step: the old timeline goes, then one scene
 * per photo, the text for each line, the voice (if any) and a subtitle for each line.
 */
/** The camera moves the scenes take in turn. */
const MOTIONS: ClipZoom[] = ["in", "pan_left", "out", "pan_up", "pan_right", "pan_down"];

export function productVideoCommands(opts: {
  info: ProductInfo;
  lines: ScriptLine[];
  /** How long each line takes, in ms (measured voice, or an estimate). */
  lens: number[];
  /** Photo asset ids, already framed for 9:16. */
  photos: string[];
  /** For each photo, its cut-out product to hover over it, if any. */
  floats?: (ClipFloat | null | undefined)[];
  /** Voice asset ids, one per line, or empty for no voice. */
  voices: string[];
  current: { clips: string[]; audio: string[]; layers: string[] };
}): Command[] {
  const { info, lines, lens, photos, voices, current, floats = [] } = opts;
  const style = productStyle(info.style);
  const times = lineTimes(lens);
  const spoken = times.length ? times[times.length - 1].end + 600 : 3000;
  const sceneMs = Math.max(1200, Math.round(spoken / Math.max(1, photos.length)));
  const total = Math.max(spoken, sceneMs * photos.length);
  const font = { ...(style.font ? { font: style.font } : {}), ...(style.shadow ? {} : { shadow: false }) };

  const commands: Command[] = [
    ...current.clips.map((id) => ({ op: "remove_clip", id }) as Command),
    ...current.audio.map((id) => ({ op: "remove_audio", id }) as Command),
    ...current.layers.map((id) => ({ op: "remove_layer", id }) as Command),
    { op: "set_canvas", width: PV_WIDTH, height: PV_HEIGHT, background: style.bg[1] },
    { op: "set_caption_style", style: style.caption },
  ];

  // Scenes: each photo gets an even share of the time, the camera moving a different way in each.
  photos.forEach((asset, i) => {
    const len = i === photos.length - 1 ? total - sceneMs * (photos.length - 1) : sceneMs;
    commands.push({
      op: "add_clip",
      clip: {
        id: `sp-canh-${i + 1}`,
        asset,
        in_ms: 0,
        out_ms: len,
        fit: "cover",
        zoom: MOTIONS[i % MOTIONS.length],
        ...(floats[i] ? { float: floats[i]! } : {}),
        ...(i > 0 ? { transition: { kind: style.transitions[(i - 1) % style.transitions.length], duration_ms: 450 } } : {}),
      },
    });
  });

  // On-screen text: short versions of what is said, in the band under the product.
  const layers: Layer[] = [];
  const at = (role: LineRole) => lines.findIndex((l) => l.role === role);
  const span = (i: number) => times[i] ?? { start: 0, end: total };
  const priceAt = at("price");
  const ctaAt = at("cta");
  const nameEnd = priceAt >= 0 ? span(priceAt).start : ctaAt >= 0 ? span(ctaAt).start : total;

  // The tag at the top, until the price comes in.
  const tagW = Math.max(300, style.tag.length * 34 + 90);
  const tagX = Math.round((PV_WIDTH - tagW) / 2);
  layers.push(pill("sp-tag-nen", tagX, 150, tagW, 96, style.tagFill, 0, nameEnd, "pop"));
  layers.push(text("sp-tag", 158, 80, style.tag, 50, style.tagInk, 0, nameEnd, "pop", { letter_spacing: 0.1, shadow: false, ...font }, tagX, tagW));

  const nameIdx = at("name");
  if (nameIdx >= 0) {
    const name = info.name.trim();
    layers.push(
      text("sp-ten", 1270, 170, name, fit(name, 96, 18), style.ink, span(nameIdx).start, nameEnd, style.anim, { ...font }),
    );
  }

  // Selling points, one at a time under the name, each on a soft panel.
  const points = info.points
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((x) => x[0].toLocaleUpperCase("vi-VN") + x.slice(1));
  lines.forEach((l, i) => {
    if (l.role !== "point") return;
    const k = lines.slice(0, i).filter((x) => x.role === "point").length;
    const pt = points[k] ?? l.text;
    const end = i + 1 < times.length ? times[i + 1].start : nameEnd;
    layers.push(pill(`sp-diem-${k + 1}-nen`, 90, 1450, PV_WIDTH - 180, 120, `${style.accent}E6`, span(i).start, Math.min(end, nameEnd), "slide"));
    layers.push(
      text(`sp-diem-${k + 1}`, 1468, 84, pt, fit(pt, 54, 26), style.accentInk, span(i).start, Math.min(end, nameEnd), "slide", { weight: "bold", shadow: false, ...font }, 110, PV_WIDTH - 220),
    );
  });

  // The price: a big badge, with the old price and percent off when there is one.
  const price = parsePrice(info.price);
  const old = parsePrice(info.oldPrice);
  const pct = discount(price, old);
  const offerAt = at("offer");
  if (priceAt >= 0 && price) {
    const from = span(priceAt).start;
    const to = ctaAt >= 0 ? span(ctaAt).start : total;
    layers.push(pill("sp-gia-nen", 150, 1290, 780, 190, style.accent, from, to, "pop"));
    layers.push(text("sp-gia", 1318, 134, showPrice(price), 104, style.accentInk, from + 80, to, "pop", { shadow: false, ...font }, 150, 780));
    if (pct && old) {
      layers.push(pill("sp-giam-nen", 800, 1200, 200, 120, "#E11D48", from + 250, to, "pop"));
      layers.push(text("sp-giam", 1222, 76, `-${pct}%`, 56, "#FFFFFF", from + 250, to, "pop", { shadow: false }, 800, 200));
      layers.push(
        text("sp-gia-goc", 1500, 70, `Giá gốc ${showPrice(old)}`, 44, style.ink, from + 400, to, "fade", { weight: "regular", ...font }),
      );
    }
  }

  // The offer sits at the top from when it is said to the end.
  if (offerAt >= 0) {
    const offer = info.offer.trim();
    const w = Math.min(PV_WIDTH - 120, Math.max(420, offer.length * 30 + 120));
    const x = Math.round((PV_WIDTH - w) / 2);
    layers.push(pill("sp-uudai-nen", x, 150, w, 110, style.tagFill, span(offerAt).start, total, "pop"));
    layers.push(text("sp-uudai", 162, 86, offer, fit(offer, 54, 22), style.tagInk, span(offerAt).start, total, "pop", { shadow: false, ...font }, x, w));
  }

  // The call to action to the end.
  if (ctaAt >= 0) {
    const from = span(ctaAt).start;
    layers.push(pill("sp-dat-nen", 190, 1300, 700, 170, style.accent, from, total, "zoom"));
    layers.push(text("sp-dat", 1322, 126, "Đặt ngay", 96, style.accentInk, from + 80, total, "zoom", { shadow: false, ...font }, 190, 700));
    layers.push(text("sp-dat-phu", 1495, 70, "Bấm giỏ hàng bên dưới", 44, style.ink, from + 300, total, "fade", { weight: "regular", ...font }));
  }
  for (const l of layers) commands.push({ op: "add_layer", layer: l });

  // The voice, one sound per line, each where its line starts.
  voices.forEach((asset, i) => {
    if (!times[i]) return;
    commands.push({ op: "add_audio", item: { id: `sp-giong-${i + 1}`, asset, start_ms: times[i].start, in_ms: 0, out_ms: lens[i] } });
  });

  // A subtitle for every line, so the video reads with the sound off.
  const captions: Caption[] = lines.map((l, i) => ({ id: `sp-pd-${i + 1}`, start_ms: span(i).start, end_ms: span(i).end, text: l.text }));
  commands.push({ op: "set_captions", captions });
  return commands;
}

/**
 * Frames one photo for 9:16: the style's gradient, a soft shadow, and the product in the middle
 * band, leaving room for the text above and below. With `cutout` (the photo with its background
 * taken away) the product floats on the gradient; without it the photo sits on a rounded card.
 * With `separate`, the cut-out product is left off the frame and returned on its own with its
 * place, so the video can draw it hovering over the background.
 */
export async function framePhoto(
  photo: ImageBitmap,
  style: ProductStyle,
  cutout?: ImageBitmap,
  separate = false,
): Promise<{ frame: Blob; product?: { blob: Blob; x: number; y: number; w: number; h: number } }> {
  const c = document.createElement("canvas");
  c.width = PV_WIDTH;
  c.height = PV_HEIGHT;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, PV_WIDTH * 0.3, PV_HEIGHT);
  grad.addColorStop(0, style.bg[0]);
  grad.addColorStop(1, style.bg[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, PV_WIDTH, PV_HEIGHT);
  // A soft glow behind the product.
  const glow = g.createRadialGradient(PV_WIDTH / 2, 800, 40, PV_WIDTH / 2, 800, 620);
  glow.addColorStop(0, "rgba(255,255,255,0.35)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, PV_WIDTH, PV_HEIGHT);

  const box = { x: 90, y: 330, w: PV_WIDTH - 180, h: 900 };
  const src = cutout ?? photo;
  const k = Math.min(box.w / src.width, box.h / src.height);
  const w = src.width * k;
  const h = src.height * k;
  const x = box.x + (box.w - w) / 2;
  const y = box.y + (box.h - h) / 2;
  if (cutout) {
    // A shadow on the "floor" under the product.
    g.save();
    g.fillStyle = "rgba(0,0,0,0.28)";
    g.filter = "blur(24px)";
    g.beginPath();
    g.ellipse(PV_WIDTH / 2, y + h - 10, w * 0.42, 34, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
    if (!separate) g.drawImage(cutout, x, y, w, h);
  } else {
    const r = 48;
    g.save();
    g.shadowColor = "rgba(0,0,0,0.35)";
    g.shadowBlur = 50;
    g.shadowOffsetY = 24;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = "#FFFFFF";
    g.fill();
    g.restore();
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.clip();
    g.drawImage(photo, x, y, w, h);
    g.restore();
  }
  const png = (cv: HTMLCanvasElement) =>
    new Promise<Blob>((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error("Không tạo được ảnh khung"))), "image/png"));
  const frame = await png(c);
  if (!cutout || !separate) return { frame };
  const p = document.createElement("canvas");
  p.width = Math.max(1, Math.round(w));
  p.height = Math.max(1, Math.round(h));
  p.getContext("2d")!.drawImage(cutout, 0, 0, p.width, p.height);
  return { frame, product: { blob: await png(p), x: x / PV_WIDTH, y: y / PV_HEIGHT, w: w / PV_WIDTH, h: h / PV_HEIGHT } };
}

/**
 * Frames a scene photo (a whole picture, such as one made in ChatGPT) for 9:16 without cutting
 * anything out: the photo, blurred and dimmed, fills the frame, and the photo itself sits on it
 * as large as it fits in the middle, so a square or tall picture loses nothing.
 */
export async function frameScene(photo: ImageBitmap): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = PV_WIDTH;
  c.height = PV_HEIGHT;
  const g = c.getContext("2d")!;
  const cover = Math.max(PV_WIDTH / photo.width, PV_HEIGHT / photo.height) * 1.1;
  g.filter = "blur(48px) brightness(0.7)";
  g.drawImage(photo, (PV_WIDTH - photo.width * cover) / 2, (PV_HEIGHT - photo.height * cover) / 2, photo.width * cover, photo.height * cover);
  g.filter = "none";
  const box = { x: 0, y: 260, w: PV_WIDTH, h: 1180 };
  const k = Math.min(box.w / photo.width, box.h / photo.height);
  const w = photo.width * k;
  const h = photo.height * k;
  g.drawImage(photo, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
  return await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Không tạo được ảnh khung"))), "image/png"));
}

