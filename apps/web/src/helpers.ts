// The user's own AI tools, from the desktop app: Claude Code writes, Gemini draws and moves.
// See apps/desktop/src-tauri/src/helpers.rs for what each one may do.
import { isDesktop } from "./files";
import { GEMINI_IMAGE_RULES, LEAVE_OUT_RULE, MANY_ANGLES, PRODUCT_FIDELITY, isVertical, motionPromptRequest, withFidelity } from "./geminiPrompts";
import { VIDEO_KINDS, VOICE_TAGS, cleanTag, kindRoles, productStyle, videoKind, type LineRole, type ProductInfo, type ScriptLine, type VideoKind } from "./productVideo";

export const helpersAvailable = () => isDesktop();

/** Asks Claude Code (signed in on this computer) and returns its text answer. */
export async function askClaude(prompt: string, model = "sonnet"): Promise<string> {
  if (!isDesktop()) throw new Error("Claude Code chỉ dùng được trong app SGM Studio trên máy tính");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("claude_ask", { prompt, model });
}

/** The rules every sales script follows, whoever asks Claude for it. */
const SCRIPT_RULES = `Quy tắc bắt buộc:
- Không bao giờ nói giá, số tiền, phần trăm, giảm giá, sale, freeship, voucher hay khuyến mãi, kể cả nói tránh: cùng một video đăng ở nhiều sàn vào nhiều lúc, giá mỗi nơi mỗi khác. Dịch vụ của shop (nếu người bán gõ) thì được nói.
- Chỉ nói điều thấy được trong ảnh hoặc người bán đã gõ. Không bịa số đo, thời gian dùng, chứng nhận, thương hiệu, công dụng, số lượng đã bán hay lời khen của khách.
- Không hối thúc giả như "sắp hết hàng", "chỉ hôm nay".

Cách kể (quan trọng nhất):
- Viết thành MỘT câu chuyện ngắn liền mạch, giọng đọc một hơi từ đầu đến cuối như một người thật đang kể cho bạn nghe. Không phải thuyết minh cho từng ảnh, không đọc danh sách tính năng.
- Chọn một góc kể và giữ đến cuối: mẹ kể chuyện con, góc nhìn của bé, một khoảnh khắc trong ngày (đi dạo, sinh nhật, mở quà). Câu chuyện có mở, có diễn biến, có kết.
- Mỗi câu nối vào câu trước bằng ý hoặc từ chuyển tự nhiên ("thế là", "mà nè", "đã vậy còn", "nhờ vậy", "đến lúc", "chưa hết đâu"), trừ câu mở. Đọc liền các câu phải thấy trôi như một đoạn văn nói.
- Không mở câu bằng "Đây là", "Sản phẩm có", "Kèm theo có", "Ngoài ra". Không gọi tên các phần như đọc thông số.
- Điểm nổi bật lồng vào một hành động hay cảm xúc trong câu chuyện (ví dụ: "bé gấp xe lại chỉ bằng một tay rồi chạy theo mẹ"), không nói kiểu liệt kê.
- Câu mời mua là lời kết của câu chuyện, nhẹ nhàng, rồi mới mời bấm giỏ hàng bên dưới.
- Tiếng Việt tự nhiên như nói chuyện, không emoji, không hashtag. Mỗi câu kết thúc bằng dấu chấm, chấm hỏi hoặc chấm than.
- Câu mở tối đa 9 chữ, hiện to trên màn hình trong 3 giây đầu: sản phẩm hay câu chuyện là chủ đề, người xem hiểu ngay video nói về gì. Kiểu câu mở tốt: một nỗi phiền quen thuộc ("Gấp xe đẩy mãi không xong?"), khoe kết quả ("Gấp gọn chỉ bằng một tay"), một câu hỏi, hay mở đầu một chuyện ("Sáng nay bé nhà mình đòi đi dạo").
- Mỗi câu khác tối đa 18 chữ. Cả bài khoảng 60 đến 90 chữ để video dài 21 đến 34 giây.

Giọng đọc (ElevenLabs đọc theo thẻ cảm xúc):
- Mỗi câu kèm "tag": một thẻ tiếng Anh cho cách đọc câu đó, chọn trong danh sách: ${VOICE_TAGS.join(", ")}. Có thể ghép hai thẻ bằng dấu phẩy, ví dụ "excited, laughs".
- Thẻ đi theo cảm xúc của câu chuyện: câu mở thường "excited" hay "curious", lúc kể nỗi phiền có thể "sighs", lúc sản phẩm xuất hiện "happy" hay "amazed", chi tiết đáng yêu "playful", dịch vụ shop "warm", lời mời "enthusiastic". Đổi thẻ khi cảm xúc đổi, đừng câu nào cũng như nhau. Thỉnh thoảng một tiếng cười nhỏ ("laughs") cho tự nhiên, tối đa một lần.
- Thẻ chỉ để giọng đọc, không viết thẻ hay dấu ngoặc vuông vào "text".`;

/** What each line does, for Claude. */
const ROLE_HELP: Record<LineRole, string> = {
  hook: "câu mở",
  name: "sản phẩm xuất hiện trong câu chuyện, nhắc tên tự nhiên, nối với câu mở",
  problem: "nêu một nỗi phiền quen thuộc mà sản phẩm giải quyết",
  solution: "sản phẩm xuất hiện và xử lý đúng điều câu trước nói (ở kiểu Kết quả trước: vì sao có được kết quả ở câu mở)",
  before: "cách cũ, khi chưa có sản phẩm, bất tiện ra sao",
  after: "có sản phẩm rồi thì khác thế nào",
  unbox: "mở hộp, bên trong có những gì",
  point: "một điểm nổi bật lồng vào một hành động trong câu chuyện, mỗi câu một điểm, theo đúng thứ tự, nối với câu trước",
  service: "câu chuyện chuyển sang shop một cách tự nhiên: dịch vụ của shop",
  cta: "kết câu chuyện, rồi mời bấm giỏ hàng bên dưới",
};

const rolesText = (roles: LineRole[]) =>
  roles.map((r, i) => `${i + 1}. ${r}: ${ROLE_HELP[r]}`).join("\n");

/** A script Claude wrote for one kind of video, with other opening lines to choose from. */
export type KindScript = { kind: VideoKind; why: string; hooks: string[]; lines: ScriptLine[] };

const textOf = (x: unknown) => (x && typeof x === "object" && "text" in x ? String((x as { text: unknown }).text).trim() : typeof x === "string" ? x.trim() : "");

/** Turns Claude's answer for one kind into a script, or null when it is short of lines. */
function toKindScript(kind: VideoKind, roles: LineRole[], raw: { hooks?: unknown; lines?: unknown; why?: unknown }): KindScript | null {
  const items = (Array.isArray(raw.lines) ? raw.lines : []).filter((x) => textOf(x));
  if (items.length < roles.length) return null;
  const lines = roles.map((role, i): ScriptLine => {
    const tag = cleanTag((items[i] as { tag?: unknown })?.tag);
    // A stray tag written into the words is taken out of them.
    return { role, text: textOf(items[i]).replace(/\[[^\]]*\]\s*/g, "").trim(), ...(tag ? { tag } : {}) };
  });
  const hooks = [lines[0].text, ...(Array.isArray(raw.hooks) ? raw.hooks : []).map(textOf)]
    .filter(Boolean)
    .filter((h, i, all) => all.indexOf(h) === i)
    .slice(0, 4);
  return { kind, why: typeof raw.why === "string" ? raw.why.trim() : "", hooks, lines };
}

/** The prompt for a script from what the user typed, in the kind they picked. */
/**
 * The owner's own ask for this video, passed to every Claude step. It shapes the ideas, never the
 * standing rules: no price on screen and no changed product, whatever it says.
 */
export const wishLine = (info: { wish?: string }) =>
  info.wish?.trim()
    ? `\nYêu cầu riêng của người bán cho video này (làm theo, trừ khi trái với các quy tắc dưới đây): "${info.wish.trim()}"\n`
    : "";

export function scriptPrompt(info: ProductInfo): { prompt: string; roles: LineRole[] } {
  const style = productStyle(info.style);
  const kind = videoKind(info.kind);
  const points = info.points.map((p) => p.trim()).filter(Boolean).slice(0, 4);
  const roles = kindRoles(info.kind, points.length, !!info.service.trim());
  const facts = [
    `Tên sản phẩm: ${info.name.trim()}`,
    ...points.map((p, i) => `Điểm nổi bật ${i + 1}: ${p}`),
    info.service.trim() ? `Dịch vụ của shop: ${info.service.trim()}` : "",
    info.cta.trim() ? `Câu mời mua gợi ý: ${info.cta.trim()}` : "",
  ].filter(Boolean);
  const prompt = `Viết lời đọc cho một video dọc ngắn bán hàng trên Shopee Video và TikTok Shop, giọng ${style.name.toLowerCase()} (${style.note.toLowerCase()}).

Kiểu video: ${kind.name}, ${kind.note.toLowerCase()}.

Thông tin sản phẩm (chỉ dùng đúng những gì có ở đây):
${facts.map((f) => `- ${f}`).join("\n")}
${wishLine(info)}
${SCRIPT_RULES}

Lời đọc gồm đúng ${roles.length} câu theo thứ tự:
${rolesText(roles)}

Viết thêm 2 câu mở khác kiểu nhau để người bán chọn.

Chỉ trả về một đối tượng JSON, không giải thích:
{"lines": [{"role": "hook", "text": "...", "tag": "excited"}, ...], "hooks": ["câu mở khác 1", "câu mở khác 2"]}`;
  return { prompt, roles };
}

/** Claude Code writes the script for the kind the user picked; the roles stay as the video needs them. */
export async function writeScriptWithClaude(info: ProductInfo): Promise<KindScript> {
  const { prompt, roles } = scriptPrompt(info);
  const j = jsonObject(await askClaude(prompt));
  const s = toKindScript(info.kind, roles, j);
  if (!s) throw new Error("Claude Code viết thiếu câu, thử lại nhé");
  return s;
}

/** The first JSON object in a reply. */
function jsonObject(text: string): { [k: string]: unknown } {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("Claude Code trả lời không đúng dạng, thử lại nhé");
  const v = JSON.parse(text.slice(a, b + 1));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Claude Code trả lời không đúng dạng, thử lại nhé");
  return v as { [k: string]: unknown };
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

/** A shot the video still needs, with a Gemini prompt that keeps the real product. */
export type ShotIdea = { title: string; prompt: string; /** Which photos (0-based) to attach. */ refs: number[]; /** The picture Gemini drew for it. */ drawn?: File };
export type PhotoDraft = { name: string; points: string[]; scripts: KindScript[]; shots: ShotIdea[] };

/**
 * Claude Code looks at the product photos, picks the two kinds of video that suit them best and
 * writes a script for each, with other opening lines to choose from. It fills in the name and
 * selling points the user left empty (what the user typed stays as typed), and says which shots
 * the first kind still needs, each with a Gemini prompt. Never a price.
 */
export async function draftFromPhotos(photos: File[], info: ProductInfo): Promise<PhotoDraft> {
  if (!isDesktop()) throw new Error("AI viết từ ảnh chỉ có trong app SGM Studio trên máy tính");
  const style = productStyle(info.style);
  const typedPoints = info.points.map((p) => p.trim()).filter(Boolean);
  const nPoints = Math.min(4, Math.max(typedPoints.length, 3));
  const service = !!info.service.trim();
  const files = photos.slice(0, 8).map((_, i) => `anh-${i + 1}.jpg`);
  const kinds = VIDEO_KINDS.map(
    (k) =>
      `### ${k.id}: ${k.name}
${k.note}. Hợp với: ${k.suits.toLowerCase()}.
Cảnh cần có: ${k.shots.join("; ")}.
Các câu theo thứ tự:
${rolesText(kindRoles(k.id, nPoints, service))}`,
  ).join("\n\n");
  // A good short video wants five or six different shots; with fewer photos, Claude says which
  // shots the story still needs and writes a Gemini prompt for each, based on the real product.
  const missing = Math.min(3, Math.max(0, 6 - files.length));
  const shotsAsk = missing
    ? `

Video mới có ${files.length} ảnh. Ảnh có thể là ảnh ghép nhiều khung hoặc có chữ chú thích (ví dụ "có thể gấp gọn"): đọc kỹ. So các ảnh đang có với danh sách "Cảnh cần có" của kiểu video thứ nhất em chọn, rồi đề xuất tối đa ${missing} cảnh còn thiếu, mỗi cảnh một ý khác nhau và khác ảnh đã có. Với mỗi cảnh viết:
- "title": tên cảnh tiếng Việt, tối đa 6 chữ.
- "refs": số thứ tự các ảnh app sẽ đính kèm cho Gemini ở cảnh này (ví dụ [1] hoặc [1, 2, 3]), tối đa 4 ảnh: ảnh thấy sản phẩm rõ nhất cho ý đó, cộng thêm các góc khác cần để Gemini vẽ đúng phần sản phẩm hiện trong cảnh.
- "prompt": prompt tiếng Anh cho Gemini vẽ ảnh khung dọc 9:16 cho video, theo đúng các quy tắc này:
${GEMINI_IMAGE_RULES}`
    : "";
  const prompt = `Trong thư mục hiện tại có ${files.length} ảnh sản phẩm của một shop online: ${files.join(", ")}. Dùng công cụ Read xem từng ảnh trước.${files.length > 1 ? " Các ảnh thường là cùng một sản phẩm chụp nhiều góc; xem hết để nắm đủ chi tiết." : ""} Ảnh có thể còn dính tay, dây, hộp hay đồ xung quanh: đó không phải sản phẩm, đừng nói về chúng.

Rồi viết lời đọc cho video dọc ngắn bán sản phẩm này trên Shopee Video và TikTok Shop, giọng ${style.name.toLowerCase()} (${style.note.toLowerCase()}).

Người bán đã gõ (giữ nguyên, không sửa):
${[
  info.name.trim() ? `- Tên sản phẩm: ${info.name.trim()}` : "- Tên sản phẩm: (chưa có, hãy đặt tên ngắn, đúng với thứ thấy trong ảnh)",
  ...typedPoints.map((p, i) => `- Điểm nổi bật ${i + 1}: ${p}`),
  typedPoints.length < nPoints
    ? `- Còn ${nPoints - typedPoints.length} điểm nổi bật chưa có: viết thêm từ những gì nhìn thấy trong ảnh (kiểu dáng, màu, chất liệu, chi tiết, cách dùng)`
    : "",
  service ? `- Dịch vụ của shop: ${info.service.trim()}` : "",
]
  .filter(Boolean)
  .join("\n")}
${wishLine(info)}
${SCRIPT_RULES}

Có 5 kiểu video:

${kinds}

Chọn 2 kiểu hợp nhất với sản phẩm và bộ ảnh này, kiểu hợp nhất trước. Với mỗi kiểu, viết đủ các câu theo đúng thứ tự của kiểu đó, cộng thêm 2 câu mở khác kiểu nhau để người bán chọn, và một câu ngắn nói vì sao kiểu này hợp.

Chỉ trả về một đối tượng JSON, không giải thích:
{"name": "tên sản phẩm", "points": ["điểm 1", ...đủ ${nPoints} điểm theo đúng thứ tự các câu point, gồm cả các điểm người bán đã gõ, mỗi điểm tối đa 8 chữ], "scripts": [{"kind": "van-de", "why": "...", "lines": [{"role": "hook", "text": "...", "tag": "excited"}, ...], "hooks": ["...", "..."]}, {...}]${missing ? ', "shots": [{"title": "...", "refs": [1], "prompt": "..."}, ...]' : ""}}${shotsAsk}`;
  const { invoke } = await import("@tauri-apps/api/core");
  const images = await Promise.all(photos.slice(0, 8).map(photoForClaude));
  const j = jsonObject(await invoke<string>("claude_ask_images", { prompt, images, model: "sonnet" }));
  // One script at the top level, without "scripts", is taken as the kind already picked.
  const raw = Array.isArray(j.scripts) ? j.scripts : Array.isArray(j.lines) ? [{ kind: info.kind, why: "", hooks: j.hooks, lines: j.lines }] : [];
  const scripts = raw
    .map((x) => (x && typeof x === "object" ? (x as { kind?: unknown; why?: unknown; hooks?: unknown; lines?: unknown }) : {}))
    .map((x) => {
      const kind = VIDEO_KINDS.find((k) => k.id === x.kind)?.id;
      return kind ? toKindScript(kind, kindRoles(kind, nPoints, service), x) : null;
    })
    .filter((s): s is KindScript => !!s)
    .filter((s, i, all) => all.findIndex((t) => t.kind === s.kind) === i)
    .slice(0, 2);
  if (!scripts.length) throw new Error("Claude Code viết thiếu câu, thử lại nhé");
  const points = (Array.isArray(j.points) ? j.points : []).map((p) => String(p).trim()).filter(Boolean);
  const shots = (Array.isArray(j.shots) ? j.shots : [])
    .map((x) => (x && typeof x === "object" ? (x as { title?: unknown; prompt?: unknown; refs?: unknown }) : {}))
    .map((x) => {
      const refs = (Array.isArray(x.refs) ? x.refs : [])
        .map((n) => Math.round(Number(n)) - 1)
        .filter((n, k, all) => n >= 0 && n < files.length && all.indexOf(n) === k);
      const prompt = String(x.prompt ?? "").trim();
      return { title: String(x.title ?? "").trim(), prompt: prompt && withFidelity(prompt), refs: refs.length ? refs : [0] };
    })
    .filter((x) => x.title && x.prompt)
    .slice(0, missing);
  return { name: typeof j.name === "string" ? j.name.trim() : "", points, scripts, shots };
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
        ? `${PRODUCT_FIDELITY} Dùng ảnh sản phẩm đính kèm làm mẫu chính xác: giữ nguyên sản phẩm (hình dáng, màu sắc, chất liệu, chi tiết, phụ kiện, tỉ lệ), không vẽ lại hay đổi màu sản phẩm; chỉ thay nền, ánh sáng, góc chụp và bố cục.`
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

/** Claude Code turns a short request into a detailed prompt for Gemini's image maker. With
 * attached pictures it looks at them first: real product photos make the prompt describe that
 * product and tell Gemini to keep it exactly as in the photo; example pictures make it carry
 * over their look while the request decides what is shown. The pictures go to Gemini too. */
export async function imagePromptWithClaude(b: ImageBrief): Promise<string> {
  const refs = (b.refs ?? []).slice(0, 4);
  const files = refs.map((_, i) => `anh-${i + 1}.jpg`);
  const product = refs.length > 0 && !!b.product;
  const look = !refs.length
    ? ""
    : product
      ? `Trong thư mục hiện tại có ${files.length} ảnh sản phẩm thật của shop: ${files.join(", ")}. Dùng công cụ Read xem kỹ từng ảnh trước.${files.length > 1 ? " Đây là cùng một sản phẩm chụp nhiều góc hoặc nhiều trạng thái (trước, sau, bên, lúc gấp, cận cảnh); xem hết để nắm đủ chi tiết." : ""} Ảnh có thể chưa cắt gọn, còn dính tay, dây, hộp hay đồ xung quanh không phải sản phẩm.\n\n`
      : `Trong thư mục hiện tại có ${files.length} ảnh mẫu người dùng thích: ${files.join(", ")}. Dùng công cụ Read xem kỹ từng ảnh trước.\n\n`;
  const colours = !b.colors.length
    ? ""
    : product
      ? `Màu thương hiệu của shop: ${b.colors.join(", ")}. Chỉ dùng cho nền, ánh sáng hay đồ trang trí; tuyệt đối không đổi màu sản phẩm.`
      : `Màu thương hiệu của shop: ${b.colors.join(", ")}. Có thể dùng làm tông màu chủ đạo.`;
  const steps = product
    ? `- Mở đầu bằng: ảnh sản phẩm thật được đính kèm; dùng nó làm mẫu chính xác, giữ nguyên sản phẩm (hình dáng, màu, chất liệu, hoa văn, chữ in sẵn trên sản phẩm, phụ kiện đi kèm, tỉ lệ), không vẽ lại, không đổi màu, không thêm hay bớt bộ phận.
- ${MANY_ANGLES}
- Tả lại sản phẩm đúng như trong ảnh (màu thật, các bộ phận, phụ kiện thấy được) để Gemini bám theo.
- Sau đó mới tả bố cục, nền, góc máy, ánh sáng theo yêu cầu người dùng.`
    : refs.length
      ? `- Mở đầu bằng: ảnh mẫu được đính kèm để tham khảo phong cách, không phải để chép y.
- Tả cụ thể phong cách lấy từ ảnh mẫu: bố cục, góc máy, ánh sáng, tông màu, chất liệu, không khí.
- Chủ thể và nội dung theo yêu cầu người dùng; không chép người, sản phẩm, chữ hay logo có trong ảnh mẫu.`
      : "- Tả chủ thể, bố cục, góc máy, ánh sáng, chất liệu, nền, màu.";
  const prompt = `${look}Bạn viết prompt tạo ảnh cho Google Gemini (công cụ vẽ ảnh). Người dùng làm ảnh bán hàng cho shop online.

${
  b.auto
    ? `Người dùng nhờ bạn tự nghĩ ý tưởng${b.request.trim() ? ` (gợi ý thêm của họ: "${b.request.trim()}")` : ""}: ${refs.length ? "xem ảnh, đoán sản phẩm là gì, bán cho ai, điểm hay nhất là gì" : "dựa vào gợi ý và màu thương hiệu"}, rồi chọn một cảnh chụp quảng cáo hấp dẫn nhất cho ảnh bán hàng trên sàn thương mại điện tử (bối cảnh, đạo cụ, góc máy, ánh sáng, cảm xúc). Nói ngắn ý tưởng đó bằng tiếng Anh ngay trong prompt.`
    : `Yêu cầu của người dùng: "${b.request.trim()}"`
}
Khung ảnh: ${b.width}×${b.height} px, tỉ lệ ${ratio(b.width, b.height)}.
${colours}
Chữ của thiết kế sẽ được đặt sau trong app, ${b.textArea ?? "ở phần trên"}.

Viết một prompt chi tiết bằng tiếng Anh:
${product ? `- Đặt nguyên văn đoạn này lên đầu prompt: "${PRODUCT_FIDELITY}" Không được đổi bất kỳ chi tiết nào của sản phẩm: sai sản phẩm thì khách kiện.\n` : ""}${steps}
- Ghi rõ tỉ lệ khung, không thêm chữ, logo, giá hay hình mờ mới, chừa khoảng trống cho chữ ở chỗ đã nói. Không bịa thương hiệu thật. Không thấy rõ mặt trẻ em.
${product ? `- ${LEAVE_OUT_RULE}\n` : ""}Chỉ trả về prompt, không giải thích.`;
  if (!refs.length) return (await askClaude(prompt)).trim();
  const { invoke } = await import("@tauri-apps/api/core");
  const images = await Promise.all(refs.map(photoForClaude));
  const written = (await invoke<string>("claude_ask_images", { prompt, images, model: "sonnet" })).trim();
  // Real product photos: the product rule opens the prompt, whatever Claude wrote.
  return product ? withFidelity(written) : written;
}

/** A picture as JPEG in base64, at most `max` px on its long side, on white (for see-through PNGs). */
async function jpegBase64(f: Blob, max: number): Promise<{ data: string; width: number; height: number }> {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d")!;
  g.fillStyle = "#FFFFFF";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.9).split(",")[1], width: bmp.width, height: bmp.height };
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** What one paid Gemini call cost, as gemini-draw or the app worked it out. */
export type GeminiCost = { usd?: number | null; vnd?: number | null; left?: number | null };

/** "≈ 1.000 đ (0,039 USD), còn 17 lượt hôm nay" for a notice. */
export function costText(c: GeminiCost): string {
  const parts: string[] = [];
  if (c.vnd != null) parts.push(`khoảng ${Math.round(c.vnd).toLocaleString("vi-VN")} đ`);
  if (c.usd != null) parts.push(`${c.usd.toFixed(3)} USD`);
  const cost = parts.length ? parts.join(", ") : "chưa đọc được giá";
  return c.left != null ? `${cost}, còn ${c.left} lượt vẽ hôm nay` : cost;
}

/**
 * Draws one picture with Gemini through the user's gemini-draw (desktop app only): the prompt,
 * the frame's size (for its shape) and up to four reference photos. Paid: call it once per
 * press, never again by itself. The picture is also kept in the library's Ảnh folder.
 */
export async function geminiDraw(opts: { prompt: string; width: number; height: number; refs?: Blob[]; size?: "1K" | "2K" }): Promise<{ file: File } & GeminiCost> {
  if (!isDesktop()) throw new Error("Vẽ bằng Gemini chỉ có trong app SGM Studio trên máy tính");
  const { invoke } = await import("@tauri-apps/api/core");
  const inputs = await Promise.all((opts.refs ?? []).slice(0, 4).map(async (f) => (await jpegBase64(f, 2048)).data));
  const r = await invoke<{ image: string; mime: string; saved?: string | null; usd?: number | null; vnd?: number | null; images_left_today?: number | null }>("gemini_draw", {
    prompt: opts.prompt,
    width: opts.width,
    height: opts.height,
    size: opts.size ?? "1K",
    inputs,
  });
  const ext = r.mime === "image/png" ? "png" : r.mime === "image/webp" ? "webp" : "jpg";
  const name = r.saved?.split(/[\\/]/).pop() ?? `gemini-${Date.now()}.${ext}`;
  return { file: new File([fromBase64(r.image)], name, { type: r.mime }), usd: r.usd, vnd: r.vnd, left: r.images_left_today };
}

/**
 * Brings one picture to life as a short vertical clip with Gemini Omni (desktop app only). Paid,
 * about US$0.36 for 5 seconds at 720p in the owner's try. The clip is kept in the library's
 * Video folder.
 */
export async function geminiVideo(opts: { prompt: string; image: Blob; seconds?: number }): Promise<{ file: File } & GeminiCost> {
  if (!isDesktop()) throw new Error("Cảnh động bằng Gemini chỉ có trong app SGM Studio trên máy tính");
  const { invoke } = await import("@tauri-apps/api/core");
  const image = (await jpegBase64(opts.image, 1920)).data;
  const r = await invoke<{ video: string; saved?: string | null; usd?: number | null; vnd?: number | null }>("gemini_video", {
    prompt: opts.prompt,
    image,
    seconds: opts.seconds ?? 5,
    vertical: true,
  });
  const name = r.saved?.split(/[\\/]/).pop() ?? `gemini-${Date.now()}.mp4`;
  return { file: new File([fromBase64(r.video)], name, { type: "video/mp4" }), usd: r.usd, vnd: r.vnd };
}

/**
 * Claude looks at one product photo and writes the prompts to bring it to life, by the rules in
 * geminiPrompts.ts: a 9:16 redraw first when the photo is not vertical, then the clip.
 */
export async function motionPrompts(photo: Blob, info: { name: string; points: string[]; wish?: string }, seconds = 5): Promise<{ frame?: string; motion: string }> {
  if (!isDesktop()) throw new Error("Chỉ có trong app SGM Studio trên máy tính");
  const shot = await jpegBase64(photo, 1024);
  const needsFrame = !isVertical(shot.width, shot.height);
  const prompt = motionPromptRequest({ product: info.name, points: info.points, seconds, needsFrame, wish: info.wish });
  const { invoke } = await import("@tauri-apps/api/core");
  const reply = await invoke<string>("claude_ask_images", { prompt, images: [shot.data], model: "sonnet" });
  const a = reply.indexOf("{");
  const b = reply.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("Claude Code trả lời không đúng dạng, thử lại nhé");
  const j = JSON.parse(reply.slice(a, b + 1)) as { frame?: unknown; motion?: unknown };
  const motion = typeof j.motion === "string" ? j.motion.trim() : "";
  const frame = typeof j.frame === "string" && j.frame.trim() ? j.frame.trim() : undefined;
  if (!motion || (needsFrame && !frame)) throw new Error("Claude Code viết thiếu prompt, thử lại nhé");
  // The product rule opens both prompts, whatever Claude wrote.
  return { frame: frame && withFidelity(frame), motion: withFidelity(motion) };
}
