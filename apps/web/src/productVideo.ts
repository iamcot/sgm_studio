// A short vertical sales video from a few product photos: the spoken script, the scenes, the
// on-screen text and the subtitles. Everything comes out as ordinary commands, one undo step,
// so the result is a normal video project the user can keep editing by hand.
//
// How it is built follows what sells on Shopee Video and TikTok Shop (see README, "Video bán
// hàng"): a story in one of five shapes, the product big in the first frame, a short opening line
// on screen in the first three seconds, one scene per spoken line (2 to 4 seconds each), outlined
// subtitles inside the safe area, and a closing call to the cart.
//
// Never a price. The same video is posted on several marketplaces at different times and prices
// differ between them, so neither the screen nor the voice ever says a price, a discount or a
// shipping deal. `findMoney` catches them; the dialog and the export refuse a video that has one.
import type { AnimKind, Caption, CaptionStyle, ClipFloat, ClipZoom, Command, Layer, TransitionKind } from "./types";
import { pill, text } from "./videoTemplates.ts";

export const PV_WIDTH = 1080;
export const PV_HEIGHT = 1920;

/**
 * The parts of a vertical frame the apps cover with their own buttons and text: about 288 px at
 * the top, up to 672 px at the bottom and about 140 px on the right. Text stays between these.
 */
export const SAFE = { top: 300, bottom: 1248, left: 90, right: 940 };

export type ProductStyleId = "nang-dong" | "sang-trong" | "de-thuong";

export type ProductStyle = {
  id: ProductStyleId;
  name: string;
  note: string;
  /** Tint laid over the blurred photo behind a cut-out product, top and bottom. */
  bg: [string, string];
  /** The call-to-action panel. */
  accent: string;
  accentInk: string;
  /** The shop-service panel. */
  panel: string;
  panelInk: string;
  /** An opening line when no one wrote one. */
  hook: string;
  font?: string;
  transitions: TransitionKind[];
  anim: AnimKind;
};

export const PRODUCT_STYLES: ProductStyle[] = [
  {
    id: "nang-dong",
    name: "Năng động",
    note: "Đỏ cam, chữ to, cắt nhanh",
    bg: ["#FF4D6D", "#FF9F1C"],
    accent: "#FFE14D",
    accentInk: "#1A1A1A",
    panel: "#1A1A1A",
    panelInk: "#FFFFFF",
    hook: "Món này về là cháy hàng!",
    transitions: ["slide", "zoom", "slide", "wipe"],
    anim: "pop",
  },
  {
    id: "sang-trong",
    name: "Sang trọng",
    note: "Đen vàng, chữ có chân, chuyển mềm",
    bg: ["#16130E", "#3A2F1E"],
    accent: "#E8C77A",
    accentInk: "#16130E",
    panel: "#16130E",
    panelInk: "#F8F1E3",
    hook: "Một món đáng để sở hữu.",
    font: "Playfair Display",
    transitions: ["fade", "dip", "fade", "dip"],
    anim: "fade",
  },
  {
    id: "de-thuong",
    name: "Dễ thương",
    note: "Hồng bạc hà, chữ tròn, nhẹ nhàng",
    bg: ["#FFD1E3", "#BDEFE0"],
    accent: "#FF5C9A",
    accentInk: "#FFFFFF",
    panel: "#FFFFFF",
    panelInk: "#3B2547",
    hook: "Xinh xỉu luôn cả nhà ơi!",
    font: "Nunito",
    transitions: ["fade", "slide", "fade", "zoom"],
    anim: "rise",
  },
];

export const productStyle = (id: ProductStyleId) => PRODUCT_STYLES.find((s) => s.id === id) ?? PRODUCT_STYLES[0];

/** The five shapes of story a sales video can take. */
export type VideoKind = "van-de" | "ket-qua" | "chi-tiet" | "mo-hop" | "truoc-sau";

export type LineRole = "hook" | "name" | "problem" | "solution" | "before" | "after" | "unbox" | "point" | "service" | "cta";
export type ScriptLine = {
  role: LineRole;
  text: string;
  /** How the voice says it, as an ElevenLabs audio tag ("excited"); never shown on screen. */
  tag?: string;
};

/**
 * Audio tags the voice may get (ElevenLabs v3, v4 and v4 Turbo read them; 25/12/2026, from
 * ElevenLabs' own list). Only warm, lively, selling moods and small human sounds: no anger,
 * fear, accents or sound effects in a shop's video.
 */
export const VOICE_TAGS = [
  "excited", "energetic", "enthusiastic", "happy", "cheerful", "playful", "amazed", "surprised", "proud",
  "curious", "thoughtful", "warm", "warmly", "content", "peaceful", "softly", "gently", "whispers",
  "laughs", "chuckles", "giggles", "sighs", "gasps", "pause", "slowly", "snappy",
] as const;

/** A tag Claude or the owner wrote, kept only if every part of it is on the list (at most two). */
export function cleanTag(t: unknown): string | undefined {
  if (typeof t !== "string") return undefined;
  const parts = t
    .toLowerCase()
    .replace(/[[\]]/g, "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 2 || !parts.every((x) => (VOICE_TAGS as readonly string[]).includes(x))) return undefined;
  return parts.join(", ");
}

/** The tag a line gets without Claude. */
export const DEFAULT_TAG: Partial<Record<LineRole, string>> = {
  hook: "excited",
  name: "happy",
  problem: "sighs",
  solution: "cheerful",
  point: "playful",
  after: "happy",
  unbox: "curious",
  service: "warm",
  cta: "enthusiastic",
};

// The storyboard (storyboard.ts makes it with Claude).
/** Where the words of a line sit: the top band under the app's bar, or the lower middle. */
export type TextSpot = "top" | "low";

/** One line of the board: the pictures for it (indexes into the photos), and where its words go. */
export type BoardRow = {
  media: number[];
  /** For a clip, the millisecond to start from. */
  from_ms?: number;
  spot: TextSpot;
  /** Claude's word on a line that no picture shows well. */
  note?: string;
};

export type Board = { rows: BoardRow[]; hookSpot: TextSpot };

/** Caption heights for the two spots, inside the area the marketplace apps leave free. */
export const SPOT_Y: Record<TextSpot, number> = { top: 0.22, low: 0.6 };



export type KindInfo = {
  id: VideoKind;
  name: string;
  /** The story in a few words. */
  note: string;
  /** What it suits. */
  suits: string;
  /** The lines in order; "point" stands for all the selling points, "service" only shows when filled. */
  flow: LineRole[];
  /** The shots the story needs, to tell which photos are missing. */
  shots: string[];
};

export const VIDEO_KINDS: KindInfo[] = [
  {
    id: "van-de",
    name: "Vấn đề → Giải pháp",
    note: "Nỗi phiền quen thuộc, sản phẩm xử lý, rồi điểm nổi bật",
    suits: "Đồ gia dụng, đồ cho bé, thứ giải quyết một bất tiện",
    flow: ["hook", "problem", "solution", "point", "service", "cta"],
    shots: ["Cảnh đang gặp bất tiện", "Sản phẩm toàn cảnh", "Đang dùng sản phẩm", "Cận chi tiết", "Cầm trên tay thấy kích thước"],
  },
  {
    id: "ket-qua",
    name: "Kết quả trước",
    note: "Khoe kết quả ngay giây đầu, rồi nói vì sao được vậy",
    suits: "Sản phẩm có khoảnh khắc nhìn là hiểu",
    flow: ["hook", "solution", "point", "service", "cta"],
    shots: ["Kết quả đẹp nhất", "Đang dùng sản phẩm", "Cận chi tiết", "Sản phẩm toàn cảnh", "Góc chụp khác"],
  },
  {
    id: "chi-tiet",
    name: "Khoe chi tiết",
    note: "Toàn cảnh, rồi từng chi tiết cận, mỗi cảnh một điểm",
    suits: "Hàng đẹp, nhiều chi tiết",
    flow: ["hook", "name", "point", "service", "cta"],
    shots: ["Sản phẩm toàn cảnh", "Cận chi tiết thứ nhất", "Cận chi tiết thứ hai", "Cận chi tiết thứ ba", "Góc chụp khác"],
  },
  {
    id: "mo-hop",
    name: "Mở hộp",
    note: "Hộp, lấy ra, bên trong có gì, cảm nhận đầu tiên",
    suits: "Quà tặng, đồ chơi có phụ kiện",
    flow: ["hook", "unbox", "point", "service", "cta"],
    shots: ["Hộp còn nguyên", "Đang mở hộp", "Đủ bộ bày ra", "Cận chi tiết", "Đang dùng sản phẩm"],
  },
  {
    id: "truoc-sau",
    name: "Trước – Sau",
    note: "Cách cũ bất tiện, rồi cách mới với sản phẩm",
    suits: "Thứ thay một thói quen cũ",
    flow: ["hook", "before", "after", "point", "service", "cta"],
    shots: ["Cảnh trước khi có sản phẩm", "Cảnh sau khi có sản phẩm", "Đang dùng sản phẩm", "Cận chi tiết", "Sản phẩm toàn cảnh"],
  },
];

export const videoKind = (id: VideoKind) => VIDEO_KINDS.find((k) => k.id === id) ?? VIDEO_KINDS[2];

export const ROLE_LABEL: Record<LineRole, string> = {
  hook: "Câu mở, hiện to trên màn hình",
  name: "Tên sản phẩm",
  problem: "Nỗi phiền",
  solution: "Giải pháp",
  before: "Trước khi có",
  after: "Sau khi có",
  unbox: "Bên trong hộp",
  point: "Điểm nổi bật",
  service: "Dịch vụ của shop",
  cta: "Lời mời mua",
};

export type ProductInfo = {
  name: string;
  points: string[];
  /** What the shop always gives, the same on every marketplace: "Tư vấn nhiệt tình, gói quà". */
  service: string;
  cta: string;
  style: ProductStyleId;
  kind: VideoKind;
  /** The owner's own ask for this video, in their words, for every Claude step ("nhấn mạnh gấp gọn"). */
  wish?: string;
};

export const DEFAULT_CTA = "Bấm giỏ hàng bên dưới để xem nhé!";
/** What the call-to-action panel says on screen. */
export const CTA_SCREEN = "Bấm giỏ hàng bên dưới";

/** The longest opening line that still reads in a glance. */
export const HOOK_WORDS = 9;
/** The length that sells best, in ms. */
export const GOOD_LENGTH = { min: 21000, max: 34000 };

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

const MONEY: RegExp[] = [
  // An amount: "199k", "199.000đ", "99 nghìn", "1,2tr", "2 triệu".
  /\d[\d.,]*\s*(k|đ|₫|vnđ|vnd|đồng|nghìn|ngàn|tr|triệu)(?![\p{L}\d])/iu,
  // An amount in words.
  /(?<![\p{L}\d])(nghìn đồng|ngàn đồng|triệu đồng|trăm nghìn|chục nghìn)(?![\p{L}\d])/iu,
  // Percent off: "-30%", "30% off".
  /-\s*\d+\s*%|\d+\s*%\s*off/iu,
  // Price and deal words. "Giá trị" and "đáng giá" are taken out first: they name no price.
  /(?<![\p{L}\d])giảm (giá|ngay|sốc|còn|đến|tới|\d)/iu,
  /(?<![\p{L}\d])(giá|sale|freeship|free ship|miễn phí vận chuyển|miễn phí giao hàng|miễn phí ship|voucher|mã giảm|khuyến mãi|khuyến mại|xả kho|rẻ nhất|siêu rẻ|đồng giá|hoàn tiền|trả góp)(?![\p{L}\d])/iu,
];

/**
 * A price, discount or shipping deal in a text, or null: amounts ("199k", "199.000đ", "99
 * nghìn"), percent off, and the words shops use for prices and deals.
 */
export function findMoney(s: string): string | null {
  const t = s.normalize("NFC").replace(/giá trị|đáng giá/giu, " ");
  for (const p of MONEY) {
    const m = t.match(p);
    if (m) return m[0].trim();
  }
  return null;
}

const sentence = (s: string) => {
  const t = s.trim();
  if (!t) return t;
  const first = t[0].toLocaleUpperCase("vi-VN") + t.slice(1);
  return /[.!?…]$/.test(first) ? first : `${first}.`;
};
const lowerFirst = (s: string) => (s ? s[0].toLocaleLowerCase("vi-VN") + s.slice(1) : s);

/** The roles of a kind's lines, with one "point" per selling point. */
export function kindRoles(kind: VideoKind, points: number, service: boolean): LineRole[] {
  return videoKind(kind).flow.flatMap((r) =>
    r === "point" ? Array.from({ length: points }, () => "point" as const) : r === "service" && !service ? [] : [r],
  );
}

/**
 * The spoken script without any AI, from what the user typed, in the kind's order. Plain on
 * purpose: Claude writes a better one from the photos.
 */
export function writeScript(p: ProductInfo, hook?: string): ScriptLine[] {
  const style = productStyle(p.style);
  const name = p.name.trim() || "món này";
  const points = p.points.map((x) => x.trim()).filter(Boolean).slice(0, 4);
  const say: Record<Exclude<LineRole, "point">, string> = {
    hook: hook?.trim() || style.hook,
    name: `Và rồi mình gặp ${name}`,
    problem: "Tìm mãi chưa được món vừa ý?",
    solution: `Thế là có ${name}, xong ngay`,
    before: "Trước đây khá bất tiện",
    after: `Giờ có ${name} rồi, khác hẳn luôn`,
    unbox: `Mở hộp ${name} cùng mình nhé`,
    service: p.service.trim() ? `Còn shop thì ${lowerFirst(p.service.trim())}` : "",
    cta: p.cta.trim() || DEFAULT_CTA,
  };
  // Without Claude the points still read as one story, each joined to the one before.
  const joins = ["", "Mà nè, ", "Đã vậy còn ", "Chưa hết đâu, "];
  let k = 0;
  const point = () => {
    const x = points[k];
    const j = joins[k++] ?? "";
    return x ? `${j}${j ? lowerFirst(x) : x}` : "";
  };
  return kindRoles(p.kind, points.length, !!p.service.trim())
    .map((role) => ({ role, text: sentence(role === "point" ? point() : say[role]), ...(DEFAULT_TAG[role] ? { tag: DEFAULT_TAG[role] } : {}) }))
    .filter((l) => l.text.length > 0);
}

/** How long a line takes to say without a voice to measure: about three syllables a second. */
export function estimateMs(line: string): number {
  return Math.max(1500, Math.round(words(line).length * 330 + 500));
}

/** The pause after each line: a short breath, and a longer one before the call to buy. */
const gapAfter = (lines: { role: LineRole }[], i: number) => (lines[i + 1]?.role === "cta" ? 600 : 250);

/** Where each line starts and ends, from how long each one takes to say. */
export function lineTimes(lens: number[], lines?: { role: LineRole }[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let at = 150;
  lens.forEach((len, i) => {
    out.push({ start: at, end: at + len });
    at += len + (lines ? gapAfter(lines, i) : 250);
  });
  return out;
}

/** The whole video's length: the voice, then a second of the last scene. */
export const videoLength = (times: { end: number }[]) => (times.length ? times[times.length - 1].end + 1000 : 3000);

export type VideoCheck = {
  /** What stops the video from being made. */
  problems: string[];
  /** What it would be better to fix. */
  warnings: string[];
};

/**
 * Checks a script before it is made: no price anywhere, an opening line short enough to read,
 * a length that holds people, enough different photos.
 */
export function checkVideo(opts: { info: ProductInfo; lines: ScriptLine[]; photos: number; lengthMs: number }): VideoCheck {
  const { info, lines, photos, lengthMs } = opts;
  const problems: string[] = [];
  const warnings: string[] = [];
  const texts: [string, string][] = [
    ["Tên sản phẩm", info.name],
    ["Dịch vụ của shop", info.service],
    ["Câu kêu gọi", info.cta],
    ...info.points.map((p, i) => [`Điểm nổi bật ${i + 1}`, p] as [string, string]),
    ...lines.map((l, i) => [`Câu ${i + 1}`, l.text] as [string, string]),
  ];
  for (const [where, s] of texts) {
    const m = findMoney(s);
    if (m) problems.push(`${where} có "${m}". Video đăng nhiều sàn nên không nói giá hay khuyến mãi.`);
  }
  if (!photos) problems.push("Chưa có ảnh nào.");
  const hook = lines.find((l) => l.role === "hook");
  if (!hook?.text.trim()) problems.push("Chưa có câu mở.");
  else if (words(hook.text).length > HOOK_WORDS)
    warnings.push(`Câu mở dài ${words(hook.text).length} chữ; tối đa ${HOOK_WORDS} chữ thì người xem mới đọc kịp.`);
  const long = lines.filter((l) => words(l.text).length > 20).length;
  if (long) warnings.push(`${long} câu dài quá 20 chữ, phụ đề sẽ chạy nhanh.`);
  const secs = Math.round(lengthMs / 1000);
  if (lengthMs < GOOD_LENGTH.min) warnings.push(`Video khoảng ${secs} giây, hơi ngắn; 21 đến 34 giây giữ người xem tốt nhất.`);
  if (lengthMs > GOOD_LENGTH.max) warnings.push(`Video khoảng ${secs} giây, hơi dài; bớt một hai câu cho dưới 34 giây.`);
  if (photos > 0 && photos < 3) warnings.push(`Mới có ${photos} ảnh nên cảnh lặp lại nhiều; 4 đến 6 ảnh khác nhau thì video đỡ đơn điệu.`);
  return { problems, warnings };
}

/** The camera moves the scenes take in turn. */
const MOTIONS: ClipZoom[] = ["in", "pan_left", "out", "pan_up", "pan_right", "pan_down"];
/** No scene stays on screen longer than this. */
const SCENE_MAX = 4000;

/**
 * The scenes: one for every spoken line, split when a line runs long, each with its photo. The
 * opening and the call to buy show the first photo (the product whole); the lines between go
 * through the other photos in turn, never the same photo twice in a row.
 */
/**
 * Where the picture changes for line `i`: a moment after its voice starts, so the next part of
 * the story is heard before it is seen (a J-cut), which keeps the telling flowing over the cut.
 */
export const CUT_LAG = 180;
export function cutAt(times: { start: number; end: number }[], i: number): number {
  if (i === 0) return 0;
  const t = times[i];
  return Math.max(t.start, Math.min(t.start + CUT_LAG, t.end - 300));
}

/**
 * Scenes from the storyboard: each line shows the pictures picked for it, and a long line is cut
 * into parts that stay on those pictures (never another photo in the middle of a sentence).
 */
export function planBoard(
  lines: { role: LineRole }[],
  times: { start: number; end: number }[],
  board: Board,
  photos: number,
  total: number,
): { from: number; to: number; photo: number; line: number; part: number }[] {
  const out: { from: number; to: number; photo: number; line: number; part: number }[] = [];
  times.forEach((t, i) => {
    const from = cutAt(times, i);
    const to = i + 1 < times.length ? cutAt(times, i + 1) : total;
    const picks = (board.rows[i]?.media ?? []).filter((m) => m >= 0 && m < photos);
    const media = picks.length ? picks : [i % photos];
    const parts = lines[i]?.role === "cta" ? 1 : Math.max(media.length, Math.ceil((to - from) / SCENE_MAX));
    const each = (to - from) / parts;
    for (let p = 0; p < parts; p++)
      out.push({ from: Math.round(from + each * p), to: Math.round(p === parts - 1 ? to : from + each * (p + 1)), photo: media[Math.floor((p * media.length) / parts)], line: i, part: p });
  });
  return out;
}

export function planScenes(
  lines: { role: LineRole }[],
  times: { start: number; end: number }[],
  photos: number,
  total: number,
): { from: number; to: number; photo: number; line: number; part: number }[] {
  if (!photos) return [];
  const bounds = times.length
    ? times.map((_, i) => ({ from: cutAt(times, i), to: i + 1 < times.length ? cutAt(times, i + 1) : total, role: lines[i]?.role, line: i }))
    : [{ from: 0, to: total, role: "hook" as LineRole, line: 0 }];
  const out: { from: number; to: number; photo: number; line: number; part: number }[] = [];
  // The lines between go round all the photos, the first one last.
  const order = Array.from({ length: photos }, (_, k) => (k + 1) % photos);
  let turn = 0;
  for (const b of bounds) {
    // The closing call to buy stays on the product whole, however long it is.
    const parts = b.role === "cta" ? 1 : Math.max(1, Math.ceil((b.to - b.from) / SCENE_MAX));
    const each = (b.to - b.from) / parts;
    for (let p = 0; p < parts; p++) {
      const prev = out[out.length - 1];
      let photo: number;
      if (b.role === "hook" && p === 0) photo = 0;
      else if (b.role === "cta") {
        photo = 0;
        if (prev && prev.photo === 0 && photos > 1) {
          // Give the scene before another photo, one that differs from the one before it too.
          const before = out[out.length - 2]?.photo;
          const other = order.find((k) => k !== 0 && k !== before);
          if (other !== undefined && out.length > 1) prev.photo = other;
          else photo = 1;
        }
      } else {
        photo = order[turn++ % photos];
        if (prev && prev.photo === photo && photos > 1) photo = order[turn++ % photos];
      }
      out.push({ from: Math.round(b.from + each * p), to: Math.round(p === parts - 1 ? b.to : b.from + each * (p + 1)), photo, line: b.line, part: p });
    }
  }
  return out;
}

/** Small joining words a subtitle can break before without cutting a phrase in two. */
const BREAK_BEFORE = new Set(["và", "với", "cho", "của", "để", "là", "thì", "mà", "nên", "khi", "từ", "trong", "rồi", "cùng", "có", "không", "nhưng", "hay", "lại", "ngay", "bằng", "như"]);

/**
 * Splits a line into subtitle pieces at its commas and full stops, so a phrase stays whole. A
 * piece longer than `max` words is cut once more, before a small joining word near its middle
 * ("và", "cho", "là"…), never between the two syllables of a word like "búp bê". Each piece is
 * timed by its share of words.
 */
export function subtitlePieces(line: string, start: number, end: number, max = 9): { text: string; start: number; end: number }[] {
  const total = words(line).length;
  if (!total) return [];
  const clauses = line
    .split(/(?<=[,.;:!?…])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const pieces: string[] = [];
  for (const c of clauses) {
    const w = words(c);
    if (w.length <= max) {
      pieces.push(c);
      continue;
    }
    // The joining word nearest the middle, else the middle itself.
    const mid = w.length / 2;
    let cut = Math.round(mid);
    let best = Infinity;
    for (let i = 2; i <= w.length - 2; i++) {
      if (BREAK_BEFORE.has(w[i].toLocaleLowerCase("vi-VN")) && Math.abs(i - mid) < best) {
        best = Math.abs(i - mid);
        cut = i;
      }
    }
    pieces.push(w.slice(0, cut).join(" "), w.slice(cut).join(" "));
  }
  const per = (end - start) / total;
  let at = start;
  return pieces.map((p) => {
    const len = words(p).length * per;
    const piece = { text: p.replace(/[,;:]$/, ""), start: Math.round(at), end: Math.round(at + len) };
    at += len;
    return piece;
  });
}

/** Long text lines get a smaller font so they stay in the frame. */
const fit = (s: string, big: number, perLine: number) =>
  s.length <= perLine ? big : Math.max(Math.round(big * 0.62), Math.round((big * perLine) / s.length));

/** Outlined subtitles, big, in the lower middle, above what the app covers at the bottom. */
export const subtitleStyle = (style: ProductStyle): CaptionStyle => ({
  size: 0.056,
  position: 0.6,
  color: "#FFFFFF",
  stroke: { color: "#000000", width: 9 },
  bold: true,
  ...(style.font ? { font: style.font } : {}),
});

/**
 * The commands for the whole video, as one undo step: the old timeline goes, then one scene per
 * line, the opening line big at the top, the product's name once, the shop's service and the call
 * to the cart at the end, the voice (if any) and short outlined subtitles.
 */
export function productVideoCommands(opts: {
  info: ProductInfo;
  lines: ScriptLine[];
  /** How long each line takes, in ms (measured voice, or an estimate). */
  lens: number[];
  /** Photo asset ids, already framed for 9:16; the first one shows the product whole. */
  photos: string[];
  /** For each photo, its cut-out product to hover over it, if any. */
  floats?: (ClipFloat | null | undefined)[];
  /** For each photo, the clip Gemini made of it (asset id and length), shown in its place. */
  videos?: ({ asset: string; ms: number } | null | undefined)[];
  /** Voice asset ids, one per line, or empty for no voice. */
  voices: string[];
  /** The storyboard the owner checked: pictures per line and where its words sit. */
  board?: Board;
  /** The whole story read in one take, and where each line is said in it (ms). Replaces `voices`. */
  take?: { asset: string; ms: number; spans: { start: number; end: number }[] };
  /** A song under the voice: quiet while the story is told, up at the end. */
  music?: { asset: string; ms: number };
  current: { clips: string[]; audio: string[]; layers: string[] };
}): Command[] {
  const { info, lines, lens, photos, voices, current, floats = [], videos = [], board, take, music } = opts;
  const style = productStyle(info.style);
  const VOICE_AT = 150;
  const times = take && take.spans.length === lines.length ? take.spans.map((t) => ({ start: t.start + VOICE_AT, end: t.end + VOICE_AT })) : lineTimes(lens, lines);
  const total = take ? Math.max(videoLength(times), VOICE_AT + take.ms + 400) : videoLength(times);
  const font = style.font ? { font: style.font } : {};
  const outline = { stroke: { color: "#000000", width: 8 }, shadow: false };

  const commands: Command[] = [
    ...current.clips.map((id) => ({ op: "remove_clip", id }) as Command),
    ...current.audio.map((id) => ({ op: "remove_audio", id }) as Command),
    ...current.layers.map((id) => ({ op: "remove_layer", id }) as Command),
    { op: "set_canvas", width: PV_WIDTH, height: PV_HEIGHT, background: "#000000" },
    { op: "set_caption_style", style: subtitleStyle(style) },
  ];

  // Scenes: one per line, the camera moving a different way each time, mostly hard cuts. A
  // photo Gemini brought to life shows its clip instead, silent under the voice, each time from
  // a little further in so it doesn't repeat itself.
  const used = new Map<number, number>();
  const scenes = board ? planBoard(lines, times, board, photos.length, total) : planScenes(lines, times, photos.length, total);
  scenes.forEach((s, i) => {
    const len = s.to - s.from;
    const v = videos[s.photo];
    // Hard cuts on the beat of the story; a soft one inside a line (same thought), and the
    // style's own move into the call to buy.
    const transition =
      i > 0 && s.part > 0
        ? { transition: { kind: "fade" as TransitionKind, duration_ms: 300 } }
        : i > 0 && lines[s.line]?.role === "cta"
          ? { transition: { kind: style.transitions[0], duration_ms: 350 } }
          : {};
    if (v && v.ms >= len) {
      const k = used.get(s.photo) ?? 0;
      used.set(s.photo, k + 1);
      // The storyboard says from which second the clip matches the line; else a little further in each time.
      const row = board?.rows[s.line];
      const start = row?.from_ms != null && row.media[0] === s.photo ? row.from_ms + (s.from - cutAt(times, s.line)) : k * 1200;
      const from = Math.max(0, Math.min(start, v.ms - len));
      commands.push({
        op: "add_clip",
        clip: { id: `sp-canh-${i + 1}`, asset: v.asset, in_ms: from, out_ms: from + len, fit: "cover", volume: 0, ...transition },
      });
      return;
    }
    commands.push({
      op: "add_clip",
      clip: {
        id: `sp-canh-${i + 1}`,
        asset: photos[s.photo],
        in_ms: 0,
        out_ms: len,
        fit: "cover",
        zoom: MOTIONS[i % MOTIONS.length],
        ...(floats[s.photo] ? { float: floats[s.photo]! } : {}),
        ...transition,
      },
    });
  });

  const layers: Layer[] = [];
  const at = (role: LineRole) => lines.findIndex((l) => l.role === role);
  const span = (i: number) => times[i] ?? { start: 0, end: total };
  const textW = SAFE.right - SAFE.left;

  // The opening line, big, under the top bar, from the first frame until it has been said.
  const hookAt = at("hook");
  const hookEnd = hookAt >= 0 ? span(hookAt).end + 250 : 0;
  if (hookAt >= 0) {
    const hook = lines[hookAt].text.trim().replace(/[.…]+$/, "");
    const size = hook.length <= 18 ? 100 : hook.length <= 36 ? 88 : 74;
    // Already there in the first frame: people decide to stay in the first second.
    // Under the top bar, or lower down when the storyboard says the top covers the product.
    const hookY = board?.hookSpot === "low" ? 900 : SAFE.top + 10;
    const { anim_in: _, ...shown } = text("sp-cau-mo", hookY, 330, hook, size, "#FFFFFF", 0, hookEnd, style.anim, { ...outline, ...font }, SAFE.left, textW);
    layers.push(shown as Layer);
  }

  // The name, once, smaller, right after the opening line.
  // When a line says the name, its subtitles already show it: no second copy at the top.
  const name = info.name.trim();
  const after = hookAt >= 0 && lines[hookAt + 1] ? span(hookAt + 1) : null;
  if (name && after && at("name") < 0) {
    layers.push(
      text("sp-ten", SAFE.top + 20, 150, name, fit(name, 64, 22), "#FFFFFF", hookEnd, Math.max(hookEnd + 1500, after.end), "fade", { weight: "bold", ...outline, ...font }, SAFE.left, textW),
    );
  }

  // The shop's service, under the call to buy, to the end. While it is said, the subtitles carry it.
  const service = info.service.trim();
  const ctaAt = at("cta");
  const serviceFrom = ctaAt >= 0 ? span(ctaAt).start + 300 : -1;
  if (service && serviceFrom >= 0) {
    const w = Math.min(textW, Math.max(420, service.length * 24 + 110));
    const x = Math.round(SAFE.left + (textW - w) / 2);
    layers.push(pill("sp-dichvu-nen", x, 960, w, 96, `${style.panel}E6`, serviceFrom, total, "pop"));
    layers.push(text("sp-dichvu", 976, 64, service, fit(service, 44, 28), style.panelInk, serviceFrom, total, "pop", { weight: "bold", shadow: false, ...font }, x, w));
  }

  // The call to the cart, in the middle of the frame, to the end. No price, no deal.
  if (ctaAt >= 0) {
    const from = span(ctaAt).start;
    const x = SAFE.left + 20;
    const w = textW - 40;
    layers.push(pill("sp-moi-nen", x, 800, w, 140, style.accent, from, total, "zoom"));
    layers.push(text("sp-moi", 822, 96, CTA_SCREEN, 62, style.accentInk, from + 80, total, "zoom", { shadow: false, ...font }, x, w));
  }
  for (const l of layers) commands.push({ op: "add_layer", layer: l });

  // The voice: the whole story in one take, or (from before) one sound per line.
  if (take) {
    commands.push({ op: "add_audio", item: { id: "sp-giong-1", asset: take.asset, start_ms: VOICE_AT, in_ms: 0, out_ms: take.ms } });
  } else {
    voices.forEach((asset, i) => {
      if (!times[i]) return;
      commands.push({ op: "add_audio", item: { id: `sp-giong-${i + 1}`, asset, start_ms: times[i].start, in_ms: 0, out_ms: lens[i] } });
    });
  }

  // The song: low under the telling, up for the last second or two when the voice is done.
  if (music && music.ms > 500) {
    const hasVoice = !!take || voices.length > 0;
    const talkEnd = hasVoice ? Math.min(total, (times[times.length - 1]?.end ?? 0) + 200) : 0;
    const under = Math.min(talkEnd, music.ms);
    if (under > 0)
      commands.push({ op: "add_audio", item: { id: "sp-nhac-1", asset: music.asset, start_ms: 0, in_ms: 0, out_ms: under, volume: 0.14, fade_in_ms: Math.min(400, Math.floor(under / 3)) } });
    const rest = Math.min(total - under, music.ms - under);
    if (rest > 300) {
      const fadeIn = hasVoice ? Math.min(300, Math.floor(rest / 3)) : 0;
      const fadeOut = Math.max(0, Math.min(1200, rest - fadeIn - 50));
      commands.push({
        op: "add_audio",
        item: { id: "sp-nhac-2", asset: music.asset, start_ms: under, in_ms: under, out_ms: under + rest, volume: hasVoice ? 0.5 : 0.6, fade_in_ms: fadeIn, fade_out_ms: fadeOut },
      });
    }
  }

  // Subtitles in short pieces, so the video reads with the sound off. The opening line is
  // already big on screen, so it has none.
  const captions: Caption[] = [];
  // The call to buy is already big on its panel, so it has none either. With a storyboard each
  // line's subtitles sit where its pictures leave room.
  lines.forEach((l, i) => {
    if (l.role === "hook" || l.role === "cta") return;
    const spot = board?.rows[i]?.spot;
    for (const p of subtitlePieces(l.text, span(i).start, span(i).end))
      captions.push({ id: `sp-pd-${captions.length + 1}`, start_ms: p.start, end_ms: p.end, text: p.text, ...(spot ? { position: SPOT_Y[spot] } : {}) });
  });
  commands.push({ op: "set_captions", captions });
  return commands;
}

/** Every word a sales video shows or says, for the last check before export. */
export function videoWords(doc: { layers: Layer[]; captions?: Caption[] }): string[] {
  return [
    ...doc.layers.flatMap((l) => ("text" in l && typeof l.text === "string" ? [l.text] : [])),
    ...(doc.captions ?? []).map((c) => c.text),
  ];
}

const png = (cv: HTMLCanvasElement) =>
  new Promise<Blob>((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error("Không tạo được ảnh khung"))), "image/png"));

/** The photo blurred and darkened over the whole frame. */
function blurredBack(g: CanvasRenderingContext2D, photo: ImageBitmap, dim = 0.7) {
  const cover = Math.max(PV_WIDTH / photo.width, PV_HEIGHT / photo.height) * 1.1;
  g.filter = `blur(48px) brightness(${dim})`;
  g.drawImage(photo, (PV_WIDTH - photo.width * cover) / 2, (PV_HEIGHT - photo.height * cover) / 2, photo.width * cover, photo.height * cover);
  g.filter = "none";
}

/** Darker at the top and bottom, so white outlined text reads over any picture. */
function shade(g: CanvasRenderingContext2D, strength = 0.45) {
  const top = g.createLinearGradient(0, 0, 0, 640);
  top.addColorStop(0, `rgba(0,0,0,${strength})`);
  top.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = top;
  g.fillRect(0, 0, PV_WIDTH, 640);
  const bottom = g.createLinearGradient(0, 1000, 0, PV_HEIGHT);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(1, `rgba(0,0,0,${strength + 0.05})`);
  g.fillStyle = bottom;
  g.fillRect(0, 1000, PV_WIDTH, PV_HEIGHT - 1000);
}

/**
 * Frames a cut-out product for 9:16: a clean backdrop in the style's colours, and the product
 * large in the middle with a soft shadow under it. With
 * `separate`, the product is left off the frame and returned on its own with its place, so the
 * video can draw it hovering over the background.
 */
export async function framePhoto(
  photo: ImageBitmap,
  style: ProductStyle,
  cutout: ImageBitmap,
  separate = false,
): Promise<{ frame: Blob; product?: { blob: Blob; x: number; y: number; w: number; h: number } }> {
  const c = document.createElement("canvas");
  c.width = PV_WIDTH;
  c.height = PV_HEIGHT;
  const g = c.getContext("2d")!;
  // A clean studio backdrop in the style's colours. Not the photo blurred: that would show the
  // product a second time as a ghost behind it.
  const grad = g.createLinearGradient(0, 0, PV_WIDTH * 0.3, PV_HEIGHT);
  grad.addColorStop(0, style.bg[0]);
  grad.addColorStop(1, style.bg[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, PV_WIDTH, PV_HEIGHT);
  const glow = g.createRadialGradient(PV_WIDTH / 2, 820, 40, PV_WIDTH / 2, 820, 640);
  glow.addColorStop(0, "rgba(255,255,255,0.45)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, PV_WIDTH, PV_HEIGHT);
  shade(g, 0.3);

  // The product fills the band between the opening line and the subtitles.
  const box = { x: 50, y: 470, w: PV_WIDTH - 100, h: 680 };
  const k = Math.min(box.w / cutout.width, box.h / cutout.height);
  const w = cutout.width * k;
  const h = cutout.height * k;
  const x = box.x + (box.w - w) / 2;
  const y = box.y + (box.h - h) / 2;
  if (!separate) {
    // A shadow on the "floor" under the product. A floating product gets none: it moves, a
    // painted shadow would not.
    g.save();
    g.fillStyle = "rgba(0,0,0,0.25)";
    g.filter = "blur(24px)";
    g.beginPath();
    g.ellipse(PV_WIDTH / 2, y + h - 10, w * 0.4, 30, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  if (!separate) g.drawImage(cutout, x, y, w, h);
  const frame = await png(c);
  if (!separate) return { frame };
  const p = document.createElement("canvas");
  p.width = Math.max(1, Math.round(w));
  p.height = Math.max(1, Math.round(h));
  p.getContext("2d")!.drawImage(cutout, 0, 0, p.width, p.height);
  return { frame, product: { blob: await png(p), x: x / PV_WIDTH, y: y / PV_HEIGHT, w: w / PV_WIDTH, h: h / PV_HEIGHT } };
}

/**
 * True when a photo was shot on a plain backdrop (a studio white, a single colour), the kind a
 * cut-out suits. A photo with a scene around the product (a room, a child playing, a picture
 * made by Gemini) is better kept whole: cutting it out loses the scene and leaves odd pieces.
 * Looks at the photo's outer edge: on a plain backdrop nearly all of it is one colour.
 */
export function plainBackground(px: Uint8ClampedArray, width: number, height: number): boolean {
  const edge: number[][] = [];
  const band = Math.max(1, Math.round(Math.min(width, height) * 0.04));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      const i = (y * width + x) * 4;
      if (px[i + 3] < 128) continue; // see-through counts as plain
      edge.push([px[i], px[i + 1], px[i + 2]]);
    }
  if (edge.length < 20) return true;
  const median = [0, 1, 2].map((c) => edge.map((p) => p[c]).sort((a, b) => a - b)[edge.length >> 1]);
  const near = edge.filter((p) => Math.hypot(p[0] - median[0], p[1] - median[1], p[2] - median[2]) < 28).length;
  return near / edge.length >= 0.8;
}

/** `plainBackground` for a picture file, on a small copy. */
export async function photoIsPlain(f: Blob): Promise<boolean> {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const k = Math.min(1, 160 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return plainBackground(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

/** How a whole photo is laid in the frame: tall ones fill it, wider ones sit on a blurred copy. */
export function sceneBox(width: number, height: number): { x: number; y: number; w: number; h: number; cover: boolean } {
  if (width / height <= 0.8) {
    // Tall enough: fill the frame, cutting a little off the sides or the top and bottom.
    const k = Math.max(PV_WIDTH / width, PV_HEIGHT / height);
    const w = width * k;
    const h = height * k;
    return { x: (PV_WIDTH - w) / 2, y: (PV_HEIGHT - h) * 0.45, w, h, cover: true };
  }
  // Square or wide: as tall as it can be while losing at most a sixth of its width on each
  // side, a little above the middle, over a blurred copy of itself.
  const k = Math.min(Math.max(PV_WIDTH / width, 1400 / height), (PV_WIDTH * 1.4) / width);
  const w = width * k;
  const h = height * k;
  return { x: (PV_WIDTH - w) / 2, y: 900 - h / 2, w, h, cover: false };
}

/**
 * Frames a whole photo for 9:16 without cutting anything out. A tall photo fills the frame; a
 * square or wide one goes across the full width over a blurred copy of itself. Either way the
 * top and bottom are shaded so the text reads.
 */
export async function frameScene(photo: ImageBitmap): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = PV_WIDTH;
  c.height = PV_HEIGHT;
  const g = c.getContext("2d")!;
  const b = sceneBox(photo.width, photo.height);
  if (!b.cover) blurredBack(g, photo);
  g.drawImage(photo, b.x, b.y, b.w, b.h);
  shade(g);
  return await png(c);
}
