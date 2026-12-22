// The user's own AI tools, from the desktop app: Claude Code writes, ChatGPT draws.
// See apps/desktop/src-tauri/src/helpers.rs for what each one may do.
import { isDesktop } from "./files";
import { parsePrice, productStyle, sayPrice, discount, type LineRole, type ProductInfo, type ScriptLine } from "./productVideo";

export const helpersAvailable = () => isDesktop();

/** Asks Claude Code (signed in on this computer) and returns its text answer. */
export async function askClaude(prompt: string, model = "sonnet"): Promise<string> {
  if (!isDesktop()) throw new Error("Claude Code chỉ dùng được trong app SGM Studio trên máy tính");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("claude_ask", { prompt, model });
}

/** The first JSON array in a reply, so a sentence around it doesn't matter. */
function jsonArray(text: string): unknown[] {
  const a = text.indexOf("[");
  const b = text.lastIndexOf("]");
  if (a < 0 || b <= a) throw new Error("Claude Code trả lời không đúng dạng");
  const v = JSON.parse(text.slice(a, b + 1));
  if (!Array.isArray(v)) throw new Error("Claude Code trả lời không đúng dạng");
  return v;
}

/** The prompt for a sales script: the facts as given, and the lines it must return. */
export function scriptPrompt(info: ProductInfo): { prompt: string; roles: LineRole[] } {
  const style = productStyle(info.style);
  const points = info.points.map((p) => p.trim()).filter(Boolean).slice(0, 4);
  const price = parsePrice(info.price);
  const pct = discount(price, parsePrice(info.oldPrice));
  const roles: LineRole[] = ["hook", "name", ...points.map(() => "point" as const)];
  if (price) roles.push("price");
  if (info.offer.trim()) roles.push("offer");
  roles.push("cta");
  const facts = [
    `Tên sản phẩm: ${info.name.trim()}`,
    ...points.map((p, i) => `Điểm nổi bật ${i + 1}: ${p}`),
    price ? `Giá bán, đọc đúng là: "${sayPrice(price)}"${pct ? `, giảm ${pct}% so với giá gốc` : ""}` : "",
    info.offer.trim() ? `Ưu đãi: ${info.offer.trim()}` : "",
    info.cta.trim() ? `Câu kêu gọi gợi ý: ${info.cta.trim()}` : "",
  ].filter(Boolean);
  const prompt = `Viết lời đọc cho một video dọc ngắn bán hàng trên Shopee, giọng ${style.name.toLowerCase()} (${style.note.toLowerCase()}).

Thông tin sản phẩm (chỉ dùng đúng những gì có ở đây, không thêm công dụng, số liệu hay cam kết nào khác):
${facts.map((f) => `- ${f}`).join("\n")}

Yêu cầu:
- Trả về đúng ${roles.length} câu theo thứ tự vai trò: ${roles.join(", ")}.
- hook: một câu mở đầu gây tò mò, không nêu giá. name: giới thiệu tên sản phẩm. point: mỗi câu nói một điểm nổi bật, theo đúng thứ tự. price: nói giá đúng cách đọc đã cho${pct ? " và phần trăm giảm" : ""}. offer: nói ưu đãi. cta: kêu gọi bấm giỏ hàng đặt ngay.
- Tiếng Việt tự nhiên như người bán hàng nói, mỗi câu tối đa 16 chữ, không emoji, không hashtag, không viết số tiền bằng chữ số.
- Chỉ trả về một mảng JSON, không giải thích: [{"role":"hook","text":"..."}, ...]`;
  return { prompt, roles };
}

/** Claude Code writes the script; the roles stay as the video needs them. */
export async function writeScriptWithClaude(info: ProductInfo): Promise<ScriptLine[]> {
  const { prompt, roles } = scriptPrompt(info);
  const items = jsonArray(await askClaude(prompt));
  const texts = items.map((x) => (x && typeof x === "object" && "text" in x ? String((x as { text: unknown }).text).trim() : "")).filter(Boolean);
  if (texts.length < roles.length) throw new Error("Claude Code viết thiếu câu, thử lại nhé");
  return roles.map((role, i) => ({ role, text: texts[i] }));
}

export type ImageBrief = {
  /** What the user asked for, in their words. */
  request: string;
  width: number;
  height: number;
  /** Brand colours, if any. */
  colors: string[];
  /** Where the design's text will go, so the picture leaves room. */
  textArea?: string;
};

const ratio = (w: number, h: number) => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  return `${w / d}:${h / d}`;
};

/** A detailed prompt without Claude: the request, the frame, the colours and room for text. */
export function basicImagePrompt(b: ImageBrief): string {
  return [
    b.request.trim(),
    `Ảnh khung ${ratio(b.width, b.height)} (${b.width}×${b.height} px), chất lượng cao, ánh sáng studio mềm, phong cách ảnh quảng cáo thương mại điện tử.`,
    b.colors.length ? `Tông màu chủ đạo: ${b.colors.join(", ")}.` : "",
    `Không có chữ, logo hay hình mờ trong ảnh. Chừa khoảng trống gọn ${b.textArea ?? "ở phần trên"} để đặt chữ sau.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Claude Code turns a short request into a detailed prompt for ChatGPT's image maker. */
export async function imagePromptWithClaude(b: ImageBrief): Promise<string> {
  const prompt = `Bạn viết prompt tạo ảnh cho ChatGPT (công cụ tạo ảnh). Người dùng làm ảnh bán hàng cho shop online.

Yêu cầu của người dùng: "${b.request.trim()}"
Khung ảnh: ${b.width}×${b.height} px, tỉ lệ ${ratio(b.width, b.height)}.
${b.colors.length ? `Màu thương hiệu: ${b.colors.join(", ")}.` : ""}
Chữ của thiết kế sẽ được đặt sau trong app, ${b.textArea ?? "ở phần trên"}.

Viết một prompt chi tiết bằng tiếng Anh (chủ thể, bố cục, góc máy, ánh sáng, chất liệu, nền, màu), ghi rõ tỉ lệ khung, yêu cầu không có chữ, logo hay hình mờ, và chừa khoảng trống cho chữ ở chỗ đã nói. Không bịa thêm thương hiệu thật. Chỉ trả về prompt, không giải thích.`;
  return (await askClaude(prompt)).trim();
}

/** Opens ChatGPT: a window of its own in the desktop app, a new tab in a browser. */
export async function openChatGPT() {
  if (isDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_chatgpt");
  } else {
    window.open("https://chatgpt.com/", "_blank", "noopener");
  }
}

/**
 * Calls `onImage` with each image the user downloads in the ChatGPT window (desktop only).
 * Returns a function that stops listening.
 */
export async function onChatGPTImage(onImage: (file: File) => void): Promise<() => void> {
  if (!isDesktop()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const { invoke } = await import("@tauri-apps/api/core");
  return listen<string>("chatgpt-download", async (e) => {
    const path = e.payload;
    if (!/\.(png|jpe?g|webp)$/i.test(path)) return;
    const bytes = await invoke<ArrayBuffer>("read_chatgpt_file", { path });
    const name = path.split(/[\\/]/).pop() ?? "chatgpt.png";
    const type = /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";
    onImage(new File([bytes], name, { type }));
  });
}
