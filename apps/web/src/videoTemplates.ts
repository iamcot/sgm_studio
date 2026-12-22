// Video templates: a few ready-made edits for a shop's short videos. Each has empty scenes to
// fill with the user's own videos or photos, plus text, transitions and timing already set.
// Few and well made, on purpose: each one is a full edit, not a background to fill in.
import type { AnimKind, CaptionStyle, ClipZoom, Command, Layer, TransitionKind } from "./types";

export type VideoTemplate = {
  id: string;
  name: string;
  /** What it suits, in a few words. */
  note: string;
  /** Colours for its card in the list. */
  card: [string, string];
  background: string;
  /** The scenes, in order: how long each shows and how it comes in. */
  scenes: { ms: number; transition?: TransitionKind; zoom?: ClipZoom }[];
  layers: Layer[];
  caption_style?: CaptionStyle;
};

const W = 1080;

type TextOpts = {
  weight?: "regular" | "bold" | "extra_bold";
  font?: string;
  stroke?: { color: string; width: number };
  letter_spacing?: number;
  shadow?: boolean;
};

/** A text layer across the frame's width, showing from `from` to `to` ms. */
export function text(
  id: string,
  y: number,
  h: number,
  value: string,
  size: number,
  color: string,
  from: number,
  to: number,
  anim: AnimKind,
  opts: TextOpts = {},
  x = 60,
  w = W - 120,
): Layer {
  const layer: Layer = {
    id,
    name: value,
    frame: { x, y, w, h },
    type: "text",
    text: value,
    font_size: size,
    color,
    weight: opts.weight ?? "extra_bold",
    align: "center",
    ...(opts.font ? { font: opts.font } : {}),
    ...(opts.stroke ? { stroke: opts.stroke } : {}),
    ...(opts.letter_spacing ? { letter_spacing: opts.letter_spacing } : {}),
    ...(opts.shadow === false ? {} : { shadow: { color: "#00000080", x: 0, y: 6, blur: 18 } }),
    time: { start_ms: from, end_ms: to },
    anim_in: { kind: anim, duration_ms: anim === "type" ? 700 : 350 },
    anim_out: { kind: "fade", duration_ms: 200 },
  };
  return layer;
}

/** A rounded panel behind a text, same timing. */
export function pill(id: string, x: number, y: number, w: number, h: number, fill: string, from: number, to: number, anim: AnimKind): Layer {
  return {
    id,
    name: "Nền chữ",
    frame: { x, y, w, h },
    type: "shape",
    shape: "rect",
    fill,
    corner_radius: Math.round(h / 2),
    time: { start_ms: from, end_ms: to },
    anim_in: { kind: anim, duration_ms: 350 },
    anim_out: { kind: "fade", duration_ms: 200 },
  };
}

export const VIDEO_TEMPLATES: VideoTemplate[] = [
  {
    id: "ra-mat",
    name: "Ra mắt sản phẩm",
    note: "15 giây, 4 cảnh: món mới, điểm hay, dịch vụ shop, lời mời mua",
    card: ["#0f172a", "#f43f5e"],
    background: "#0B0B0F",
    scenes: [
      { ms: 3500, zoom: "in" },
      { ms: 3500, transition: "slide" },
      { ms: 4000, transition: "zoom", zoom: "in" },
      { ms: 4000, transition: "dip" },
    ],
    layers: [
      pill("mau-tag-nen", 390, 220, 300, 90, "#F43F5E", 0, 3500, "pop"),
      text("mau-tag", 225, 80, "MỚI VỀ", 48, "#FFFFFF", 0, 3500, "pop", { letter_spacing: 0.12, shadow: false }, 390, 300),
      text("mau-ten", 1320, 300, "Tên sản phẩm của shop", 104, "#FFFFFF", 300, 3500, "rise"),
      text("mau-diem", 1380, 200, "Gỗ tự nhiên, an toàn cho bé", 68, "#FFFFFF", 3600, 7000, "rise", { weight: "bold" }),
      pill("mau-dichvu-nen", 170, 1320, 740, 170, "#FACC15", 7100, 11000, "pop"),
      text("mau-dichvu", 1345, 130, "Gói quà tận tay", 88, "#111111", 7200, 11000, "pop", { shadow: false }, 170, 740),
      text("mau-moi", 1240, 160, "Đặt ngay hôm nay", 104, "#FFFFFF", 11100, 15000, "zoom"),
      text("mau-link", 1420, 80, "Bấm vào giỏ hàng bên dưới", 44, "#E5E7EB", 11500, 15000, "fade", { weight: "regular" }),
    ],
  },
  {
    id: "sale",
    name: "Lướt nhanh",
    note: "10 giây, 5 cảnh lướt nhanh, chữ to, hợp hàng mới về",
    card: ["#b91c1c", "#facc15"],
    background: "#B91C1C",
    scenes: [
      { ms: 2000, zoom: "in" },
      { ms: 2000, transition: "slide" },
      { ms: 2000, transition: "slide" },
      { ms: 2000, transition: "slide" },
      { ms: 2000, transition: "wipe" },
    ],
    layers: [
      text("mau-sale", 760, 320, "MỚI VỀ", 200, "#FACC15", 0, 2000, "type", { stroke: { color: "#111111", width: 10 } }),
      pill("mau-giam-nen", 110, 1300, 860, 190, "#DC2626", 2000, 6000, "pop"),
      text("mau-giam", 1330, 140, "MẪU MỚI NHẤT", 104, "#FFFFFF", 2100, 6000, "pop", { shadow: false }, 110, 860),
      text("mau-han", 1340, 140, "Tư vấn tận tình", 88, "#FFFFFF", 6000, 8000, "rise"),
      pill("mau-mua-nen", 240, 1320, 600, 160, "#FACC15", 8000, 10000, "pop"),
      text("mau-mua", 1340, 120, "Xem ngay", 92, "#111111", 8100, 10000, "pop", { shadow: false }, 240, 600),
    ],
  },
  {
    id: "dap-hop",
    name: "Đập hộp",
    note: "20 giây, 4 bước: mở hộp, cận cảnh, dùng thử, cảm nhận",
    card: ["#134e4a", "#0d9488"],
    background: "#F5F5F4",
    scenes: [
      { ms: 5000 },
      { ms: 5000, transition: "fade" },
      { ms: 5000, transition: "fade" },
      { ms: 5000, transition: "fade" },
    ],
    layers: [
      pill("mau-b1-nen", 60, 160, 440, 100, "#0D9488", 0, 5000, "slide"),
      text("mau-b1", 172, 76, "1 · Mở hộp", 52, "#FFFFFF", 0, 5000, "slide", { shadow: false }, 60, 440),
      pill("mau-b2-nen", 60, 160, 440, 100, "#0D9488", 5000, 10000, "slide"),
      text("mau-b2", 172, 76, "2 · Cận cảnh", 52, "#FFFFFF", 5000, 10000, "slide", { shadow: false }, 60, 440),
      pill("mau-b3-nen", 60, 160, 440, 100, "#0D9488", 10000, 15000, "slide"),
      text("mau-b3", 172, 76, "3 · Dùng thử", 52, "#FFFFFF", 10000, 15000, "slide", { shadow: false }, 60, 440),
      pill("mau-b4-nen", 60, 160, 440, 100, "#0D9488", 15000, 20000, "slide"),
      text("mau-b4", 172, 76, "4 · Cảm nhận", 52, "#FFFFFF", 15000, 20000, "slide", { shadow: false }, 60, 440),
      text("mau-ket", 1380, 200, "Đáng tiền không? Có!", 88, "#FFFFFF", 16000, 20000, "pop"),
    ],
    caption_style: { size: 0.048, position: 0.8, color: "#FFFFFF", background: "#0D9488CC", bold: true },
  },
  {
    id: "ke-chuyen",
    name: "Kể chuyện 3 cảnh",
    note: "12 giây, nhẹ nhàng: một ngày ở shop, gói hàng, gửi tới khách",
    card: ["#451a03", "#b45309"],
    background: "#1C1917",
    scenes: [
      { ms: 4000, zoom: "in" },
      { ms: 4000, transition: "fade", zoom: "out" },
      { ms: 4000, transition: "dip", zoom: "in" },
    ],
    layers: [
      text("mau-c1", 1400, 160, "Một ngày ở shop", 96, "#FFFFFF", 300, 4000, "fade", { font: "Playfair Display", weight: "bold" }),
      text("mau-c2", 1400, 160, "Gói từng đơn thật kỹ", 84, "#FFFFFF", 4300, 8000, "fade", { font: "Playfair Display", weight: "bold" }),
      text("mau-c3", 1380, 200, "Gửi tới bạn", 130, "#FDE68A", 8300, 12000, "fade", { font: "Dancing Script", weight: "bold" }),
    ],
  },
];

/** Scene asset ids: an empty scene points at a file that isn't there yet. */
export const isEmptyScene = (asset: string) => asset.startsWith("scene-");

/** Total length of a template. */
export const templateMs = (t: VideoTemplate) => t.scenes.reduce((n, s) => n + s.ms, 0);

/**
 * Commands that turn the current video into this template, as one undo step: the old clips,
 * sounds, subtitles and layers go, the template's empty scenes and text come in.
 */
export function templateCommands(
  t: VideoTemplate,
  current: { clips: string[]; audio: string[]; layers: string[] },
  size: { width: number; height: number },
): Command[] {
  const commands: Command[] = [
    ...current.clips.map((id) => ({ op: "remove_clip", id }) as Command),
    ...current.audio.map((id) => ({ op: "remove_audio", id }) as Command),
    ...current.layers.map((id) => ({ op: "remove_layer", id }) as Command),
    { op: "set_captions", captions: [] },
    { op: "set_caption_style", style: t.caption_style ?? null },
    { op: "set_canvas", width: size.width, height: size.height, background: t.background },
  ];
  t.scenes.forEach((s, i) => {
    commands.push({
      op: "add_clip",
      clip: {
        id: `canh-${i + 1}`,
        asset: `scene-${t.id}-${i + 1}`,
        in_ms: 0,
        out_ms: s.ms,
        fit: "cover",
        ...(s.zoom ? { zoom: s.zoom } : {}),
        ...(s.transition && i > 0 ? { transition: { kind: s.transition, duration_ms: 500 } } : {}),
      },
    });
  });
  // The panels go under their text: added first, they sit lower.
  for (const l of t.layers) commands.push({ op: "add_layer", layer: l });
  return commands;
}
