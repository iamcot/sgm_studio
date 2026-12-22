// Panels for Video mode's sound and subtitles: the music drawer, the selected music piece, and
// the subtitle list with its style. Every change is a core command, so it can be undone.
import { useState } from "react";
import { Download, Mic, Plus, Scissors, Square, Trash, Type, Upload, Volume2, VolumeX, WandSparkles } from "lucide-react";
import { FONTS } from "./brand";
import { ColorField, Slider } from "./panels";
import type { AudioItem, Caption, CaptionStyle, Command, SgmDocument } from "./types";
import { formatTime, timelineMs, type VideoMedia } from "./video";

/** The default subtitle look; the same values as `CaptionStyle::default` in sgm-core. */
export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  size: 0.055,
  color: "#FFFFFF",
  stroke: { color: "#000000", width: 6 },
  position: 0.78,
  bold: true,
};

/** Drawer: add music, and turn the clips' own sound off or on. */
export function MusicDrawer({
  doc,
  media,
  busy,
  onAdd,
  onReuse,
  onMuteClips,
  recording,
  onRecord,
  voice,
}: {
  doc: SgmDocument;
  media: Record<string, VideoMedia>;
  busy: boolean;
  onAdd: () => void;
  onReuse: (m: VideoMedia) => void;
  onMuteClips: (mute: boolean) => void;
  recording: boolean;
  onRecord: () => void;
  /** Reading text aloud with a voice service, shown under the record button. */
  voice?: React.ReactNode;
}) {
  const songs = Object.values(media).filter((m) => m.kind === "audio");
  const clips = doc.clips ?? [];
  const allMuted = clips.length > 0 && clips.every((c) => (c.volume ?? 1) === 0);
  return (
    <>
      <h3>Nhạc và giọng đọc</h3>
      <button className="primary wide" onClick={onAdd} disabled={busy}>
        <Plus size={16} /> Thêm nhạc
      </button>
      <button className={`wide ${recording ? "danger" : ""}`} onClick={onRecord} disabled={busy && !recording}>
        {recording ? <Square size={14} /> : <Mic size={14} />} {recording ? "Dừng thu (Space)" : "Thu giọng đọc"}
      </button>
      {voice}
      <p className="hint">
        Thu giọng đọc: video phát từ vạch xem để đọc theo, bấm Dừng thì bản thu nằm trên dòng âm thanh đúng chỗ bắt đầu.
        Nên đeo tai nghe để tiếng video không lọt vào micro.
      </p>
      <p className="hint">
        Nhạc đặt từ vạch xem, nằm trên dòng nhạc dưới các đoạn video. Kéo để dời, kéo hai mép để cắt. Bấm vào nhạc trên dòng
        thời gian để chỉnh âm lượng, to dần, nhỏ dần.
      </p>
      {songs.length > 0 && (
        <div className="song-list">
          {songs.map((m) => (
            <button key={m.id} className="song" title="Thêm lần nữa tại vạch xem" onClick={() => onReuse(m)}>
              <span className="song-name">{m.name}</span>
              <small>{formatTime(m.duration_ms)}</small>
            </button>
          ))}
        </div>
      )}
      {clips.length > 0 && (
        <button className="wide" onClick={() => onMuteClips(!allMuted)}>
          {allMuted ? <Volume2 size={14} /> : <VolumeX size={14} />}{" "}
          {allMuted ? "Bật lại tiếng gốc của video" : "Tắt tiếng gốc của mọi đoạn video"}
        </button>
      )}
    </>
  );
}

/** Right panel for the selected piece of music. */
export function MusicPanel({
  item,
  media,
  onChange,
  onEnd,
  onRemove,
  onTextOnBeats,
  onCutsOnBeats,
}: {
  item: AudioItem;
  media: Record<string, VideoMedia>;
  onChange: (patch: Partial<AudioItem>, key: string) => void;
  onEnd: () => void;
  onRemove: () => void;
  /** Shows the text layers one after another, each for `every` beats of this song. */
  onTextOnBeats: (every: number) => void;
  /** Moves every cut between clips onto the nearest beat. */
  onCutsOnBeats: () => void;
}) {
  const len = item.out_ms - item.in_ms;
  const song = media[item.asset];
  const beats = (song?.beats ?? []).filter((b) => b >= item.in_ms && b < item.out_ms).length;
  const maxFade = (other: number) => Math.max(0, Math.min(5000, len - other));
  return (
    <>
      <h3>{item.asset.startsWith("voice-") ? "Giọng đọc" : "Nhạc"}</h3>
      <p className="hint">
        {media[item.asset]?.name ?? "Thiếu tệp nhạc, hãy thêm lại"}. Chạy từ {formatTime(item.start_ms)} đến{" "}
        {formatTime(item.start_ms + len)}.
      </p>
      <Slider
        label="Âm lượng"
        value={Math.round((item.volume ?? 1) * 100)}
        min={0}
        max={200}
        unit="%"
        onChange={(v) => onChange({ volume: v / 100 }, `music-volume:${item.id}`)}
        onEnd={onEnd}
      />
      <Slider
        label="To dần lúc đầu"
        value={item.fade_in_ms ?? 0}
        min={0}
        max={maxFade(item.fade_out_ms ?? 0)}
        unit=" ms"
        onChange={(v) => onChange({ fade_in_ms: v }, `music-fade-in:${item.id}`)}
        onEnd={onEnd}
      />
      <Slider
        label="Nhỏ dần lúc cuối"
        value={item.fade_out_ms ?? 0}
        min={0}
        max={maxFade(item.fade_in_ms ?? 0)}
        unit=" ms"
        onChange={(v) => onChange({ fade_out_ms: v }, `music-fade-out:${item.id}`)}
        onEnd={onEnd}
      />
      {beats > 1 ? (
        <>
          <label className="field-label">
            Theo nhịp nhạc ({song?.bpm} nhịp một phút, chấm xanh trên dòng nhạc)
          </label>
          <div className="row">
            {[1, 2, 4].map((n) => (
              <button key={n} title={`Mỗi chữ hiện ${n} nhịp rồi tới chữ sau`} onClick={() => onTextOnBeats(n)}>
                <Type size={14} /> Chữ mỗi {n} nhịp
              </button>
            ))}
          </div>
          <button className="wide" onClick={onCutsOnBeats}>
            <Scissors size={14} /> Khớp chỗ nối video với nhịp
          </button>
          <p className="hint">Kéo chữ, phụ đề trên dòng thời gian thì chúng tự bám vào nhịp gần nhất.</p>
        </>
      ) : (
        !item.asset.startsWith("voice-") && <p className="hint">Bài này không có nhịp rõ để bám theo.</p>
      )}
      <button className="danger" onClick={onRemove}>
        <Trash size={14} /> {item.asset.startsWith("voice-") ? "Xóa giọng đọc" : "Xóa nhạc"}
      </button>
    </>
  );
}

/** Speech models the app can use, smallest first. */
export const SPEECH_MODELS = [
  { id: "onnx-community/whisper-base", label: "Nhanh", note: "khoảng 80 MB, nghe kém hơn" },
  { id: "onnx-community/whisper-small", label: "Chuẩn", note: "khoảng 250 MB, nghe tốt hơn" },
] as const;

/** Where automatic subtitles are: downloading the model, listening, or not running. */
export type AutoState = {
  stage: "preparing" | "download" | "listening";
  progress: number;
  loaded: number;
  total: number;
  /** The language being transcribed, once known. */
  language?: string;
} | null;

export type SpeechLanguage = "auto" | "vi" | "en";
const LANGUAGES: { id: SpeechLanguage; label: string }[] = [
  { id: "auto", label: "Tự nhận" },
  { id: "vi", label: "Tiếng Việt" },
  { id: "en", label: "Tiếng Anh" },
];
export const LANGUAGE_NAMES: Record<string, string> = { vi: "tiếng Việt", en: "tiếng Anh" };

/** Drawer: the subtitle lines and how they look. */
export function CaptionsDrawer({
  doc,
  time,
  newId,
  run,
  runMerging,
  endMerge,
  onSeek,
  onImport,
  onExport,
  onNotice,
  auto,
  onAuto,
  onCancelAuto,
  selected,
  onSelect,
  onCutVideo,
}: {
  doc: SgmDocument;
  time: number;
  newId: () => string;
  run: (c: Command) => unknown;
  runMerging: (c: Command, key: string) => unknown;
  endMerge: () => void;
  onSeek: (t: number) => void;
  onImport: () => void;
  onExport: () => void;
  onNotice: (s: string) => void;
  auto: AutoState;
  onAuto: (model: string, language: SpeechLanguage) => void;
  onCancelAuto: () => void;
  selected: string[];
  onSelect: (ids: string[]) => void;
  /** Cuts the video under these lines out of the timeline; missing when there is no video. */
  onCutVideo?: (ranges: [number, number][]) => void;
}) {
  const [model, setModel] = useState<string>(SPEECH_MODELS[1].id);
  const [language, setLanguage] = useState<SpeechLanguage>("auto");
  const caps = doc.captions ?? [];
  const style = doc.caption_style ?? DEFAULT_CAPTION_STYLE;
  const total = timelineMs(doc);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const setStyle = (p: Partial<CaptionStyle>, key?: string) => {
    const next: CaptionStyle = { ...style, ...p };
    if (key) runMerging({ op: "set_caption_style", style: next }, key);
    else run({ op: "set_caption_style", style: next });
  };

  const addHere = () => {
    const t = Math.round(time);
    if (caps.some((c) => t >= c.start_ms && t < c.end_ms)) {
      onNotice("Chỗ này đã có phụ đề. Dời vạch xem tới chỗ trống rồi thêm");
      return;
    }
    const next = caps.find((c) => c.start_ms > t);
    const end = Math.min(t + 2000, next?.start_ms ?? Infinity, total || t + 2000);
    if (end - t < 300) {
      onNotice("Chỗ trống ở đây ngắn quá để thêm một dòng");
      return;
    }
    const cap: Caption = { id: newId(), start_ms: t, end_ms: end, text: "Phụ đề" };
    run({ op: "set_captions", captions: [...caps, cap] });
  };

  const commit = (c: Caption) => {
    const text = edits[c.id];
    if (text === undefined || text === c.text) return;
    run({ op: "update_caption", id: c.id, text });
    setEdits(({ [c.id]: _, ...rest }) => rest);
  };

  return (
    <>
      <h3>Phụ đề</h3>
      <div className="auto-captions">
        {auto ? (
          <div className="auto-running">
            <span className="spinner dark" />
            <span>Đang tạo phụ đề, xem tiến độ ở trên cùng.</span>
            <button onClick={onCancelAuto}>Hủy</button>
          </div>
        ) : (
          <>
            <button className="primary wide" onClick={() => onAuto(model, language)} disabled={!(doc.clips ?? []).length}>
              <WandSparkles size={16} /> Tự tạo phụ đề
            </button>
            <label className="field">
              <span>Model nhận giọng</span>
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                {SPEECH_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}: {m.note}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Ngôn ngữ đang nói</span>
              <select value={language} onChange={(e) => setLanguage(e.target.value as SpeechLanguage)}>
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">
              App nghe tiếng của các đoạn video rồi chép đúng ngôn ngữ đang nói thành phụ đề, không dịch, chạy ngay trên máy, không gửi tiếng đi đâu. Lần đầu dùng
              cần tải model nhận giọng về máy. Nghe xong thì sửa lại chữ sai ở danh sách dưới.
            </p>
          </>
        )}
      </div>
      <div className="row">
        <button onClick={addHere}>
          <Plus size={14} /> Thêm dòng ở vạch xem
        </button>
      </div>
      <div className="row">
        <button onClick={onImport}>
          <Upload size={14} /> Nhập file .srt
        </button>
        <button onClick={onExport} disabled={!caps.length}>
          <Download size={14} /> Lưu file .srt
        </button>
      </div>
      {selected.length > 0 ? (
        <div className="selection-bar">
          <span>Đã chọn {selected.length} dòng</span>
          <button className="danger" onClick={() => {
            run({ op: "set_captions", captions: caps.filter((c) => !selected.includes(c.id)) });
            onSelect([]);
          }}>
            <Trash size={14} /> Xóa
          </button>
          {onCutVideo && (
            <button
              title="Bỏ luôn đoạn video có những câu này"
              onClick={() => onCutVideo(caps.filter((c) => selected.includes(c.id)).map((c) => [c.start_ms, c.end_ms]))}
            >
              <Scissors size={14} /> Cắt cả video
            </button>
          )}
          <button onClick={() => onSelect([])}>Bỏ chọn</button>
        </div>
      ) : caps.length > 0 ? (
        <p className="hint">
          Kéo chuột trên dòng phụ đề (vàng) dưới dòng thời gian để chọn nhiều dòng, rồi bấm Delete để xóa. Nút kéo cắt cạnh mỗi dòng bỏ
          luôn đoạn video có câu đó, như cắt một câu nói hỏng.
        </p>
      ) : null}
      {caps.length === 0 ? (
        <p className="hint">Chưa có phụ đề. Thêm từng dòng tại vạch xem, hoặc nhập một file .srt có sẵn.</p>
      ) : (
        <div className="caption-list">
          {caps.map((c) => {
            const on = time >= c.start_ms && time < c.end_ms;
            return (
              <div key={c.id} className={`caption-row ${on ? "active" : ""} ${selected.includes(c.id) ? "selected" : ""}`}>
                <button className="caption-time" title="Tới dòng này" onClick={() => onSeek(c.start_ms)}>
                  {formatTime(c.start_ms)} – {formatTime(c.end_ms)}
                </button>
                <textarea
                  rows={2}
                  value={edits[c.id] ?? c.text}
                  onChange={(e) => setEdits((m) => ({ ...m, [c.id]: e.target.value }))}
                  onBlur={() => commit(c)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      (e.target as HTMLTextAreaElement).blur();
                    }
                    e.stopPropagation();
                  }}
                />
                {onCutVideo && (
                  <button className="icon" title="Cắt bỏ đoạn video của câu này" onClick={() => onCutVideo([[c.start_ms, c.end_ms]])}>
                    <Scissors size={14} />
                  </button>
                )}
                <button
                  className="icon"
                  title="Xóa dòng này"
                  onClick={() => run({ op: "set_captions", captions: caps.filter((x) => x.id !== c.id) })}
                >
                  <Trash size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {caps.length > 0 && (
        <button
          className="danger"
          onClick={() => {
            run({ op: "set_captions", captions: [] });
            onSelect([]);
            onNotice("Đã xóa hết phụ đề. Ctrl+Z để lấy lại");
          }}
        >
          <Trash size={14} /> Xóa hết phụ đề
        </button>
      )}
      <h4 className="subhead">Kiểu phụ đề</h4>
      <Slider
        label="Cỡ chữ"
        value={Math.round(style.size * 1000)}
        min={20}
        max={120}
        unit=""
        onChange={(v) => setStyle({ size: v / 1000 }, "caption-size")}
        onEnd={endMerge}
      />
      <Slider
        label="Vị trí (trên xuống dưới)"
        value={Math.round(style.position * 100)}
        min={5}
        max={95}
        unit="%"
        onChange={(v) => setStyle({ position: v / 100 }, "caption-position")}
        onEnd={endMerge}
      />
      <label className="field">
        <span>Phông chữ</span>
        <select value={style.font || FONTS[0]} onChange={(e) => setStyle({ font: e.target.value === FONTS[0] ? "" : e.target.value })}>
          {FONTS.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <ColorField label="Màu chữ" value={style.color} onChange={(c) => setStyle({ color: c })} />
      <label className="check">
        <input
          type="checkbox"
          checked={!!style.stroke}
          onChange={(e) => setStyle({ stroke: e.target.checked ? { color: "#000000", width: 6 } : undefined })}
        />
        Viền chữ đen
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={!!style.background}
          onChange={(e) => setStyle({ background: e.target.checked ? "#000000AA" : undefined })}
        />
        Nền mờ sau chữ
      </label>
      <label className="check">
        <input type="checkbox" checked={style.bold !== false} onChange={(e) => setStyle({ bold: e.target.checked })} />
        Chữ đậm
      </label>
    </>
  );
}
