// The "photos to sales video" dialog: product photos, a few facts, the script to read, and the
// voice. The parent turns it into a project (see productVideo.ts).
import { useEffect, useMemo, useState } from "react";
import { ImagePlus, Mic, Play, RotateCcw, Sparkles, X } from "lucide-react";
import {
  DEFAULT_CTA,
  PRODUCT_STYLES,
  ROLE_LABEL,
  type ProductInfo,
  type ScriptLine,
  writeScript,
} from "./productVideo";
import { helpersAvailable, writeScriptWithClaude } from "./helpers";
import {
  EL_MODELS,
  FPT_VOICES,
  GOOGLE_VOICES,
  elevenVoices,
  loadVoiceSettings,
  saveVoiceSettings,
  speak,
  voiceReady,
  type VoiceSettings,
} from "./voice";

export type ProductVideoRequest = {
  info: ProductInfo;
  lines: ScriptLine[];
  photos: File[];
  cutout: boolean;
  voice: VoiceSettings | null;
};

const EMPTY: ProductInfo = { name: "", price: "", oldPrice: "", points: ["", "", ""], offer: "", cta: DEFAULT_CTA, style: "nang-dong" };

/** What the dialog holds, kept by the app between openings so a video can be made again. */
export type ProductDraft = {
  photos: File[];
  info: ProductInfo;
  lines: ScriptLine[];
  edited: boolean;
  cutout: boolean;
  useVoice: boolean;
};

export const emptyDraft = (): ProductDraft => ({
  photos: [],
  info: EMPTY,
  lines: writeScript(EMPTY),
  edited: false,
  cutout: true,
  useVoice: voiceReady(loadVoiceSettings()),
});

export function ProductVideoDialog(props: {
  draft: ProductDraft;
  onDraft: (d: ProductDraft) => void;
  onClose: () => void;
  onMake: (r: ProductVideoRequest) => void;
  pickFiles: () => Promise<File[]>;
  busy: string | null;
}) {
  const [photos, setPhotos] = useState<File[]>(props.draft.photos);
  const [info, setInfo] = useState<ProductInfo>(props.draft.info);
  const [lines, setLines] = useState<ScriptLine[]>(props.draft.lines);
  const [edited, setEdited] = useState(props.draft.edited);
  const [cutout, setCutout] = useState(props.draft.cutout);
  const [voice, setVoice] = useState<VoiceSettings>(loadVoiceSettings);
  const [useVoice, setUseVoice] = useState(props.draft.useVoice);
  // Everything typed stays with the app, so closing and opening again picks up where it was.
  const { onDraft } = props;
  useEffect(() => onDraft({ photos, info, lines, edited, cutout, useVoice }), [onDraft, photos, info, lines, edited, cutout, useVoice]);
  const startOver = () => {
    const d = emptyDraft();
    setPhotos(d.photos);
    setInfo(d.info);
    setLines(d.lines);
    setEdited(false);
    setCutout(true);
  };
  const [voices, setVoices] = useState<{ id: string; name: string; note: string }[]>([]);
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const [claudeMsg, setClaudeMsg] = useState<string | null>(null);

  const claudeWrite = async () => {
    setClaudeBusy(true);
    setClaudeMsg(null);
    try {
      setLines(await writeScriptWithClaude(info));
      setEdited(true);
    } catch (e) {
      setClaudeMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setClaudeBusy(false);
    }
  };

  // The script follows the facts until the user edits a line by hand.
  useEffect(() => {
    if (!edited) setLines(writeScript(info));
  }, [info, edited]);
  useEffect(() => saveVoiceSettings(voice), [voice]);
  const urls = useMemo(() => photos.map((f) => URL.createObjectURL(f)), [photos]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const set = (patch: Partial<ProductInfo>) => setInfo((i) => ({ ...i, ...patch }));
  const setVoiceField = (patch: Partial<VoiceSettings>) => setVoice((v) => ({ ...v, ...patch }));
  const ready = photos.length > 0 && info.name.trim().length > 0;
  const voiceOk = voiceReady(voice);

  const loadVoices = async () => {
    setVoiceMsg("Đang lấy danh sách giọng…");
    try {
      const list = await elevenVoices(voice.elKey);
      setVoices(list);
      if (list.length && !list.some((v) => v.id === voice.elVoice)) setVoiceField({ elVoice: list[0].id, elVoiceName: list[0].name });
      setVoiceMsg(list.length ? `Có ${list.length} giọng trong tài khoản.` : "Tài khoản chưa có giọng nào.");
    } catch (e) {
      setVoiceMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const tryVoice = async () => {
    setTrying(true);
    setVoiceMsg(null);
    try {
      const blob = await speak(lines.find((l) => l.role === "name")?.text ?? lines[0]?.text ?? "Xin chào", voice);
      const a = new Audio(URL.createObjectURL(blob));
      await a.play();
    } catch (e) {
      setVoiceMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTrying(false);
    }
  };

  return (
    <div className="pv-overlay" onMouseDown={(e) => e.target === e.currentTarget && !props.busy && props.onClose()}>
      <div className="pv-dialog" role="dialog" aria-label="Video bán hàng từ ảnh sản phẩm">
        <header>
          <h3>
            <Sparkles size={18} /> Video bán hàng từ ảnh sản phẩm
          </h3>
          <button className="icon" title="Đóng" onClick={props.onClose} disabled={!!props.busy}>
            <X size={16} />
          </button>
        </header>
        <div className="pv-body">
          <section>
            <h4>1. Ảnh sản phẩm</h4>
            <div className="pv-photos">
              {urls.map((u, i) => (
                <div key={u} className="pv-photo">
                  <img src={u} alt="" />
                  <button className="icon" title="Bỏ ảnh này" onClick={() => setPhotos((p) => p.filter((_, k) => k !== i))}>
                    <X size={12} />
                  </button>
                </div>
              ))}
              {photos.length < 8 && (
                <button
                  className="pv-add"
                  onClick={async () => {
                    const files = await props.pickFiles();
                    setPhotos((p) => [...p, ...files].slice(0, 8));
                  }}
                >
                  <ImagePlus size={22} />
                  <span>{photos.length ? "Thêm ảnh" : "Chọn 1 đến 8 ảnh"}</span>
                </button>
              )}
            </div>
            <label className="check">
              <input type="checkbox" checked={cutout} onChange={(e) => setCutout(e.target.checked)} />
              Tách nền, cho sản phẩm nổi trên nền màu (chạy trên máy, vài giây mỗi ảnh)
            </label>

            <h4>2. Thông tin</h4>
            <div className="pv-form">
              <label className="wide">
                Tên sản phẩm
                <input value={info.name} placeholder="Xe điều khiển địa hình" onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label>
                Giá bán
                <input value={info.price} placeholder="199k" onChange={(e) => set({ price: e.target.value })} />
              </label>
              <label>
                Giá gốc (nếu giảm)
                <input value={info.oldPrice} placeholder="299k" onChange={(e) => set({ oldPrice: e.target.value })} />
              </label>
              {info.points.map((p, i) => (
                <label key={i} className="wide">
                  Điểm nổi bật {i + 1}
                  <input
                    value={p}
                    placeholder={["Chạy pin sạc, chơi 40 phút", "Chống va đập, an toàn cho bé", "Leo dốc, chạy được trên cỏ"][i]}
                    onChange={(e) => set({ points: info.points.map((x, k) => (k === i ? e.target.value : x)) })}
                  />
                </label>
              ))}
              <label className="wide">
                Ưu đãi
                <input value={info.offer} placeholder="Freeship toàn quốc" onChange={(e) => set({ offer: e.target.value })} />
              </label>
              <label className="wide">
                Câu kêu gọi
                <input value={info.cta} onChange={(e) => set({ cta: e.target.value })} />
              </label>
            </div>

            <h4>3. Phong cách</h4>
            <div className="pv-styles">
              {PRODUCT_STYLES.map((s) => (
                <button key={s.id} className={info.style === s.id ? "active" : ""} onClick={() => set({ style: s.id })}>
                  <span className="pv-swatch" style={{ background: `linear-gradient(160deg, ${s.bg[0]}, ${s.bg[1]})` }}>
                    <i style={{ background: s.accent }} />
                  </span>
                  <b>{s.name}</b>
                  <small>{s.note}</small>
                </button>
              ))}
            </div>
          </section>

          <section>
            <h4>
              4. Lời đọc
              {edited && (
                <button className="ghost small" onClick={() => setEdited(false)} title="Viết lại lời từ thông tin bên trái">
                  <RotateCcw size={13} /> Viết lại từ thông tin
                </button>
              )}
            </h4>
            <button
              className="wide pv-claude"
              onClick={claudeWrite}
              disabled={claudeBusy || !info.name.trim() || !helpersAvailable()}
              title={helpersAvailable() ? "Claude Code trên máy anh viết lời từ thông tin bên trái" : "Chỉ có trong app SGM Studio trên máy tính"}
            >
              <Sparkles size={14} /> {claudeBusy ? "Claude đang viết…" : "Viết lời bằng Claude"}
            </button>
            {claudeMsg && <p className="hint pv-error">{claudeMsg}</p>}
            <p className="hint">Mỗi dòng là một câu, hiện thành phụ đề và chữ trên video. Sửa thoải mái.</p>
            <div className="pv-lines">
              {lines.map((l, i) => (
                <label key={i}>
                  <small>{ROLE_LABEL[l.role]}</small>
                  <input
                    value={l.text}
                    onChange={(e) => {
                      setEdited(true);
                      setLines((ls) => ls.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)));
                    }}
                  />
                </label>
              ))}
            </div>

            <h4>5. Giọng đọc</h4>
            <label className="check">
              <input type="checkbox" checked={useVoice} onChange={(e) => setUseVoice(e.target.checked)} />
              Có giọng đọc
            </label>
            {useVoice && (
              <div className="pv-voice">
                <div className="row">
                  {(
                    [
                      ["elevenlabs", "ElevenLabs"],
                      ["fpt", "FPT.AI"],
                      ["google", "Google"],
                    ] as const
                  ).map(([id, name]) => (
                    <button key={id} className={voice.service === id ? "active" : ""} onClick={() => setVoiceField({ service: id })}>
                      {name}
                    </button>
                  ))}
                </div>
                {voice.service === "elevenlabs" && (
                  <>
                    <label>
                      Khóa API ElevenLabs
                      <input type="password" autoComplete="off" value={voice.elKey} placeholder="Dán khóa ở trang API keys của ElevenLabs" onChange={(e) => setVoiceField({ elKey: e.target.value })} />
                    </label>
                    <div className="row">
                      <button onClick={loadVoices} disabled={!voice.elKey.trim()}>
                        Lấy danh sách giọng
                      </button>
                      <select value={voice.elModel} onChange={(e) => setVoiceField({ elModel: e.target.value })}>
                        {EL_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {(voices.length > 0 || voice.elVoice) && (
                      <select
                        value={voice.elVoice}
                        onChange={(e) => setVoiceField({ elVoice: e.target.value, elVoiceName: voices.find((v) => v.id === e.target.value)?.name ?? "" })}
                      >
                        {!voices.some((v) => v.id === voice.elVoice) && voice.elVoice && <option value={voice.elVoice}>{voice.elVoiceName || voice.elVoice}</option>}
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} {v.note ? `(${v.note})` : ""}
                          </option>
                        ))}
                      </select>
                    )}
                    <label className="field">
                      Tốc độ <b>{voice.elSpeed.toFixed(2)}×</b>
                      <input type="range" min={0.7} max={1.2} step={0.05} value={voice.elSpeed} onChange={(e) => setVoiceField({ elSpeed: +e.target.value })} />
                    </label>
                  </>
                )}
                {voice.service === "fpt" && (
                  <>
                    <label>
                      Khóa API FPT.AI
                      <input type="password" autoComplete="off" value={voice.fptKey} onChange={(e) => setVoiceField({ fptKey: e.target.value })} />
                    </label>
                    <select value={voice.fptVoice} onChange={(e) => setVoiceField({ fptVoice: e.target.value })}>
                      {FPT_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {voice.service === "google" && (
                  <>
                    <label>
                      Khóa API Google Cloud
                      <input type="password" autoComplete="off" value={voice.googleKey} onChange={(e) => setVoiceField({ googleKey: e.target.value })} />
                    </label>
                    <select value={voice.googleVoice} onChange={(e) => setVoiceField({ googleVoice: e.target.value })}>
                      {GOOGLE_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button onClick={tryVoice} disabled={!voiceOk || trying}>
                  <Play size={14} /> {trying ? "Đang tạo…" : "Nghe thử"}
                </button>
                {voiceMsg && <p className="hint">{voiceMsg}</p>}
                <p className="hint">
                  Khóa chỉ lưu trên máy này và chỉ gửi tới dịch vụ đó. Dùng giọng cho video bán hàng cần gói trả phí của dịch vụ.
                </p>
              </div>
            )}
            {!useVoice && (
              <p className="hint">
                <Mic size={13} /> Không có giọng đọc thì video vẫn có chữ và phụ đề; anh thu giọng mình sau bằng nút Thu giọng đọc ở mục Nhạc.
              </p>
            )}
          </section>
        </div>
        <footer>
          <button className="ghost" onClick={startOver} disabled={!!props.busy} title="Xóa ảnh, thông tin và lời đọc để làm sản phẩm khác">
            <RotateCcw size={14} /> Làm sản phẩm mới
          </button>
          <span className="hint pv-status">{props.busy ?? (ready ? "Video dọc 9:16, thay video đang làm (Ctrl+Z để lấy lại)." : "Cần ít nhất 1 ảnh và tên sản phẩm.")}</span>
          <button
            className="primary"
            disabled={!ready || !!props.busy || (useVoice && !voiceOk)}
            onClick={() => props.onMake({ info, lines: lines.filter((l) => l.text.trim()), photos, cutout, voice: useVoice ? voice : null })}
          >
            <Sparkles size={16} /> Tạo video
          </button>
        </footer>
      </div>
    </div>
  );
}
