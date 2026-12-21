// Built-in stickers, drawn for SGM Studio (no third-party artwork). Each one is a vector layer:
// SVG-style paths in a 100x100 box, rendered by the Rust core. Paths use M, L, H, V, C, Q, Z
// only (no arcs), which is what the core's path parser accepts.

export type VectorPath = { d: string; fill?: string; stroke?: { color: string; width: number } };
export type VectorContent = { type: "vector"; view_box: [number, number]; paths: VectorPath[] };
export type Sticker = { id: string; name: string; content: VectorContent };

const n = (v: number) => Math.round(v * 100) / 100;

/** A circle as four cubic curves. */
export function circle(cx: number, cy: number, r: number): string {
  const k = r * 0.5523;
  return (
    `M${n(cx + r)} ${n(cy)}` +
    `C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}` +
    `C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}` +
    `C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}` +
    `C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}Z`
  );
}

/** A star or burst with `points` tips, alternating outer and inner radius. */
export function star(cx: number, cy: number, outer: number, inner: number, points: number, turn = -90): string {
  let d = "";
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = ((turn + (i * 180) / points) * Math.PI) / 180;
    d += `${i ? "L" : "M"}${n(cx + r * Math.cos(a))} ${n(cy + r * Math.sin(a))}`;
  }
  return d + "Z";
}

const p = (d: string, fill?: string, stroke?: [string, number]): VectorPath => ({
  d,
  ...(fill ? { fill } : {}),
  ...(stroke ? { stroke: { color: stroke[0], width: stroke[1] } } : {}),
});

const v = (...paths: VectorPath[]): VectorContent => ({ type: "vector", view_box: [100, 100], paths });

const HEART = "M50 88C20 66 6 50 6 32C6 18 17 8 30 8C39 8 46 13 50 21C54 13 61 8 70 8C83 8 94 18 94 32C94 50 80 66 50 88Z";

export const STICKERS: Sticker[] = [
  { id: "star", name: "Ngôi sao", content: v(p(star(50, 54, 46, 20, 5), "#FACC15", ["#CA8A04", 3])) },
  { id: "heart", name: "Trái tim", content: v(p(HEART, "#F43F5E"), p("M24 26C28 20 34 19 38 21", undefined, ["#FFFFFF", 4])) },
  {
    id: "sale-burst",
    name: "Nổ sale",
    content: v(p(star(50, 50, 48, 38, 16), "#E11D48"), p(circle(50, 50, 30), "#FDE047")),
  },
  {
    id: "sparkle",
    name: "Lấp lánh",
    content: v(
      p("M50 4C53 34 66 47 96 50C66 53 53 66 50 96C47 66 34 53 4 50C34 47 47 34 50 4Z", "#FBBF24"),
      p("M82 10C83 18 86 21 94 22C86 23 83 26 82 34C81 26 78 23 70 22C78 21 81 18 82 10Z", "#FDE68A"),
    ),
  },
  {
    id: "arrow",
    name: "Mũi tên",
    content: v(p("M8 40H58V18L94 50L58 82V60H8Z", "#3B82F6", ["#1D4ED8", 3])),
  },
  {
    id: "bubble",
    name: "Bong bóng chat",
    content: v(
      p("M14 12H86C92 12 96 16 96 22V62C96 68 92 72 86 72H42L22 90V72H14C8 72 4 68 4 62V22C4 16 8 12 14 12Z", "#FFFFFF", ["#1F2937", 4]),
    ),
  },
  {
    id: "check",
    name: "Dấu tích",
    content: v(p(circle(50, 50, 46), "#22C55E"), p("M28 52L43 67L73 36", undefined, ["#FFFFFF", 10])),
  },
  { id: "bolt", name: "Tia sét", content: v(p("M58 4L18 56H46L38 96L82 40H54Z", "#FACC15", ["#A16207", 3])) },
  {
    id: "crown",
    name: "Vương miện",
    content: v(
      p("M10 30L30 52L50 18L70 52L90 30L82 80H18Z", "#F59E0B", ["#B45309", 3]),
      p("M18 80H82V90H18Z", "#B45309"),
      p(circle(50, 62, 6), "#EF4444"),
    ),
  },
  {
    id: "ribbon",
    name: "Băng rôn",
    content: v(
      p("M2 40H26V74H2L11 57Z", "#BE123C"),
      p("M98 40H74V74H98L89 57Z", "#BE123C"),
      p("M14 62L26 74V62Z", "#881337"),
      p("M86 62L74 74V62Z", "#881337"),
      p("M14 28H86V62H14Z", "#E11D48"),
    ),
  },
  {
    id: "tag",
    name: "Thẻ giá",
    content: v(p("M8 50L36 14H90C93 14 96 17 96 20V80C96 83 93 86 90 86H36Z", "#F97316", ["#C2410C", 3]), p(circle(34, 50, 7), "#FFFFFF")),
  },
  {
    id: "gift",
    name: "Hộp quà",
    content: v(
      p("M12 44H88V92H12Z", "#EF4444"),
      p("M6 30H94V46H6Z", "#DC2626"),
      p("M44 30H56V92H44Z", "#FDE047"),
      p("M50 30C40 10 22 14 28 26C32 32 44 30 50 30C56 30 68 32 72 26C78 14 60 10 50 30Z", "#FDE047"),
    ),
  },
  {
    id: "smile",
    name: "Mặt cười",
    content: v(
      p(circle(50, 50, 46), "#FDE047", ["#CA8A04", 3]),
      p(circle(35, 40, 6), "#1F2937"),
      p(circle(65, 40, 6), "#1F2937"),
      p("M28 60C36 76 64 76 72 60", undefined, ["#1F2937", 6]),
    ),
  },
  {
    id: "cloud",
    name: "Đám mây",
    content: v(
      p("M22 78C10 78 4 70 4 61C4 51 12 44 22 45C24 31 36 22 49 24C60 14 80 20 82 36C92 37 98 45 98 56C98 68 90 78 78 78Z", "#E0F2FE", ["#38BDF8", 3]),
    ),
  },
  {
    id: "flower",
    name: "Bông hoa",
    content: v(
      ...[0, 72, 144, 216, 288].map((a) => {
        const r = (((a - 90) * Math.PI) / 180) as number;
        return p(circle(50 + 26 * Math.cos(r), 50 + 26 * Math.sin(r), 22), "#F472B6");
      }),
      p(circle(50, 50, 16), "#FDE047"),
    ),
  },
  {
    id: "badge",
    name: "Huy hiệu",
    content: v(p(star(50, 50, 48, 42, 20), "#2563EB"), p(circle(50, 50, 34), "#FFFFFF"), p(circle(50, 50, 28), undefined, ["#2563EB", 3])),
  },
  {
    id: "flame",
    name: "Ngọn lửa",
    content: v(
      p("M50 96C26 96 14 80 14 62C14 42 30 34 32 14C44 24 48 34 46 46C52 40 56 32 56 24C74 36 86 52 86 66C86 84 72 96 50 96Z", "#F97316"),
      p("M50 94C38 94 32 86 32 76C32 66 40 60 42 50C50 58 54 64 52 72C58 68 60 62 62 58C68 64 70 70 70 76C70 88 62 94 50 94Z", "#FDE047"),
    ),
  },
  {
    id: "lixi",
    name: "Bao lì xì",
    content: v(
      p("M22 6H78C82 6 84 8 84 12V88C84 92 82 94 78 94H22C18 94 16 92 16 88V12C16 8 18 6 22 6Z", "#DC2626", ["#991B1B", 2]),
      p("M16 12C30 34 70 34 84 12", undefined, ["#FBBF24", 3]),
      p(circle(50, 56, 16), "#FBBF24"),
      p(star(50, 56, 10, 4, 5), "#DC2626"),
    ),
  },
];
