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

type Box = {
  radius?: number;
  stroke?: [string, number];
  shadow?: Layer["shadow"];
  rotation?: number;
  ellipse?: boolean;
};

/** A rectangle or ellipse with an optional outline and shadow (hard shadows have blur 0). */
function box(name: string, frame: [number, number, number, number], fill: string, o: Box = {}): Layer {
  const [x, y, w, h] = frame;
  return {
    id: id(o.ellipse ? "ellipse" : "rect"),
    name,
    frame: { x, y, w, h },
    ...(o.rotation ? { rotation: o.rotation } : {}),
    ...(o.shadow ? { shadow: o.shadow } : {}),
    type: "shape",
    shape: o.ellipse ? "ellipse" : "rect",
    fill,
    ...(o.radius ? { corner_radius: o.radius } : {}),
    ...(o.stroke ? { stroke: { color: o.stroke[0], width: o.stroke[1] } } : {}),
  };
}

type Ink = { fill?: string; stroke?: [string, number] };

/** Drawn paths in the frame's own pixels (the view box is the frame size). */
function draw(name: string, frame: [number, number, number, number], paths: [string, Ink][], rotation = 0): Layer {
  const [x, y, w, h] = frame;
  return {
    id: id("draw"),
    name,
    frame: { x, y, w, h },
    ...(rotation ? { rotation } : {}),
    type: "vector",
    view_box: [w, h],
    paths: paths.map(([d, ink]) => ({
      d,
      ...(ink.fill ? { fill: ink.fill } : {}),
      ...(ink.stroke ? { stroke: { color: ink.stroke[0], width: ink.stroke[1] } } : {}),
    })),
  };
}

/** Evenly spaced lines across a w×h box, as one path. */
function gridPath(w: number, h: number, step: number): string {
  let d = "";
  for (let x = step; x < w; x += step) d += `M${x} 0V${h}`;
  for (let y = step; y < h; y += step) d += `M0 ${y}H${w}`;
  return d;
}

/** A small hand-drawn looking circle-ish blob, made of four curves that miss each other a little. */
function blob(cx: number, cy: number, r: number, wobble = 0.08): string {
  const k = 0.56 * r;
  const a = r * (1 + wobble);
  const b = r * (1 - wobble);
  return (
    `M${cx} ${cy - a}` +
    `C${cx + k} ${cy - a} ${cx + b} ${cy - k} ${cx + b} ${cy}` +
    `C${cx + b} ${cy + k} ${cx + k} ${cy + a} ${cx} ${cy + a}` +
    `C${cx - k} ${cy + a} ${cx - a} ${cy + k} ${cx - a} ${cy}` +
    `C${cx - a} ${cy - k} ${cx - k} ${cy - b} ${cx + 4} ${cy - b}Z`
  );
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
  blueprint: {
    info: { id: "blueprint", name: "Bản vẽ kỹ thuật", note: "Khoe từng chi tiết sản phẩm, dọc 4:5" },
    build: (c) => {
      const b = c.brand;
      const ink = "#E0F2FE";
      const line: Ink = { stroke: [ink, 3] };
      const dot = (x: number, y: number): [string, Ink] => [blob(x, y, 9, 0), { fill: ink }];
      const label = (n: string, title: string, x: number, y: number, align: "left" | "right"): Layer[] => [
        text(`Số ${n}`, [x, y, 260, 44], n, 34, b.accent, b.heading, { align, letter_spacing: 0.1 }),
        text(`Chi tiết ${n}`, [x, y + 44, 260, 90], title, 34, ink, b.body, { align, weight: "bold", line_height: 1.2 }),
      ];
      return doc(1080, 1350, "#1E3A8A", [
        draw("Lưới", [0, 0, 1080, 1350], [[gridPath(1080, 1350, 54), { stroke: ["#FFFFFF1A", 2] }]]),
        box("Khung bản vẽ", [40, 40, 1000, 1270], "#00000000", { stroke: [ink, 3] }),
        text("Nhãn", [80, 80, 700, 50], "BẢN VẼ CHI TIẾT · SỐ 01", 30, ink, b.body, {
          align: "left",
          weight: "bold",
          letter_spacing: 0.18,
        }),
        text("Tên sản phẩm", [80, 130, 920, 120], "XE ĐỊA HÌNH X1", 104, "#FFFFFF", b.heading, { align: "left" }),
        ...product(c, [250, 360, 580, 520]),
        draw(
          "Đường chỉ dẫn",
          [0, 0, 1080, 1350],
          [
            ["M330 470L220 430H90", line],
            dot(330, 470),
            ["M760 520L880 460H990", line],
            dot(760, 520),
            ["M440 820L330 970H90", line],
            dot(440, 820),
            // Dimension line with arrow heads under the product.
            ["M250 960H830M250 935V985M830 935V985", line],
            ["M250 960L280 948V972ZM830 960L800 948V972Z", { fill: ink }],
          ],
        ),
        ...label("01", "Khung nhựa chống va đập", 90, 290, "left"),
        ...label("02", "Pin sạc USB-C, chạy 40 phút", 730, 320, "right"),
        ...label("03", "Bánh cao su bám mọi địa hình", 90, 985, "left"),
        text("Kích thước", [440, 975, 200, 50], "32 cm", 38, ink, b.body, { weight: "bold" }),
        box("Khung tên", [600, 1110, 400, 160], "#00000000", { stroke: [ink, 3] }),
        draw("Chia ô", [600, 1110, 400, 160], [["M0 70H400", line]]),
        text("Tỉ lệ", [620, 1122, 360, 46], "GIÁ BÁN", 28, ink, b.body, { align: "left", weight: "bold", letter_spacing: 0.18 }),
        text("Giá", [620, 1180, 360, 80], "399.000đ", 64, b.accent, b.heading, { align: "left" }),
        ...logo(c, [80, 1150, 200, 120]),
      ]);
    },
  },
  scanner: {
    info: { id: "scanner", name: "Camera săn deal", note: "Flash deal kiểu màn hình camera, vuông" },
    build: (c) => {
      const b = c.brand;
      const acid = "#A3E635";
      const corner = (x: number, y: number, sx: number, sy: number) => `M${x} ${y + sy * 70}V${y}H${x + sx * 70}`;
      return doc(1080, 1080, "#0B0B0C", [
        draw("Vạch quét", [0, 0, 1080, 1080], [[gridPath(1080, 1080, 6).replace(/M\d+ 0V1080/g, ""), { stroke: ["#FFFFFF08", 2] }]]),
        draw(
          "Góc khung hình",
          [0, 0, 1080, 1080],
          [[corner(40, 40, 1, 1) + corner(1040, 40, -1, 1) + corner(40, 1040, 1, -1) + corner(1040, 1040, -1, -1), { stroke: ["#FFFFFF", 5] }]],
        ),
        box("Chấm ghi hình", [80, 82, 30, 30], "#EF4444", { ellipse: true }),
        text("Ghi hình", [122, 72, 200, 50], "REC", 38, "#FFFFFF", b.body, { align: "left", weight: "bold", letter_spacing: 0.12 }),
        text("Giờ", [560, 74, 440, 50], "22.12.2026  20:00:00", 32, "#FFFFFF", b.body, {
          align: "right",
          weight: "bold",
          letter_spacing: 0.08,
        }),
        ...product(c, [270, 250, 540, 460]),
        draw(
          "Khung nhận diện",
          [230, 210, 620, 540],
          [[corner(4, 4, 1, 1) + corner(616, 4, -1, 1) + corner(4, 536, 1, -1) + corner(616, 536, -1, -1), { stroke: [acid, 8] }]],
        ),
        box("Nhãn nhận diện", [230, 150, 560, 60], acid),
        text("Chữ nhận diện", [244, 158, 540, 46], "PHÁT HIỆN: DEAL HỜI 98%", 32, "#0B0B0C", b.body, {
          align: "left",
          weight: "bold",
          letter_spacing: 0.04,
        }),
        draw("Tâm ngắm", [870, 560, 140, 140], [
          [blob(70, 70, 46, 0), { stroke: ["#FFFFFF99", 3] }],
          ["M70 0V40M70 100V140M0 70H40M100 70H140", { stroke: ["#FFFFFF99", 3] }],
        ]),
        text("Tiêu đề", [40, 790, 1000, 150], "GIẢM 50%", 136, "#FFFFFF", b.heading, { letter_spacing: 0.04 }),
        text("Thời gian", [40, 950, 1000, 60], "CHỈ TRONG 2 GIỜ · SỐ LƯỢNG CÓ HẠN", 34, acid, b.body, {
          weight: "bold",
          letter_spacing: 0.12,
        }),
      ]);
    },
  },
  doodle: {
    info: { id: "doodle", name: "Vẽ tay ngây ngô", note: "Nét bút màu cho đồ trẻ em, vuông" },
    build: (c) => {
      const ink: Ink = { stroke: ["#1F2937", 6] };
      return doc(1080, 1080, "#FFF8E7", [
        draw("Mặt trời cười", [40, 30, 260, 260], [
          ["M130 8L138 44M222 52L196 80M252 140L216 136M210 226L186 198M48 220L76 196M10 132L46 134M44 46L72 74", {
            stroke: ["#F59E0B", 8],
          }],
          [blob(130, 134, 66, 0.1), { fill: "#FDE047", stroke: ["#1F2937", 5] }],
          ["M106 122C108 116 114 116 116 122M144 122C146 116 152 116 154 122", ink],
          ["M104 150C116 170 146 172 158 148", ink],
        ]),
        draw("Mây", [760, 70, 280, 150], [
          ["M40 120C10 118 8 80 40 76C36 40 80 28 104 52C118 18 176 18 186 58C226 48 256 84 232 116C226 124 214 126 200 124Z", {
            fill: "#BAE6FD",
            stroke: ["#1F2937", 5],
          }],
        ]),
        text("Dòng 1", [300, 120, 480, 130], "Đồ chơi", 112, "#EF4444", "Nunito", { rotation: -4 }),
        text("Dòng 2", [250, 240, 600, 130], "cho bé yêu", 104, "#2563EB", "Nunito", { rotation: 3 }),
        draw("Gạch chân nguệch ngoạc", [300, 368, 500, 50], [
          ["M10 30C60 8 90 44 140 22C190 0 220 46 270 22C320 0 350 44 400 20C440 6 470 30 490 18", { stroke: ["#22C55E", 9] }],
        ]),
        draw("Vệt nền", [200, 430, 680, 520], [[blob(340, 260, 236, 0.12), { fill: "#BBF7D0", stroke: ["#1F2937", 5] }]]),
        ...product(c, [260, 470, 560, 440]),
        draw("Ngôi sao giá", [740, 700, 300, 300], [
          ["M150 12L188 104L284 110L210 172L236 266L150 214L66 268L92 174L16 112L112 104Z", {
            fill: "#FDE047",
            stroke: ["#1F2937", 6],
          }],
        ], 8),
        text("Giá", [800, 805, 180, 100], "chỉ\n199k", 44, "#1F2937", "Nunito", { rotation: 8, line_height: 1.0 }),
        draw("Tim nhỏ", [80, 620, 120, 110], [
          ["M60 100C24 74 8 56 10 36C12 16 36 8 52 22C56 26 58 30 60 34C62 28 70 16 84 14C104 12 116 30 108 50C100 70 82 84 60 100Z", {
            stroke: ["#EC4899", 7],
          }],
        ], -12),
        draw("Chấm", [0, 0, 1080, 1080], [
          [blob(150, 500, 12, 0) + blob(950, 440, 10, 0) + blob(110, 900, 14, 0) + blob(620, 1010, 10, 0), { fill: "#F97316" }],
        ]),
        text("Lời nhắn", [140, 960, 600, 90], "Giao nhanh, đổi trả 7 ngày", 52, "#1F2937", "Dancing Script", { rotation: -2 }),
        ...logo(c, [880, 960, 160, 100]),
      ]);
    },
  },
  zine: {
    info: { id: "zine", name: "Cắt dán", note: "Bìa tạp chí cắt dán, dọc 4:5" },
    build: (c) => {
      const b = c.brand;
      const tape = (x: number, y: number, r: number) => box("Băng dính", [x, y, 170, 52], "#FDE68ACC", { rotation: r });
      return doc(1080, 1350, "#EDE3D1", [
        draw("Chấm giấy", [0, 0, 1080, 1350], [[gridPath(1080, 1350, 90), { stroke: ["#00000010", 2] }]]),
        box("Tờ ảnh", [150, 330, 780, 700], "#FFFFFF", {
          rotation: -3,
          shadow: { color: "#00000033", x: 0, y: 12, blur: 18 },
        }),
        ...product(c, [210, 390, 660, 560]),
        tape(140, 320, -32),
        tape(780, 320, 28),
        tape(800, 990, -24),
        box("Mảnh đen", [70, 90, 520, 130], "#111111", { rotation: -2 }),
        text("Chữ đen", [70, 100, 520, 110], "HÀNG MỚI", 96, "#FFFFFF", b.heading, { rotation: -2 }),
        box("Mảnh đỏ", [480, 190, 520, 130], b.primary, { rotation: 3 }),
        text("Chữ đỏ", [480, 200, 520, 110], "VỀ RỒI!", 96, "#FFFFFF", b.heading, { rotation: 3 }),
        text("Chữ tay", [70, 225, 400, 90], "bộ sưu tập", 60, "#111111", "Dancing Script", { rotation: -6 }),
        box("Con dấu", [790, 870, 210, 210], "#00000000", { ellipse: true, stroke: ["#DC2626", 7], rotation: -14 }),
        text("Chữ dấu", [800, 920, 190, 110], "NEW\n2026", 46, "#DC2626", b.heading, {
          rotation: -14,
          line_height: 1.0,
          letter_spacing: 0.08,
        }),
        draw("Mũi tên tay", [40, 860, 220, 220], [
          ["M30 190C40 120 90 70 170 50", { stroke: ["#111111", 6] }],
          ["M140 30L176 48L150 80", { stroke: ["#111111", 6] }],
        ]),
        text("Ghi chú tay", [30, 1080, 360, 80], "mẫu hot nhất!", 56, "#111111", "Dancing Script", { rotation: -4 }),
        box("Giấy note", [600, 1120, 400, 170], "#FEF08A", {
          rotation: 4,
          shadow: { color: "#00000026", x: 0, y: 8, blur: 10 },
        }),
        text("Chữ note", [620, 1150, 360, 110], "Inbox shop\nđể đặt nhé", 46, "#111111", b.body, {
          rotation: 4,
          weight: "bold",
          line_height: 1.15,
        }),
        ...logo(c, [420, 1180, 160, 110]),
      ]);
    },
  },
  bigtype: {
    info: { id: "bigtype", name: "Chữ khổng lồ", note: "Sale với chữ tràn khung, story 9:16" },
    build: (c) => {
      const b = c.brand;
      const band = (y: number, r: number) => [
        box("Băng chữ", [-200, y, 1480, 110], "#111111", { rotation: r }),
        text("Chữ chạy", [-200, y + 22, 1480, 70], "SALE • SALE • SALE • SALE • SALE", 52, "#FFFFFF", b.heading, {
          rotation: r,
          letter_spacing: 0.12,
        }),
      ];
      return doc(1080, 1920, b.primary, [
        { ...text("Chữ nền", [-60, 300, 1200, 1300], "SA\nLE", 600, "#FFFFFF", b.heading, { line_height: 0.9 }), opacity: 0.14 },
        ...band(120, -4),
        ...logo(c, [440, 300, 200, 120]),
        text("Giảm tới", [40, 440, 1000, 130], "giảm tới", 110, "#FFFFFF", "Dancing Script"),
        text("Phần trăm", [40, 560, 1000, 330], "50%", 300, "#FFFFFF", b.heading, {
          line_height: 1.0,
          shadow: { color: b.dark, x: 16, y: 16, blur: 0 },
        }),
        ...product(c, [190, 930, 700, 580]),
        box("Nút", [190, 1560, 700, 130], "#FFFFFF", { radius: 65, shadow: { color: b.dark, x: 10, y: 10, blur: 0 } }),
        text("Nút chữ", [190, 1585, 700, 80], "Mua ngay", 64, b.primary, b.heading),
        ...band(1760, 3),
      ]);
    },
  },
  signal: {
    info: { id: "signal", name: "Tín hiệu 90s", note: "Màu rực, hình va nhau, vuông" },
    build: (c) => {
      const b = c.brand;
      const pink = "#FF3EA5";
      const yellow = "#FFE14D";
      const green = "#2BD67B";
      return doc(1080, 1080, "#2B1BD8", [
        box("Tròn hồng", [600, -180, 640, 640], pink, { ellipse: true }),
        box("Vuông vàng", [-120, 640, 420, 420], yellow, { rotation: 18 }),
        draw("Tam giác xanh", [760, 720, 300, 300], [["M150 10L290 280H10Z", { fill: green }]], -12),
        draw("Ziczac", [60, 60, 420, 120], [["M10 90L70 30L130 90L190 30L250 90L310 30L370 90L410 50", { stroke: ["#FFFFFF", 12] }]]),
        draw("Chấm", [700, 520, 340, 160], [
          [
            Array.from({ length: 18 }, (_, i) => {
              const x = 20 + (i % 6) * 60;
              const y = 20 + Math.floor(i / 6) * 60;
              return `M${x} ${y - 9}L${x + 9} ${y}L${x} ${y + 9}L${x - 9} ${y}Z`;
            }).join(""),
            { fill: "#FFFFFF" },
          ],
        ]),
        text("Tiêu đề", [60, 190, 700, 420], "SIÊU\nTIỆC\nSALE", 150, "#FFFFFF", b.heading, {
          align: "left",
          line_height: 0.92,
          rotation: -6,
          shadow: { color: pink, x: 12, y: 12, blur: 0 },
        }),
        ...product(c, [470, 380, 520, 420]),
        sticker("sale-burst", [80, 690, 300, 300], yellow, -10),
        text("Giảm", [110, 770, 240, 140], "-50%", 76, "#2B1BD8", b.heading, { rotation: -10 }),
        box("Nhãn ngày", [690, 880, 300, 100], green, { rotation: 4, shadow: { color: "#000000", x: 8, y: 8, blur: 0 } }),
        text("Ngày", [690, 896, 300, 70], "12.12", 64, "#111111", b.heading, { rotation: 4 }),
        ...logo(c, [880, 40, 160, 100]),
      ]);
    },
  },
  showcase: {
    info: { id: "showcase", name: "Trưng bày", note: "Bộ sưu tập 4 món, kiểu tạp chí, dọc 4:5" },
    build: (c) => {
      const b = c.brand;
      const cell = (i: number, name: string, price: string): Layer[] => {
        const x = 80 + (i % 2) * 470;
        const y = 330 + Math.floor(i / 2) * 470;
        return [
          box(`Ô ${i + 1}`, [x, y, 450, 340], "#FFFFFF", { radius: 6, shadow: { color: "#0000001A", x: 0, y: 6, blur: 12 } }),
          ...product(c, [x + 40, y + 30, 370, 280]),
          text(`Số ${i + 1}`, [x, y + 356, 110, 40], `No.0${i + 1}`, 26, "#9CA3AF", b.body, { align: "left", weight: "bold", letter_spacing: 0.1 }),
          text(`Tên ${i + 1}`, [x + 110, y + 352, 230, 46], name, 32, "#1C1917", b.body, { align: "left", weight: "bold" }),
          text(`Giá ${i + 1}`, [x + 330, y + 352, 120, 46], price, 32, b.primary, b.body, { align: "right", weight: "bold" }),
        ];
      };
      return doc(1080, 1350, "#F5F1EA", [
        text("Nhãn", [80, 70, 920, 44], "MÙA ĐÔNG 2026 · BỘ SƯU TẬP MỚI", 28, "#78716C", b.body, {
          align: "left",
          weight: "bold",
          letter_spacing: 0.2,
        }),
        text("Tiêu đề", [80, 120, 920, 150], "Đồ chơi gỗ", 120, "#1C1917", "Playfair Display", { align: "left", weight: "bold" }),
        draw("Đường kẻ", [80, 290, 920, 10], [["M0 4H920", { stroke: ["#1C1917", 3] }]]),
        ...cell(0, "Xe địa hình", "199k"),
        ...cell(1, "Xe cứu hỏa", "249k"),
        ...cell(2, "Xe buýt", "179k"),
        ...cell(3, "Xe cảnh sát", "229k"),
        ...logo(c, [880, 60, 120, 80]),
      ]);
    },
  },
  brutal: {
    info: { id: "brutal", name: "Giá hời viền đậm", note: "Khối màu, viền đen, bóng cứng, vuông" },
    build: (c) => {
      const b = c.brand;
      const hard = { color: "#111111", x: 14, y: 14, blur: 0 };
      const edge: [string, number] = ["#111111", 6];
      return doc(1080, 1080, b.accent, [
        box("Thẻ tiêu đề", [60, 60, 600, 300], "#FFFFFF", { stroke: edge, shadow: hard, radius: 20 }),
        text("Tiêu đề", [90, 100, 550, 230], "GIÁ HỜI\nCUỐI TUẦN", 78, "#111111", b.heading, { align: "left", line_height: 1.0 }),
        box("Thẻ giảm", [720, 60, 300, 300], "#A3E635", { ellipse: true, stroke: edge, shadow: hard }),
        text("Giảm", [720, 140, 300, 140], "-40%", 96, "#111111", b.heading, { rotation: -8 }),
        box("Thẻ sản phẩm", [60, 420, 640, 560], b.primary, { stroke: edge, shadow: hard, radius: 20 }),
        ...product(c, [100, 460, 560, 480]),
        box("Thẻ giá", [760, 420, 260, 300], "#FFFFFF", { stroke: edge, shadow: hard, radius: 20 }),
        text("Giá cũ", [760, 450, 260, 60], "299k", 48, "#6B7280", b.heading),
        draw("Gạch giá cũ", [800, 470, 180, 20], [["M0 10H180", { stroke: ["#EF4444", 6] }]]),
        text("Giá mới", [760, 540, 260, 140], "179k", 96, "#111111", b.heading),
        box("Nút", [760, 780, 260, 200], "#111111", { radius: 20, shadow: { color: "#FFFFFF", x: 10, y: 10, blur: 0 } }),
        text("Nút chữ", [760, 820, 260, 130], "MUA\nNGAY", 52, "#FFFFFF", b.heading, { line_height: 1.1 }),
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
