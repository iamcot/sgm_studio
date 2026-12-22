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

/** A photo as a small JPEG in base64, for Claude Code to look at. */
async function photoForClaude(f: File): Promise<string> {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d")!;
  // A white floor under see-through product shots.
  g.fillStyle = "#FFFFFF";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

/** A shot the video still needs, with a ChatGPT prompt that keeps the real product. */
export type ShotIdea = { title: string; prompt: string; /** Which photos (0-based) to attach. */ refs: number[] };
export type PhotoDraft = { name: string; points: string[]; lines: ScriptLine[]; shots: ShotIdea[] };

/**
 * Claude Code looks at the product photos and fills in what the user left empty: the name, the
 * selling points it can see, and the whole script. What the user typed stays as typed. It never
 * makes up a price, a number or a claim the photos don't show.
 */
export async function draftFromPhotos(photos: File[], info: ProductInfo): Promise<PhotoDraft> {
  if (!isDesktop()) throw new Error("AI viết từ ảnh chỉ có trong app SGM Studio trên máy tính");
  const style = productStyle(info.style);
  const typedPoints = info.points.map((p) => p.trim()).filter(Boolean);
  const nPoints = Math.max(typedPoints.length, 3);
  const price = parsePrice(info.price);
  const pct = discount(price, parsePrice(info.oldPrice));
  const roles: LineRole[] = ["hook", "name", ...Array.from({ length: nPoints }, () => "point" as const)];
  if (price) roles.push("price");
  if (info.offer.trim()) roles.push("offer");
  roles.push("cta");
  const files = photos.slice(0, 8).map((_, i) => `anh-${i + 1}.jpg`);
  // A good short video wants about five different shots; with fewer photos, Claude says which
  // shots to add and writes a ChatGPT prompt for each, based on the real product.
  const missing = Math.max(0, 5 - files.length);
  const shotsAsk = missing
    ? `

Video chỉ mới có ${files.length} ảnh, hơi ít cho một video bán hàng. Hiểu ý đồ của bộ ảnh: sản phẩm gì, bán cho ai, muốn khoe điều gì. Ảnh có thể là ảnh ghép nhiều khung hoặc có chữ chú thích (ví dụ "có thể gấp gọn"): đọc kỹ, mỗi điểm hay như vậy nên thành một cảnh riêng. Rồi đề xuất thêm ${missing} cảnh nữa để video đủ ý, mỗi cảnh một ý khác nhau và khác ảnh đã có (ví dụ một tính năng đang được dùng như lúc gấp gọn, cận chi tiết, bé đang chơi, đủ bộ phụ kiện bày ra, góc khác, khung cảnh hợp sản phẩm). Với mỗi cảnh viết:
- "title": tên cảnh tiếng Việt, tối đa 6 chữ.
- "refs": số thứ tự các ảnh nên đính kèm cho ChatGPT ở cảnh này (ví dụ [1] hoặc [1, 2]), chọn ảnh thấy sản phẩm rõ nhất cho ý đó.
- "prompt": prompt tiếng Anh cho ChatGPT tạo ảnh. Mở đầu bằng: người dùng sẽ đính kèm ảnh sản phẩm thật; dùng nó làm mẫu chính xác, giữ nguyên sản phẩm (hình dáng, màu, chất liệu, hoa văn, chữ in sẵn, phụ kiện, tỉ lệ), không vẽ lại, không đổi màu, không thêm bớt bộ phận. Tả lại sản phẩm đúng như ảnh, rồi tả cảnh, góc máy, ánh sáng. Ảnh dọc 9:16 (1080×1920), không chữ, không logo, chừa khoảng trống phía dưới cho phụ đề. Nếu có người thì không thấy rõ mặt.`
    : "";
  const prompt = `Trong thư mục hiện tại có ${files.length} ảnh sản phẩm của một shop online: ${files.join(", ")}. Dùng công cụ Read xem từng ảnh trước.

Rồi viết nội dung cho một video dọc ngắn bán sản phẩm này trên Shopee, giọng ${style.name.toLowerCase()} (${style.note.toLowerCase()}).

Người bán đã gõ (giữ nguyên, không sửa):
${[
  info.name.trim() ? `- Tên sản phẩm: ${info.name.trim()}` : "- Tên sản phẩm: (chưa có, hãy đặt tên ngắn, đúng với thứ thấy trong ảnh)",
  ...typedPoints.map((p, i) => `- Điểm nổi bật ${i + 1}: ${p}`),
  typedPoints.length < nPoints ? `- Còn ${nPoints - typedPoints.length} điểm nổi bật chưa có: viết thêm từ những gì nhìn thấy trong ảnh (kiểu dáng, màu, chất liệu, chi tiết, cách dùng)` : "",
  price ? `- Giá, đọc đúng là: "${sayPrice(price)}"${pct ? `, giảm ${pct}% so với giá gốc` : ""}` : "",
  info.offer.trim() ? `- Ưu đãi: ${info.offer.trim()}` : "",
]
  .filter(Boolean)
  .join("\n")}

Quy tắc: chỉ nói điều thấy được trong ảnh hoặc người bán đã gõ. Không bịa giá, số đo, thời gian dùng, chứng nhận, thương hiệu hay công dụng không thấy. Tiếng Việt tự nhiên như người bán hàng nói, mỗi câu tối đa 16 chữ, không emoji, không hashtag, không viết số tiền bằng chữ số.

Lời đọc gồm đúng ${roles.length} câu theo thứ tự vai trò: ${roles.join(", ")} (hook: mở đầu gây tò mò, không nêu giá; name: giới thiệu tên; point: mỗi câu một điểm nổi bật theo thứ tự; price: nói giá; offer: nói ưu đãi; cta: kêu gọi bấm giỏ hàng đặt ngay).

Chỉ trả về một đối tượng JSON, không giải thích:
{"name": "tên sản phẩm", "points": ["điểm 1", ...đủ ${nPoints} điểm theo đúng thứ tự các câu point, gồm cả các điểm người bán đã gõ, mỗi điểm tối đa 8 chữ để hiện trên video], "lines": [{"role": "hook", "text": "..."}, ...]${missing ? ', "shots": [{"title": "...", "refs": [1], "prompt": "..."}, ...]' : ""}}${shotsAsk}`;
  const { invoke } = await import("@tauri-apps/api/core");
  const images = await Promise.all(photos.slice(0, 8).map(photoForClaude));
  const reply = await invoke<string>("claude_ask_images", { prompt, images, model: "sonnet" });
  const a = reply.indexOf("{");
  const b = reply.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("Claude Code trả lời không đúng dạng, thử lại nhé");
  const j = JSON.parse(reply.slice(a, b + 1)) as { name?: unknown; points?: unknown; lines?: unknown; shots?: unknown };
  const texts = (Array.isArray(j.lines) ? j.lines : [])
    .map((x) => (x && typeof x === "object" && "text" in x ? String((x as { text: unknown }).text).trim() : ""))
    .filter(Boolean);
  if (texts.length < roles.length) throw new Error("Claude Code viết thiếu câu, thử lại nhé");
  const points = (Array.isArray(j.points) ? j.points : []).map((p) => String(p).trim()).filter(Boolean);
  const shots = (Array.isArray(j.shots) ? j.shots : [])
    .map((x) => (x && typeof x === "object" ? (x as { title?: unknown; prompt?: unknown; refs?: unknown }) : {}))
    .map((x) => {
      const refs = (Array.isArray(x.refs) ? x.refs : [])
        .map((n) => Math.round(Number(n)) - 1)
        .filter((n, k, all) => n >= 0 && n < files.length && all.indexOf(n) === k);
      return { title: String(x.title ?? "").trim(), prompt: String(x.prompt ?? "").trim(), refs: refs.length ? refs : [0] };
    })
    .filter((x) => x.title && x.prompt)
    .slice(0, missing);
  return {
    name: typeof j.name === "string" ? j.name.trim() : "",
    points,
    lines: roles.map((role, i) => ({ role, text: texts[i] })),
    shots,
  };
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
  /** Attached pictures: photos of the real product, or example pictures to take the look from. */
  refs?: File[];
  /** True: the refs show the real product, which must stay exactly as it is. False: they are
   * examples of the look (style, framing, light, colours) and the request says what to show. */
  product?: boolean;
  /** Claude thinks up the picture itself; `request` is then only an optional hint. */
  auto?: boolean;
};

const ratio = (w: number, h: number) => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  return `${w / d}:${h / d}`;
};

/** A detailed prompt without Claude: the request, the frame, the colours and room for text. */
export function basicImagePrompt(b: ImageBrief): string {
  return [
    !b.refs?.length
      ? ""
      : b.product
        ? "Dùng ảnh sản phẩm đính kèm làm mẫu chính xác: giữ nguyên sản phẩm (hình dáng, màu sắc, chất liệu, chi tiết, phụ kiện, tỉ lệ), không vẽ lại hay đổi màu sản phẩm; chỉ thay nền, ánh sáng, góc chụp và bố cục."
        : "Lấy ảnh mẫu đính kèm làm tham khảo phong cách: bố cục, góc chụp, ánh sáng, tông màu và không khí; nội dung ảnh theo yêu cầu dưới đây, không cần chép y chủ thể trong ảnh mẫu.",
    b.request.trim() || (b.auto ? "Ảnh quảng cáo bán hàng đẹp, bối cảnh đời thường hợp với sản phẩm, đạo cụ nhẹ nhàng, cảm giác muốn mua ngay." : ""),
    `Ảnh khung ${ratio(b.width, b.height)} (${b.width}×${b.height} px), chất lượng cao, ánh sáng studio mềm, phong cách ảnh quảng cáo thương mại điện tử.`,
    b.colors.length
      ? b.refs?.length && b.product
        ? `Màu nền và đồ trang trí có thể theo tông ${b.colors.join(", ")}; không đổi màu sản phẩm.`
        : `Tông màu theo thương hiệu: ${b.colors.join(", ")}.`
      : "",
    `Không có chữ, logo hay hình mờ trong ảnh. Chừa khoảng trống gọn ${b.textArea ?? "ở phần trên"} để đặt chữ sau.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Claude Code turns a short request into a detailed prompt for ChatGPT's image maker. With
 * attached pictures it looks at them first: real product photos make the prompt describe that
 * product and tell ChatGPT to keep it exactly as in the photo; example pictures make it carry
 * over their look while the request decides what is shown. */
export async function imagePromptWithClaude(b: ImageBrief): Promise<string> {
  const refs = (b.refs ?? []).slice(0, 4);
  const files = refs.map((_, i) => `anh-${i + 1}.jpg`);
  const product = refs.length > 0 && !!b.product;
  const look = !refs.length
    ? ""
    : product
      ? `Trong thư mục hiện tại có ${files.length} ảnh sản phẩm thật của shop: ${files.join(", ")}. Dùng công cụ Read xem kỹ từng ảnh trước.\n\n`
      : `Trong thư mục hiện tại có ${files.length} ảnh mẫu người dùng thích: ${files.join(", ")}. Dùng công cụ Read xem kỹ từng ảnh trước.\n\n`;
  const colours = !b.colors.length
    ? ""
    : product
      ? `Màu thương hiệu của shop: ${b.colors.join(", ")}. Chỉ dùng cho nền, ánh sáng hay đồ trang trí; tuyệt đối không đổi màu sản phẩm.`
      : `Màu thương hiệu của shop: ${b.colors.join(", ")}. Có thể dùng làm tông màu chủ đạo.`;
  const steps = product
    ? `- Mở đầu bằng: người dùng sẽ đính kèm ảnh sản phẩm thật; dùng nó làm mẫu chính xác, giữ nguyên sản phẩm (hình dáng, màu, chất liệu, hoa văn, chữ in sẵn trên sản phẩm, phụ kiện đi kèm, tỉ lệ), không vẽ lại, không đổi màu, không thêm hay bớt bộ phận.
- Tả lại sản phẩm đúng như trong ảnh (màu thật, các bộ phận, phụ kiện thấy được) để ChatGPT bám theo.
- Sau đó mới tả bố cục, nền, góc máy, ánh sáng theo yêu cầu người dùng.`
    : refs.length
      ? `- Mở đầu bằng: người dùng sẽ đính kèm ảnh mẫu để tham khảo phong cách, không phải để chép y.
- Tả cụ thể phong cách lấy từ ảnh mẫu: bố cục, góc máy, ánh sáng, tông màu, chất liệu, không khí.
- Chủ thể và nội dung theo yêu cầu người dùng; không chép người, sản phẩm, chữ hay logo có trong ảnh mẫu.`
      : "- Tả chủ thể, bố cục, góc máy, ánh sáng, chất liệu, nền, màu.";
  const prompt = `${look}Bạn viết prompt tạo ảnh cho ChatGPT (công cụ tạo ảnh). Người dùng làm ảnh bán hàng cho shop online.

${
  b.auto
    ? `Người dùng nhờ bạn tự nghĩ ý tưởng${b.request.trim() ? ` (gợi ý thêm của họ: "${b.request.trim()}")` : ""}: ${refs.length ? "xem ảnh, đoán sản phẩm là gì, bán cho ai, điểm hay nhất là gì" : "dựa vào gợi ý và màu thương hiệu"}, rồi chọn một cảnh chụp quảng cáo hấp dẫn nhất cho ảnh bán hàng trên sàn thương mại điện tử (bối cảnh, đạo cụ, góc máy, ánh sáng, cảm xúc). Nói ngắn ý tưởng đó bằng tiếng Anh ngay trong prompt.`
    : `Yêu cầu của người dùng: "${b.request.trim()}"`
}
Khung ảnh: ${b.width}×${b.height} px, tỉ lệ ${ratio(b.width, b.height)}.
${colours}
Chữ của thiết kế sẽ được đặt sau trong app, ${b.textArea ?? "ở phần trên"}.

Viết một prompt chi tiết bằng tiếng Anh:
${steps}
- Ghi rõ tỉ lệ khung, không thêm chữ, logo hay hình mờ mới, chừa khoảng trống cho chữ ở chỗ đã nói. Không bịa thương hiệu thật.
Chỉ trả về prompt, không giải thích.`;
  if (!refs.length) return (await askClaude(prompt)).trim();
  const { invoke } = await import("@tauri-apps/api/core");
  const images = await Promise.all(refs.map(photoForClaude));
  return (await invoke<string>("claude_ask_images", { prompt, images, model: "sonnet" })).trim();
}

/** Puts a picture on the clipboard as PNG, to paste into ChatGPT next to the prompt. */
export async function copyImage(f: File): Promise<void> {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  const png = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Không chép được ảnh"))), "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** The event that asks the editor to show its ChatGPT tab. */
export const OPEN_CHATGPT_EVENT = "sgm-open-chatgpt";

/** Opens ChatGPT: the ChatGPT tab of the desktop app, a new browser tab otherwise. */
export async function openChatGPT() {
  if (isDesktop()) window.dispatchEvent(new Event(OPEN_CHATGPT_EVENT));
  else window.open("https://chatgpt.com/", "_blank", "noopener");
}

/**
 * Puts the ChatGPT page over `box` (CSS pixels in the window), or hides it with null. It is a
 * webview of its own inside the app's window, with no access to the app; the page and the
 * sign-in stay while it is hidden.
 */
export function placeChatGPT(box: { x: number; y: number; width: number; height: number } | null): Promise<void> {
  // One call at a time, in order, so the tab is made once and the last place wins.
  const run = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("chatgpt_tab", box ? { ...box, visible: true } : { x: 0, y: 0, width: 100, height: 100, visible: false });
  };
  const next = placing.then(run, run);
  placing = next.catch(() => {});
  return next;
}
let placing: Promise<void> = Promise.resolve();

/**
 * Calls `onImage` with each image the user downloads in the ChatGPT window (desktop only).
 * Returns a function that stops listening.
 */
export async function onChatGPTImage(onImage: (file: File) => void): Promise<() => void> {
  if (!isDesktop()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const { invoke } = await import("@tauri-apps/api/core");
  const seen = new Set<string>();
  return listen<string>("chatgpt-download", async (e) => {
    const path = e.payload;
    if (!/\.(png|jpe?g|webp)$/i.test(path)) return;
    // One file comes in once, even if its download is reported twice or saved again under a
    // new name (the same picture downloaded twice).
    if (seen.has(path)) return;
    seen.add(path);
    const bytes = await invoke<ArrayBuffer>("read_chatgpt_file", { path });
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
    if (seen.has(hash)) return;
    seen.add(hash);
    const name = path.split(/[\\/]/).pop() ?? "chatgpt.png";
    const type = /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";
    onImage(new File([bytes], name, { type }));
  });
}
