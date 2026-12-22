// "Picture from ChatGPT": the user says in a few words what they want and adds pictures, from
// the computer, the library or the design. With "Ảnh sản phẩm" on, the pictures are the real
// product and the prompt tells ChatGPT to keep it exactly as it is; off, they are examples whose
// look the prompt carries over. Claude Code (or a plain template without it) writes the prompt.
// The user pastes the prompt and the pictures into ChatGPT themselves, and the pictures they
// download there come straight into the design.
import { useEffect, useMemo, useState } from "react";
import { Clipboard, Copy, ExternalLink, FolderOpen, ImagePlus, MousePointer2, Sparkles, X } from "lucide-react";
import { basicImagePrompt, copyImage, helpersAvailable, imagePromptWithClaude, openChatGPT, type ImageBrief } from "./helpers";
import { pickFiles } from "./files";
import { libraryState, listLibrary, readLibrary, type LibEntry } from "./library";

const PRODUCT_KEY = "sgm-gpt-product";
const AUTO_KEY = "sgm-gpt-auto";

export function ChatGPTImagePanel(props: {
  width: number;
  height: number;
  colors: string[];
  /** The picture selected in the design, if one is. */
  selectedImage?: () => Promise<File | null>;
  onNotice: (s: string) => void;
  onError: (s: string) => void;
}) {
  const [request, setRequest] = useState("");
  const [prompt, setPrompt] = useState("");
  const [writing, setWriting] = useState(false);
  const [room, setRoom] = useState("ở phần trên");
  const [refs, setRefs] = useState<File[]>([]);
  const [product, setProduct] = useState(() => localStorage.getItem(PRODUCT_KEY) !== "0");
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO_KEY) === "1");
  const [lib, setLib] = useState<{ entry: LibEntry; url: string }[] | null>(null);
  useEffect(() => () => lib?.forEach((l) => URL.revokeObjectURL(l.url)), [lib]);
  const desktop = helpersAvailable();
  const urls = useMemo(() => refs.map((f) => URL.createObjectURL(f)), [refs]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const brief = (): ImageBrief => ({ request, width: props.width, height: props.height, colors: props.colors, textArea: room, refs, product, auto });

  const canWrite = !!request.trim() || (auto && refs.length > 0);
  const write = async () => {
    if (!canWrite) return;
    if (!desktop) {
      setPrompt(basicImagePrompt(brief()));
      return;
    }
    setWriting(true);
    try {
      setPrompt(await imagePromptWithClaude(brief()));
    } catch (e) {
      // Without Claude Code the plain prompt still works.
      setPrompt(basicImagePrompt(brief()));
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setWriting(false);
    }
  };

  const copyAndOpen = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      props.onError("Máy chưa cho chép vào bộ nhớ tạm; anh chọn chữ trong ô rồi chép tay nhé");
    }
    await openChatGPT();
    props.onNotice(
      refs.length
        ? product
          ? "Đã chép prompt. Dán vào ChatGPT, rồi bấm Chép ảnh gốc và dán tiếp ảnh vào cùng tin nhắn để ra đúng sản phẩm."
          : "Đã chép prompt. Dán vào ChatGPT, rồi bấm Chép ảnh mẫu và dán tiếp ảnh vào cùng tin nhắn."
        : desktop
          ? "Đã chép prompt. Dán vào ChatGPT (Ctrl+V hoặc ⌘V), bấm gửi; tải ảnh về là ảnh tự vào thiết kế."
          : "Đã chép prompt và mở ChatGPT ở tab mới. Tải ảnh về rồi kéo vào đây hoặc bấm Tải ảnh lên.",
    );
  };

  const copyRef = async (f: File) => {
    try {
      await copyImage(f);
      props.onNotice(`Đã chép ${what}. Dán vào ChatGPT cùng với prompt.`);
    } catch {
      props.onError(`Máy chưa cho chép ảnh; anh kéo ${what} vào ChatGPT bằng tay nhé`);
    }
  };

  const what = product ? "ảnh gốc" : "ảnh mẫu";
  const add = (files: File[]) => setRefs((r) => [...r, ...files].slice(0, 4));

  const openLibrary = async () => {
    if (lib) return setLib(null);
    const state = await libraryState().catch(() => null);
    if (!state?.ready) return props.onNotice("Chưa mở thư viện. Anh chọn thư mục ở mục Thư viện trước nhé");
    const images = (await listLibrary()).filter((e) => e.kind === "image").slice(0, 12);
    if (!images.length) return props.onNotice("Thư viện chưa có ảnh nào");
    setLib(await Promise.all(images.map(async (entry) => ({ entry, url: URL.createObjectURL(await readLibrary(entry)) }))));
  };

  const useSelected = async () => {
    const f = await props.selectedImage?.();
    if (f) add([f]);
    else props.onNotice("Chọn một ảnh trên khung trước đã");
  };

  return (
    <div className="gpt-panel">
      <h4 className="subhead">
        <Sparkles size={14} /> Tạo ảnh bằng ChatGPT
      </h4>
      <label className="gpt-switch">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => {
            setAuto(e.target.checked);
            localStorage.setItem(AUTO_KEY, e.target.checked ? "1" : "0");
          }}
        />
        <span>
          <b>Claude tự nghĩ ý tưởng</b>
          {auto ? "Chỉ cần thêm ảnh, Claude tự nghĩ cảnh và viết prompt đầy đủ" : "Anh gõ ý muốn, Claude viết thành prompt chi tiết"}
        </span>
      </label>
      <textarea
        rows={2}
        value={request}
        placeholder={
          auto ? "Gợi ý thêm nếu muốn, không bắt buộc (ví dụ: không khí Tết)" : "Ví dụ: xe đẩy búp bê đặt trên thảm cỏ, nắng sớm, nhiều góc chụp"
        }
        onChange={(e) => setRequest(e.target.value)}
      />
      <label className="gpt-switch">
        <input
          type="checkbox"
          checked={product}
          onChange={(e) => {
            setProduct(e.target.checked);
            localStorage.setItem(PRODUCT_KEY, e.target.checked ? "1" : "0");
          }}
        />
        <span>
          <b>Ảnh sản phẩm</b>
          {product ? "Giữ nguyên sản phẩm y như ảnh, chỉ đổi nền và cách chụp" : "Ảnh chỉ là mẫu tham khảo phong cách"}
        </span>
      </label>
      <div className="gpt-refs">
        <span>{product ? "Ảnh sản phẩm gốc" : "Ảnh mẫu (tuỳ chọn)"}</span>
        <div className="gpt-ref-row">
          {urls.map((u, i) => (
            <div key={u} className="gpt-ref">
              <img src={u} alt="" />
              <button className="icon" title="Bỏ ảnh này" onClick={() => setRefs((r) => r.filter((_, k) => k !== i))}>
                <X size={11} />
              </button>
            </div>
          ))}
          {refs.length < 4 && (
            <>
              <button className="gpt-ref-add" title="Chọn ảnh trên máy" onClick={async () => add(await pickFiles("image/*", true))}>
                <ImagePlus size={16} />
              </button>
              <button className={`gpt-ref-add${lib ? " on" : ""}`} title="Lấy ảnh từ thư viện" onClick={() => void openLibrary()}>
                <FolderOpen size={16} />
              </button>
              {props.selectedImage && (
                <button className="gpt-ref-add" title="Dùng ảnh đang chọn trên khung" onClick={useSelected}>
                  <MousePointer2 size={16} />
                </button>
              )}
            </>
          )}
        </div>
        {lib && (
          <div className="gpt-lib">
            {lib.map((l) => (
              <button
                key={l.entry.path}
                title={l.entry.name}
                onClick={async () => {
                  add([await readLibrary(l.entry)]);
                  setLib(null);
                }}
              >
                <img src={l.url} alt={l.entry.name} />
              </button>
            ))}
          </div>
        )}
      </div>
      <label className="gpt-room">
        Chừa chỗ cho chữ
        <select value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="ở phần trên">Phía trên</option>
          <option value="ở phần dưới">Phía dưới</option>
          <option value="ở bên trái">Bên trái</option>
          <option value="ở bên phải">Bên phải</option>
          <option value="không cần chừa">Không cần</option>
        </select>
      </label>
      <button className="wide" onClick={write} disabled={!canWrite || writing} title={canWrite ? undefined : auto ? "Thêm ít nhất một ảnh trước" : "Gõ ý muốn trước"}>
        <Sparkles size={14} />{" "}
        {writing ? (refs.length ? "Claude đang xem ảnh và viết…" : "Claude đang viết prompt…") : desktop ? "Viết prompt bằng Claude" : "Viết prompt"}
      </button>
      {prompt && (
        <>
          <textarea rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="row">
            <button className="primary" onClick={copyAndOpen}>
              <ExternalLink size={14} /> Chép và mở ChatGPT
            </button>
            <button
              className="icon"
              title="Chỉ chép prompt"
              onClick={() => void navigator.clipboard.writeText(prompt).then(() => props.onNotice("Đã chép prompt"))}
            >
              <Copy size={14} />
            </button>
          </div>
          {refs.map((f, i) => (
            <button key={i} className="wide" onClick={() => void copyRef(f)}>
              <Clipboard size={14} /> Chép {what} {refs.length > 1 ? i + 1 : ""}
            </button>
          ))}
        </>
      )}
      <p className="hint">
        Anh tự đăng nhập, dán prompt{refs.length ? ` và ${what}` : ""}, bấm gửi trong ChatGPT; app không tự gõ hay tự lấy ảnh vì OpenAI không
        cho phép.{desktop ? " Ảnh anh tải về trong cửa sổ ChatGPT tự vào thiết kế và thư viện." : ""}
      </p>
    </div>
  );
}
