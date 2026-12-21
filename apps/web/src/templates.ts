// Templates for the occasions shops sell around, drawn for SGM Studio. Each one is built
// from the brand kit (colours, fonts, logo), so it starts out in the shop's own look.
// Occasion templates (Tết, 8/3, 20/10) keep their traditional colours and only take the
// fonts and logo.
import type { Brand } from "./brand.ts";
import { STICKERS } from "./stickers.ts";
import type { Layer, SgmDocument, TextContent } from "./types.ts";

export type TemplateInfo = { id: string; name: string; note: string };
type Ctx = { brand: Brand; hasProduct: boolean; hasLogo: boolean };

let seq = 0;
const id = (p: string) => `${p}-${++seq}`;

function text(
  name: string,
  frame: [number, number, number, number],
  value: string,
  size: number,
  color: string,
  font: string,
  extra: Partial<TextContent> & Pick<Layer, "shadow" | "rotation"> = {},
): Layer {
  const { shadow, rotation, ...content } = extra;
  const [x, y, w, h] = frame;
  return {
    id: id("text"),
    name,
    frame: { x, y, w, h },
    ...(rotation ? { rotation } : {}),
    ...(shadow ? { shadow } : {}),
    type: "text",
    text: value,
    font_size: size,
    color,
    weight: "extra_bold",
    align: "center",
    line_height: 1.2,
    font,
    ...content,
  };
}

function rect(name: string, frame: [number, number, number, number], fill: string, radius = 0, rotation = 0): Layer {
  const [x, y, w, h] = frame;
  return {
    id: id("rect"),
    name,
    frame: { x, y, w, h },
    ...(rotation ? { rotation } : {}),
    type: "shape",
    shape: "rect",
    fill,
    ...(radius ? { corner_radius: radius } : {}),
  };
}

function ellipse(name: string, frame: [number, number, number, number], fill: string): Layer {
  const [x, y, w, h] = frame;
  return { id: id("ellipse"), name, frame: { x, y, w, h }, type: "shape", shape: "ellipse", fill };
}

function sticker(stickerId: string, frame: [number, number, number, number], color?: string, rotation = 0): Layer {
  const st = STICKERS.find((s) => s.id === stickerId)!;
  const [x, y, w, h] = frame;
  const paths = color ? st.content.paths.map((p) => (p.fill ? { ...p, fill: color } : p)) : st.content.paths;
  return {
    id: id(stickerId),
    name: st.name,
    frame: { x, y, w, h },
    ...(rotation ? { rotation } : {}),
    ...st.content,
    paths,
  };
}

/** A banner ribbon in a wide view box, so it stretches across a wide frame. */
function wideRibbon(frame: [number, number, number, number], color: string): Layer {
  const [x, y, w, h] = frame;
  return {
    id: id("ribbon"),
    name: "Băng rôn",
    frame: { x, y, w, h },
    type: "vector",
    view_box: [300, 100],
    paths: [
      { d: "M0 30H50V90H0L16 60Z", fill: "#00000033" },
      { d: "M300 30H250V90H300L284 60Z", fill: "#00000033" },
      { d: "M30 78L50 90V78Z", fill: "#00000059" },
      { d: "M270 78L250 90V78Z", fill: "#00000059" },
      { d: "M0 30H50V90H0L16 60Z", fill: color + "CC" },
      { d: "M300 30H250V90H300L284 60Z", fill: color + "CC" },
      { d: "M30 10H270V78H30Z", fill: color },
    ],
  };
}

/** The product photo, or a grey box to swap for one ("Thay ảnh"). */
function product(ctx: Ctx, frame: [number, number, number, number]): Layer[] {
  const [x, y, w, h] = frame;
  if (ctx.hasProduct) {
    return [
      {
        id: id("image"),
        name: "Ảnh sản phẩm",
        frame: { x, y, w, h },
        shadow: { color: "#00000040", x: 0, y: 14, blur: 16 },
        type: "image",
        asset: "product",
        fit: "contain",
      },
    ];
  }
  return [
    rect("Chỗ đặt ảnh sản phẩm", frame, "#E5E7EB", 32),
    text("Gợi ý ảnh", [x, y + h / 2 - 30, w, 60], "Ảnh sản phẩm", 40, "#6B7280", "", { weight: "bold" }),
  ];
}

function logo(ctx: Ctx, frame: [number, number, number, number]): Layer[] {
  if (!ctx.hasLogo) return [];
  const [x, y, w, h] = frame;
  return [{ id: id("logo"), name: "Logo", frame: { x, y, w, h }, type: "image", asset: "brand-logo", fit: "contain" }];
}

const doc = (width: number, height: number, background: string, layers: Layer[]): SgmDocument => ({
  version: 1,
  width,
  height,
  background,
  layers,
});

const BUILDERS: Record<string, { info: TemplateInfo; build: (c: Ctx) => SgmDocument }> = {
  sale: {
    info: { id: "sale", name: "Siêu sale", note: "Ngày sale đôi 11.11, 12.12, vuông" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1080, b.primary, [
        ellipse("Vòng sáng", [-200, -260, 820, 820], "#FFFFFF22"),
        ...logo(c, [60, 50, 160, 110]),
        text("Tiêu đề", [60, 170, 960, 150], "SIÊU SALE", 150, "#FFFFFF", b.heading, {
          stroke: { color: b.dark, width: 10 },
          shadow: { color: "#00000055", x: 0, y: 10, blur: 8 },
        }),
        text("Ngày sale", [60, 340, 960, 90], "12.12", 96, b.accent, b.heading, { stroke: { color: b.dark, width: 6 } }),
        ...product(c, [300, 470, 480, 400]),
        sticker("sale-burst", [700, 640, 320, 320], undefined, -8),
        text("Giá", [700, 735, 320, 130], "chỉ\n199k", 64, b.dark, b.heading, { rotation: -8, line_height: 1.05 }),
        rect("Dải cuối", [0, 960, 1080, 120], b.dark),
        text("Lời kêu gọi", [0, 990, 1080, 60], "Mua ngay, số lượng có hạn!", 44, "#FFFFFF", b.body, { weight: "bold" }),
      ]);
    },
  },
  flash: {
    info: { id: "flash", name: "Flash sale", note: "Story 9:16 cho TikTok, Reels" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1920, b.dark, [
        sticker("bolt", [60, 120, 220, 220], b.accent, -12),
        sticker("bolt", [800, 260, 200, 200], b.accent, 14),
        ...logo(c, [440, 80, 200, 120]),
        text("Tiêu đề", [40, 380, 1000, 300], "FLASH\nSALE", 200, b.accent, b.heading, {
          line_height: 1.0,
          shadow: { color: "#00000080", x: 0, y: 12, blur: 10 },
        }),
        text("Thời gian", [40, 820, 1000, 80], "Chỉ trong hôm nay", 64, "#FFFFFF", b.body, { weight: "bold" }),
        ...product(c, [190, 940, 700, 600]),
        rect("Nút", [190, 1620, 700, 150], b.primary, 75),
        text("Giảm giá", [190, 1648, 700, 100], "GIẢM ĐẾN 50%", 72, "#FFFFFF", b.heading),
      ]);
    },
  },
  new: {
    info: { id: "new", name: "Hàng mới về", note: "Story 9:16 giới thiệu sản phẩm" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1920, b.light, [
        ellipse("Nền tròn", [90, 500, 900, 900], b.primary + "26"),
        ...logo(c, [60, 60, 200, 130]),
        text("Tiêu đề", [60, 200, 960, 160], "HÀNG MỚI VỀ", 128, b.primary, b.heading),
        text("Mô tả", [60, 380, 960, 80], "Đồ chơi an toàn cho bé, giao nhanh toàn quốc", 44, b.dark, b.body, {
          weight: "regular",
        }),
        ...product(c, [140, 560, 800, 780]),
        sticker("sparkle", [80, 520, 160, 160], b.accent),
        sticker("sparkle", [860, 1220, 140, 140], b.accent),
        sticker("bubble", [300, 1440, 480, 300]),
        text("Lời kêu gọi", [330, 1500, 420, 120], "Đặt ngay\nhôm nay!", 56, b.dark, b.heading, { line_height: 1.1 }),
      ]);
    },
  },
  freeship: {
    info: { id: "freeship", name: "Freeship", note: "Banner ngang 1200×628" },
    build: (c) => {
      const b = c.brand;
      return doc(1200, 628, b.primary, [
        rect("Khối sáng", [-80, 380, 1360, 400], "#FFFFFF1F", 0, -4),
        ...logo(c, [40, 30, 150, 100]),
        wideRibbon([100, 110, 1000, 300], b.accent),
        text("Tiêu đề", [200, 175, 800, 130], "FREESHIP", 120, b.dark, b.heading),
        text("Điều kiện", [100, 420, 1000, 70], "Cho đơn từ 99k, toàn quốc", 56, "#FFFFFF", b.body, { weight: "bold" }),
        sticker("arrow", [960, 480, 160, 110], "#FFFFFF"),
      ]);
    },
  },
  tet: {
    info: { id: "tet", name: "Tết", note: "Chúc mừng năm mới, vuông, đỏ và vàng" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1080, "#B91C1C", [
        ellipse("Vầng sáng", [140, 140, 800, 800], "#DC2626"),
        sticker("flower", [40, 40, 180, 180], "#FACC15"),
        sticker("flower", [870, 60, 150, 150], "#FACC15"),
        sticker("flower", [880, 860, 170, 170], "#FACC15"),
        sticker("lixi", [60, 700, 220, 300], undefined, -12),
        text("Lời chúc", [60, 200, 960, 300], "Chúc Mừng\nNăm Mới", 140, "#FDE68A", "Dancing Script", {
          weight: "bold",
          line_height: 1.05,
          shadow: { color: "#7F1D1D", x: 0, y: 8, blur: 6 },
        }),
        text("Ưu đãi", [140, 560, 800, 90], "Lì xì đầu năm, giảm 20%", 60, "#FFFFFF", b.body, { weight: "bold" }),
        rect("Nút", [290, 700, 500, 110], "#FACC15", 55),
        text("Mã", [290, 718, 500, 80], "Mã: TET2027", 52, "#7F1D1D", b.heading),
        ...logo(c, [830, 700, 200, 120]),
      ]);
    },
  },
  women: {
    info: { id: "women", name: "Mùng 8/3", note: "Quốc tế Phụ nữ, dọc 4:5, hồng" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1350, "#FCE7F3", [
        sticker("heart", [60, 60, 200, 200], "#F472B6", -10),
        sticker("heart", [860, 140, 160, 160], "#EC4899", 12),
        sticker("flower", [800, 1080, 220, 220], "#F9A8D4"),
        text("Ngày", [60, 260, 960, 200], "8/3", 220, "#DB2777", "Playfair Display", { weight: "bold" }),
        text("Lời chúc", [60, 500, 960, 160], "Gửi yêu thương\nđến phái đẹp", 72, "#831843", "Dancing Script", {
          weight: "bold",
          line_height: 1.1,
        }),
        text("Ưu đãi", [60, 740, 960, 90], "Giảm 20% toàn shop", 64, "#FFFFFF", b.heading, {
          stroke: { color: "#DB2777", width: 8 },
        }),
        ...product(c, [300, 880, 480, 380]),
        ...logo(c, [60, 1180, 200, 120]),
      ]);
    },
  },
  vnwomen: {
    info: { id: "vnwomen", name: "Mùng 20/10", note: "Phụ nữ Việt Nam, vuông, hoa" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1080, "#FFF1F2", [
        ellipse("Vòng hoa", [190, 160, 700, 700], "#FECDD3"),
        sticker("flower", [120, 120, 200, 200], "#FB7185"),
        sticker("flower", [760, 120, 200, 200], "#F472B6"),
        sticker("flower", [440, 760, 200, 200], "#FDA4AF"),
        text("Ngày", [60, 300, 960, 200], "20.10", 200, "#BE123C", "Playfair Display", { weight: "bold" }),
        text("Lời chúc", [60, 540, 960, 120], "Chúc mẹ, chúc chị, chúc em", 60, "#881337", "Dancing Script", {
          weight: "bold",
        }),
        text("Ưu đãi", [60, 660, 960, 80], "Tặng thiệp cho mọi đơn hàng", 48, "#881337", b.body, { weight: "bold" }),
        ...logo(c, [440, 950, 200, 110]),
      ]);
    },
  },
  thanks: {
    info: { id: "thanks", name: "Cảm ơn khách", note: "Thiệp cảm ơn gửi kèm đơn, vuông" },
    build: (c) => {
      const b = c.brand;
      return doc(1080, 1080, b.light, [
        rect("Khung thiệp", [60, 60, 960, 960], "#FFFFFF", 48),
        rect("Viền thiệp", [100, 100, 880, 880], b.primary + "1A", 36),
        sticker("smile", [400, 150, 280, 280]),
        text("Cảm ơn", [120, 470, 840, 140], "Cảm ơn bạn!", 120, b.primary, "Dancing Script", { weight: "bold" }),
        text("Lời nhắn", [120, 640, 840, 160], "Cảm ơn bạn đã tin tưởng và ủng hộ shop.\nHẹn gặp lại bạn ở đơn sau nhé!", 38, b.dark, b.body, {
          weight: "regular",
          line_height: 1.35,
        }),
        sticker("heart", [140, 820, 110, 110], b.primary, -12),
        sticker("heart", [830, 820, 110, 110], b.accent, 12),
        ...logo(c, [440, 840, 200, 120]),
      ]);
    },
  },
};

export const TEMPLATES: TemplateInfo[] = Object.values(BUILDERS).map((t) => t.info);

/** A template's document for this brand. Layer ids are fresh on every call. */
export function buildTemplate(templateId: string, brand: Brand, hasProduct: boolean, hasLogo: boolean): SgmDocument {
  const t = BUILDERS[templateId];
  if (!t) throw new Error(`Không có mẫu ${templateId}`);
  seq = 0;
  return t.build({ brand, hasProduct, hasLogo });
}
