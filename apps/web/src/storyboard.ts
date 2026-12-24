// The storyboard of a sales video: before anything is put together, Claude looks at every photo
// and every Gemini clip (a few frames of each) next to each line of the script, and says which
// picture goes with which line, from which second of a clip, and where the words can sit without
// covering the product. A line that no picture shows is rewritten to fit what there is, or keeps
// a note saying what scene is missing. The owner checks the board and changes it before the
// video is made (24/12/2026: the first auto videos showed the accessories while the voice talked
// about the canopy, and cut to another photo in the middle of a sentence).
import { isDesktop } from "./files";
import type { Board, BoardRow, LineRole, ProductInfo, ScriptLine, TextSpot } from "./productVideo";
export { SPOT_Y, type Board, type BoardRow, type TextSpot } from "./productVideo";

/** One picture of the video as Claude sees it: a photo, or a photo with its Gemini clip. */
export type BoardMedia = { still: Blob; clip?: Blob };

const W = 288;
const H = 512;

/** A 9:16 look at a photo, about as the video frames it: the whole photo over a blurred copy. */
async function stillFrame(f: Blob, g: CanvasRenderingContext2D, x: number) {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const cover = Math.max(W / bmp.width, H / bmp.height);
  g.save();
  g.filter = "blur(12px) brightness(0.9)";
  g.drawImage(bmp, x + (W - bmp.width * cover) / 2, (H - bmp.height * cover) / 2, bmp.width * cover, bmp.height * cover);
  g.restore();
  const fit = Math.min(W / bmp.width, H / bmp.height);
  g.drawImage(bmp, x + (W - bmp.width * fit) / 2, (H - bmp.height * fit) / 2, bmp.width * fit, bmp.height * fit);
}

/** Frames of a clip at the given seconds, drawn side by side from `x`. */
async function clipFrames(clip: Blob, at: number[], g: CanvasRenderingContext2D) {
  const url = URL.createObjectURL(clip);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = url;
  try {
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("Không đọc được clip"));
    });
    for (let i = 0; i < at.length; i++) {
      await new Promise<void>((ok) => {
        v.onseeked = () => ok();
        v.currentTime = Math.min(at[i], Math.max(0, v.duration - 0.05));
      });
      const cover = Math.max(W / v.videoWidth, H / v.videoHeight);
      g.drawImage(v, i * W + (W - v.videoWidth * cover) / 2, (H - v.videoHeight * cover) / 2, v.videoWidth * cover, v.videoHeight * cover);
      label(g, i * W, `${at[i]}s`);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

function label(g: CanvasRenderingContext2D, x: number, s: string) {
  g.fillStyle = "rgb(0 0 0 / 0.7)";
  g.fillRect(x + 6, 6, 52, 30);
  g.fillStyle = "#FFFFFF";
  g.font = "bold 20px sans-serif";
  g.fillText(s, x + 12, 28);
}

/** How long a clip is, in seconds. */
async function clipSeconds(clip: Blob): Promise<number> {
  const url = URL.createObjectURL(clip);
  const v = document.createElement("video");
  v.preload = "metadata";
  v.src = url;
  try {
    return await new Promise<number>((ok) => {
      v.onloadedmetadata = () => ok(Number.isFinite(v.duration) ? v.duration : 5);
      v.onerror = () => ok(5);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The seconds of a clip Claude is shown: the start, the middle and near the end. */
export const framesAt = (seconds: number) => {
  const end = Math.max(0, Math.floor((seconds - 0.4) * 2) / 2);
  const mid = Math.round(end * 2) / 4;
  return [...new Set([0, mid, end])];
};

/** One picture for Claude: a 9:16 still, or a strip of a clip's frames with their times. */
export async function boardImage(m: BoardMedia): Promise<{ data: string; seconds?: number[] }> {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  let seconds: number[] | undefined;
  if (m.clip) {
    seconds = framesAt(await clipSeconds(m.clip));
    c.width = W * seconds.length;
    c.height = H;
    g.fillStyle = "#000";
    g.fillRect(0, 0, c.width, c.height);
    await clipFrames(m.clip, seconds, g);
  } else {
    c.width = W;
    c.height = H;
    await stillFrame(m.still, g, 0);
  }
  return { data: c.toDataURL("image/jpeg", 0.82).split(",")[1], seconds };
}

const ROLE_NAMES: Partial<Record<LineRole, string>> = {
  hook: "câu mở, hiện to trên màn hình từ khung đầu",
  name: "tên sản phẩm",
  cta: "lời mời mua, cuối video",
  service: "dịch vụ của shop",
};

/** What Claude is asked. Exported for tests. */
export function boardRequest(opts: { media: { seconds?: number[] }[]; lines: ScriptLine[]; info: ProductInfo }): string {
  const pics = opts.media
    .map((m, i) =>
      m.seconds
        ? `- anh-${i + 1}.jpg: hình ${i + 1}, một clip động; ảnh là các khung hình ở giây ${m.seconds.join(", ")}, ghi ở góc trái.`
        : `- anh-${i + 1}.jpg: hình ${i + 1}, ảnh tĩnh (máy quay chỉ lướt nhẹ).`,
    )
    .join("\n");
  const lines = opts.lines.map((l, i) => `${i + 1}. [${ROLE_NAMES[l.role] ?? l.role}] ${l.text}`).join("\n");
  const wish = opts.info.wish?.trim();
  return `Trong thư mục hiện tại có ${opts.media.length} ảnh, mỗi ảnh là một hình của video dọc 9:16 bán "${opts.info.name.trim() || "sản phẩm"}". Dùng công cụ Read xem kỹ từng ảnh trước.
${pics}

Lời đọc của video, mỗi câu là một cảnh:
${lines}
${wish ? `\nYêu cầu riêng của người bán: "${wish}"\n` : ""}
Bạn là người dựng phim. Dựng phân cảnh để hình luôn khớp với câu đang đọc:
- Mỗi câu chọn 1 hoặc 2 hình (số thứ tự hình) thấy rõ đúng điều câu đó nói. Câu nói về mái che thì hình phải thấy mái che; câu nói về búp bê thì hình phải thấy búp bê; câu nói về phụ kiện thì hình phải thấy phụ kiện đó. Câu dài thì 2 hình cùng khớp, hình thứ hai hiện ở nửa sau câu.
- Câu mở chọn hình bắt mắt nhất, thấy cả sản phẩm. Lời mời mua chọn hình thấy cả sản phẩm.
- Hai câu liền nhau tránh cùng một hình nếu còn hình khác cũng khớp.
- Hình là clip thì ghi "from_ms": mili giây bắt đầu, để đoạn chuyển động khớp với câu (ví dụ tay chỉ vào bình sữa đúng lúc nói bình sữa).
- "spot": chữ của câu đặt ở "top" (dải 16% đến 30% chiều cao khung, tính từ trên) hay "low" (dải 55% đến 65%). Chọn dải không che sản phẩm, mặt búp bê hay nhân vật, và tay đang làm động tác. Hai dải đều che thì chọn dải che ít phần quan trọng hơn.
- "hook_spot": chỗ đặt câu mở, theo cách trên, trên hình của câu mở.
- Câu nào không có hình nào khớp: viết lại "text" cho khớp với hình đang có, giữ ý bán hàng, giữ giọng, không thêm giá, giảm giá hay freeship, không bịa tính năng; hoặc giữ nguyên câu và ghi "note" bằng tiếng Việt cảnh cần thêm (tối đa 12 chữ). Câu đã khớp thì không ghi "text" hay "note".
Chỉ trả về một JSON, không giải thích:
{"hook_spot": "top", "rows": [{"line": 1, "media": [1], "from_ms": 0, "spot": "low"}, {"line": 2, "media": [3, 2], "spot": "top", "text": "...", "note": "..."}]}`;
}

/** Reads Claude's reply into a board for these lines; anything missing gets a safe default. */
export function readBoard(reply: string, lines: ScriptLine[], media: number): { board: Board; texts: (string | undefined)[] } {
  const a = reply.indexOf("{");
  const b = reply.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("Claude Code trả lời không đúng dạng, thử lại nhé");
  const j = JSON.parse(reply.slice(a, b + 1)) as { hook_spot?: unknown; rows?: unknown };
  const spot = (v: unknown): TextSpot => (v === "top" ? "top" : "low");
  const got = new Map<number, { [k: string]: unknown }>();
  for (const r of Array.isArray(j.rows) ? j.rows : []) {
    if (r && typeof r === "object" && Number.isInteger((r as { line?: unknown }).line)) got.set((r as { line: number }).line - 1, r as { [k: string]: unknown });
  }
  const texts: (string | undefined)[] = [];
  const rows = lines.map((_, i): BoardRow => {
    const r = got.get(i);
    const picks = (Array.isArray(r?.media) ? r.media : [])
      .map((n) => Number(n) - 1)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < media)
      .slice(0, 2);
    const text = typeof r?.text === "string" && r.text.trim() ? r.text.trim() : undefined;
    texts.push(text);
    const note = typeof r?.note === "string" && r.note.trim() ? r.note.trim() : undefined;
    const from = Number(r?.from_ms);
    return {
      media: picks.length ? [...new Set(picks)] : [i === 0 ? 0 : i % media],
      ...(Number.isFinite(from) && from > 0 ? { from_ms: Math.round(from) } : {}),
      spot: spot(r?.spot),
      ...(note ? { note } : {}),
    };
  });
  return { board: { rows, hookSpot: spot(j.hook_spot) }, texts };
}

/** Claude's storyboard for the video (desktop app only). */
export async function storyboard(opts: { media: BoardMedia[]; lines: ScriptLine[]; info: ProductInfo }): Promise<{ board: Board; texts: (string | undefined)[] }> {
  if (!isDesktop()) throw new Error("Phân cảnh bằng Claude chỉ có trong app SGM Studio trên máy tính");
  const media = opts.media.slice(0, 8);
  const shots = await Promise.all(media.map(boardImage));
  const prompt = boardRequest({ media: shots, lines: opts.lines, info: opts.info });
  const { invoke } = await import("@tauri-apps/api/core");
  const reply = await invoke<string>("claude_ask_images", { prompt, images: shots.map((s) => s.data), model: "sonnet" });
  return readBoard(reply, opts.lines, media.length);
}

/** A still of a clip (a moment in, past any fade), as a JPEG file named after it. */
export async function stillOf(clip: File): Promise<File> {
  const url = URL.createObjectURL(clip);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = url;
  try {
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("Không đọc được clip"));
    });
    await new Promise<void>((ok) => {
      v.onseeked = () => ok();
      v.currentTime = Math.min(0.5, Math.max(0, v.duration / 4));
    });
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Không đọc được clip"))), "image/jpeg", 0.9));
    return new File([blob], `${clip.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
