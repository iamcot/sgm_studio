// The voice service settings (ElevenLabs, FPT.AI, Google), shared by every place that reads aloud.
import { useState } from "react";
import { Play } from "lucide-react";
import {
  EL_MODELS,
  FPT_VOICES,
  GOOGLE_VOICES,
  elevenVoices,
  elevenVoicesViaClaude,
  loadVoiceSettings,
  saveVoiceSettings,
  speak,
  viaClaude,
  voiceReady,
  type VoiceSettings,
} from "./voice";
import { helpersAvailable } from "./helpers";

type VoiceItem = { id: string; name: string; note: string };

/**
 * The ElevenLabs voice list, kept on this computer so it shows at once every time; "Làm mới"
 * fetches it again. Only ids, names and notes are kept, never a key.
 */
const LIST_KEY = "sgm-voice-list";
function savedVoices(): { list: VoiceItem[]; at: number } {
  try {
    const v = JSON.parse(localStorage.getItem(LIST_KEY) ?? "null");
    if (v && Array.isArray(v.list)) return { list: v.list.filter((x: VoiceItem) => x && typeof x.id === "string"), at: Number(v.at) || 0 };
  } catch {
    /* a broken copy is fetched again */
  }
  return { list: [], at: 0 };
}

export function VoiceSettingsBox({
  voice,
  onChange,
  sample,
}: {
  voice: VoiceSettings;
  onChange: (v: VoiceSettings) => void;
  sample: string;
}) {
  const [voices, setVoices] = useState<VoiceItem[]>(() => savedVoices().list);
  const [listAt, setListAt] = useState(() => savedVoices().at);
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const setVoiceField = (patch: Partial<VoiceSettings>) =>
    onChange({ ...voice, ...patch });
  const voiceOk = voiceReady(voice);

  const loadVoices = async () => {
    setVoiceMsg(viaClaude(voice) ? "Claude Code đang hỏi ElevenLabs danh sách giọng, chừng nửa phút…" : "Đang lấy danh sách giọng…");
    try {
      const list = viaClaude(voice) ? await elevenVoicesViaClaude() : await elevenVoices(voice.elKey);
      setVoices(list);
      const at = Date.now();
      setListAt(at);
      localStorage.setItem(LIST_KEY, JSON.stringify({ list, at }));
      if (list.length && !list.some((v) => v.id === voice.elVoice))
        setVoiceField({ elVoice: list[0].id, elVoiceName: list[0].name });
      setVoiceMsg(
        list.length
          ? `Có ${list.length} giọng trong tài khoản.`
          : "Tài khoản chưa có giọng nào.",
      );
    } catch (e) {
      setVoiceMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const tryVoice = async () => {
    setTrying(true);
    setVoiceMsg(null);
    try {
      const blob = await speak(sample, voice);
      await new Audio(URL.createObjectURL(blob)).play();
    } catch (e) {
      setVoiceMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTrying(false);
    }
  };

  return (
    <div className="pv-voice">
      <div className="row">
        {(
          [
            ["elevenlabs", "ElevenLabs"],
            ["fpt", "FPT.AI"],
            ["google", "Google"],
          ] as const
        ).map(([id, name]) => (
          <button
            key={id}
            className={voice.service === id ? "active" : ""}
            onClick={() => setVoiceField({ service: id })}
          >
            {name}
          </button>
        ))}
      </div>
      {voice.service === "elevenlabs" && (
        <>
          {helpersAvailable() && (
            <label className="check">
              <input
                type="checkbox"
                checked={voice.elVia === "claude"}
                onChange={(e) => setVoiceField({ elVia: e.target.checked ? "claude" : "key" })}
              />
              Qua Claude Code (không cần khóa API)
            </label>
          )}
          {viaClaude(voice) ? (
            <p className="hint">
              Dùng ElevenLabs đã kết nối trong Claude Code trên máy, trừ credit như dùng trong ElevenLabs. Chưa kết nối thì mở Terminal chạy{" "}
              <code>claude mcp add --transport http elevenlabs https://api.elevenlabs.io/v1/mcp-creative</code> rồi gõ <code>/mcp</code> trong claude để
              đăng nhập. Mỗi lần tạo giọng mất chừng nửa phút đến vài phút.
            </p>
          ) : (
            <label>
              Khóa API ElevenLabs
              <input
                type="password"
                autoComplete="off"
                value={voice.elKey}
                placeholder="Dán khóa ở trang API keys của ElevenLabs"
                onChange={(e) => setVoiceField({ elKey: e.target.value })}
              />
            </label>
          )}
          <div className="row">
            <button onClick={loadVoices} disabled={!viaClaude(voice) && !voice.elKey.trim()}>
              {voices.length ? "Làm mới danh sách giọng" : "Lấy danh sách giọng"}
            </button>
            <select
              value={voice.elModel}
              onChange={(e) => setVoiceField({ elModel: e.target.value })}
            >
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
              onChange={(e) =>
                setVoiceField({
                  elVoice: e.target.value,
                  elVoiceName:
                    voices.find((v) => v.id === e.target.value)?.name ?? "",
                })
              }
            >
              {!voices.some((v) => v.id === voice.elVoice) && voice.elVoice && (
                <option value={voice.elVoice}>
                  {voice.elVoiceName || voice.elVoice}
                </option>
              )}
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} {v.note ? `(${v.note})` : ""}
                </option>
              ))}
            </select>
          )}
          {voices.length > 0 && listAt > 0 && !voiceMsg && (
            <small className="hint">
              {voices.length} giọng, lưu trên máy từ {new Date(listAt).toLocaleDateString("vi-VN")}. Thêm giọng mới trong ElevenLabs thì bấm Làm mới.
            </small>
          )}
          {!viaClaude(voice) && (
            <label className="field">
              Tốc độ <b>{voice.elSpeed.toFixed(2)}×</b>
              <input
                type="range"
                min={0.7}
                max={1.2}
                step={0.05}
                value={voice.elSpeed}
                onChange={(e) => setVoiceField({ elSpeed: +e.target.value })}
              />
            </label>
          )}
        </>
      )}
      {voice.service === "fpt" && (
        <>
          <label>
            Khóa API FPT.AI
            <input
              type="password"
              autoComplete="off"
              value={voice.fptKey}
              onChange={(e) => setVoiceField({ fptKey: e.target.value })}
            />
          </label>
          <select
            value={voice.fptVoice}
            onChange={(e) => setVoiceField({ fptVoice: e.target.value })}
          >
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
            <input
              type="password"
              autoComplete="off"
              value={voice.googleKey}
              onChange={(e) => setVoiceField({ googleKey: e.target.value })}
            />
          </label>
          <select
            value={voice.googleVoice}
            onChange={(e) => setVoiceField({ googleVoice: e.target.value })}
          >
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
        {viaClaude(voice) ? "" : "Khóa chỉ lưu trên máy này và chỉ gửi tới dịch vụ đó. "}Dùng giọng cho video bán hàng cần gói trả phí của
        dịch vụ.
      </p>
    </div>
  );
}

/** Reading any text aloud in the Music drawer: a line at the playhead, or every subtitle line. */
export function VoiceOverPanel(props: {
  busy: boolean;
  captions: number;
  onSpeak: (text: string, voice: VoiceSettings) => void;
  onReadCaptions: (voice: VoiceSettings) => void;
}) {
  const [voice, setVoice] = useState<VoiceSettings>(loadVoiceSettings);
  const [text, setText] = useState("");
  const change = (v: VoiceSettings) => {
    setVoice(v);
    saveVoiceSettings(v);
  };
  const ok = voiceReady(voice);
  return (
    <div className="vo-panel">
      <h4 className="subhead">Giọng đọc AI</h4>
      <textarea rows={3} value={text} placeholder="Gõ câu cần đọc, ví dụ: Hàng về rồi, đặt ngay kẻo hết nha!" onChange={(e) => setText(e.target.value)} />
      <button className="primary wide" disabled={!ok || !text.trim() || props.busy} onClick={() => props.onSpeak(text, voice)}>
        Tạo giọng và thêm ở vạch xem
      </button>
      {props.captions > 0 && (
        <button className="wide" disabled={!ok || props.busy} onClick={() => props.onReadCaptions(voice)}>
          Đọc {props.captions} dòng phụ đề thành giọng
        </button>
      )}
      {voice.service === "none" && <p className="hint">Chọn dịch vụ giọng đọc và dán khóa bên dưới (dùng chung với video sản phẩm).</p>}
      <VoiceSettingsBox voice={voice} onChange={change} sample={text.trim() || "Xin chào cả nhà, hàng mới về rồi nè!"} />
    </div>
  );
}
