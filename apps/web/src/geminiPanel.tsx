// "Picture from Gemini": the user says in a few words what they want and adds pictures, from
// the computer, the library or the design. With "Ảnh sản phẩm" on, the pictures are the real
// product and the prompt tells Gemini to keep it exactly as it is; off, they are examples whose
// look the prompt carries over. Claude Code writes the prompt, Gemini draws through the user's
// gemini-draw command, and the picture shows right here with what it cost, to add to the design
// or draw again. Each picture is paid, so nothing is drawn without a press.
import { useEffect, useMemo, useState } from "react";
import { Copy, Crop, FolderOpen, ImagePlus, MousePointer2, Plus, RefreshCw, Sparkles, Undo2, X } from "lucide-react";
import { CropDialog } from "./cropDialog";
import { joinLeaveOut, splitLeaveOut } from "./geminiPrompts";
import { LeaveOutCheck } from "./leaveOut";
import { basicImagePrompt, costText, geminiDraw, helpersAvailable, imagePromptWithClaude, type GeminiCost, type ImageBrief } from "./helpers";
import { pickFiles } from "./files";
import { libraryState, listLibrary, readLibrary, type LibEntry } from "./library";

const PRODUCT_KEY = "sgm-gpt-product";
const AUTO_KEY = "sgm-gpt-auto";

type Drawn = { file: File; url: string; cost: GeminiCost };

export function GeminiImagePanel(props: {
  width: number;
  height: number;
  colors: string[];
  /** The picture selected in the design, if one is. */
  selectedImage?: () => Promise<File | null>;
  /** Puts a drawn picture into the design. */
  onAdd: (f: File) => Promise<void> | void;
  onNotice: (s: string) => void;
  onError: (s: string) => void;
}) {
  const [request, setRequest] = useState("");
  const [prompt, setPrompt] = useState("");
  /** What the prompt was written from, to write it again when that changes. */
  const [promptFrom, setPromptFrom] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [room, setRoom] = useState("ở phần trên");
  const [size, setSize] = useState<"1K" | "2K">("1K");
  const [refs, setRefs] = useState<File[]>([]);
  const [product, setProduct] = useState(() => localStorage.getItem(PRODUCT_KEY) !== "0");
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO_KEY) === "1");
  const [lib, setLib] = useState<{ entry: LibEntry; url: string }[] | null>(null);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  /** The photo being cropped, and each cropped photo's original, to undo the crop. */
  const [cropping, setCropping] = useState<number | null>(null);
  const [originals, setOriginals] = useState<Map<File, File>>(() => new Map());
  /** What Claude says is not the product, waiting for the owner's check before drawing. */
  const [check, setCheck] = useState<{ body: string; leaveOut: string[] } | null>(null);
  /** The prompt whose list the owner checked, so "Vẽ lại" doesn't ask again. */
  const [checked, setChecked] = useState("");
  useEffect(() => () => lib?.forEach((l) => URL.revokeObjectURL(l.url)), [lib]);
  useEffect(() => () => drawn.forEach((d) => URL.revokeObjectURL(d.url)), [drawn]);
  const desktop = helpersAvailable();
  const urls = useMemo(() => refs.map((f) => URL.createObjectURL(f)), [refs]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const brief = (): ImageBrief => ({ request, width: props.width, height: props.height, colors: props.colors, textArea: room, refs, product, auto });
  const briefKey = JSON.stringify([request, props.width, props.height, props.colors, room, refs.map((f) => `${f.name}|${f.size}`), product, auto]);

  const canWrite = !!request.trim() || (auto && refs.length > 0);

  /** Claude writes the prompt (or the plain template without Claude Code). */
  const writePrompt = async (): Promise<string> => {
    if (!desktop) return basicImagePrompt(brief());
    try {
      return await imagePromptWithClaude(brief());
    } catch (e) {
      // Without Claude Code the plain prompt still works.
      props.onError(e instanceof Error ? e.message : String(e));
      return basicImagePrompt(brief());
    }
  };

  /**
   * Writes the prompt if the request changed since, then has Gemini draw it. One paid picture.
   * With real product photos, what Claude says is not the product is shown for a check first.
   */
  const draw = async (again = false) => {
    if (!canWrite || busy) return;
    try {
      let p = prompt;
      if (!p.trim() || (!again && promptFrom !== briefKey)) {
        setBusy(refs.length ? "Claude đang xem ảnh và viết prompt…" : "Claude đang viết prompt…");
        p = await writePrompt();
        setPrompt(p);
        setPromptFrom(briefKey);
      }
      if (!desktop) return;
      if (product && refs.length && p !== checked) {
        const split = splitLeaveOut(p);
        if (split.leaveOut.length) {
          setCheck(split);
          return;
        }
      }
      await paint(p);
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** The owner checked the list: it goes back into the prompt, and Gemini draws. */
  const confirm = async () => {
    if (!check || busy) return;
    const p = joinLeaveOut(check.body, check.leaveOut);
    setPrompt(p);
    setChecked(p);
    setCheck(null);
    try {
      await paint(p);
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** One paid picture from the prompt as it stands. */
  const paint = async (p: string) => {
    setBusy("Gemini đang vẽ, thường mất nửa phút…");
    const r = await geminiDraw({ prompt: p, width: props.width, height: props.height, refs, size });
    setDrawn((d) => [{ file: r.file, url: URL.createObjectURL(r.file), cost: r }, ...d].slice(0, 6));
    props.onNotice(`Gemini đã vẽ xong: ${costText(r)}.`);
  };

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
        <Sparkles size={14} /> Vẽ ảnh bằng Gemini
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
        <span>{product ? "Ảnh sản phẩm gốc (gửi kèm cho Gemini)" : "Ảnh mẫu (tuỳ chọn)"}</span>
        <div className="gpt-ref-row">
          {urls.map((u, i) => (
            <div key={u} className="gpt-ref">
              <img src={u} alt="" />
              <button className="icon" title="Bỏ ảnh này" onClick={() => setRefs((r) => r.filter((_, k) => k !== i))}>
                <X size={11} />
              </button>
              {originals.has(refs[i]) ? (
                <button
                  className="icon gpt-crop"
                  title="Bỏ cắt, dùng lại ảnh gốc"
                  onClick={() => setRefs((r) => r.map((f, k) => (k === i ? originals.get(f)! : f)))}
                >
                  <Undo2 size={11} />
                </button>
              ) : (
                <button className="icon gpt-crop" title="Cắt bỏ tay, dây, hộp hay đồ xung quanh" onClick={() => setCropping(i)}>
                  <Crop size={11} />
                </button>
              )}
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
      <div className="gpt-opts">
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
        {desktop && (
          <label className="gpt-room">
            Cỡ ảnh
            <select value={size} onChange={(e) => setSize(e.target.value as "1K" | "2K")}>
              <option value="1K">1K (rẻ hơn)</option>
              <option value="2K">2K</option>
            </select>
          </label>
        )}
      </div>
      {cropping !== null && refs[cropping] && (
        <CropDialog
          file={refs[cropping]}
          onDone={(f) => {
            const old = refs[cropping];
            setCropping(null);
            if (!f) return;
            setOriginals((m) => new Map(m).set(f, originals.get(old) ?? old));
            setRefs((r) => r.map((x) => (x === old ? f : x)));
          }}
        />
      )}
      {check && (
        <LeaveOutCheck
          items={check.leaveOut}
          onChange={(leaveOut) => setCheck({ ...check, leaveOut })}
          go="Đúng rồi, vẽ"
          busy={!!busy}
          onGo={() => void confirm()}
          onCancel={() => setCheck(null)}
        />
      )}
      <button
        className="primary wide"
        onClick={() => void draw()}
        disabled={!canWrite || !!busy}
        title={canWrite ? (desktop ? "Mỗi lần vẽ là một ảnh có tính tiền" : undefined) : auto ? "Thêm ít nhất một ảnh trước" : "Gõ ý muốn trước"}
      >
        <Sparkles size={14} /> {busy ?? (desktop ? "Vẽ bằng Gemini" : "Viết prompt")}
      </button>
      {drawn.length > 0 && (
        <div className="gem-results">
          {drawn.map((d, i) => (
            <div key={d.url} className="gem-result">
              <img src={d.url} alt="" />
              <small>{costText(d.cost)}</small>
              <div className="row">
                <button
                  className="primary"
                  onClick={() =>
                    void Promise.resolve(props.onAdd(d.file)).then(() => props.onNotice("Đã thêm ảnh Gemini vào thiết kế."))
                  }
                >
                  <Plus size={13} /> Thêm vào thiết kế
                </button>
                {i === 0 && (
                  <button onClick={() => void draw(true)} disabled={!!busy} title="Vẽ lại với cùng prompt, tính thêm một ảnh">
                    <RefreshCw size={13} /> Vẽ lại
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {prompt && (
        <details className="gem-prompt">
          <summary>Prompt Claude viết (sửa được)</summary>
          <textarea rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="row">
            <button onClick={() => void navigator.clipboard.writeText(prompt).then(() => props.onNotice("Đã chép prompt"))}>
              <Copy size={13} /> Chép
            </button>
            <button
              disabled={!!busy || !canWrite}
              onClick={async () => {
                setBusy("Claude đang viết lại prompt…");
                const p = await writePrompt();
                setPrompt(p);
                setPromptFrom(briefKey);
                setBusy(null);
              }}
            >
              <Sparkles size={13} /> Viết lại
            </button>
          </div>
        </details>
      )}
      <p className="hint">
        {desktop
          ? "Gemini vẽ qua lệnh gemini-draw trên máy anh, mỗi ảnh có tính tiền và hiện ngay dưới. Ảnh cũng được lưu vào thư mục Ảnh của thư viện."
          : "Vẽ bằng Gemini chỉ có trong app máy tính. Ở đây app viết prompt để anh chép đi dùng."}
      </p>
    </div>
  );
}
