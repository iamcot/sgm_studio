// The Thư viện drawer: the shared folder's pictures, videos, music and voices, in both modes.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AudioLines, Film, FolderOpen, Image as ImageIcon, Mic, RefreshCw } from "lucide-react";
import { LIB_FOLDERS, libraryState, librarySupported, listLibrary, pickLibrary, readLibrary, reopenLibrary, type LibEntry } from "./library";

export const LIB_DRAG = "application/x-sgm-library";

type Filter = "all" | "image" | "video" | "audio" | "voice";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "image", label: "Ảnh" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Nhạc" },
  { id: "voice", label: "Giọng đọc" },
];

const isVoice = (e: LibEntry) => e.kind === "audio" && e.path.startsWith(`${LIB_FOLDERS.voice}/`);

// Small pictures for the grid, made once per file version.
const thumbs = new Map<string, string>();
async function thumbOf(e: LibEntry): Promise<string> {
  const key = `${e.path}|${e.modified}`;
  const had = thumbs.get(key);
  if (had) return had;
  const bmp = await createImageBitmap(await readLibrary(e));
  const k = Math.min(1, 220 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.75);
  thumbs.set(key, url);
  return url;
}

export function LibraryDrawer(props: { mode: "design" | "video"; tick: number; busy: boolean; onUse: (e: LibEntry) => void }) {
  const [state, setState] = useState<{ name: string; ready: boolean } | null | undefined>(undefined);
  const [entries, setEntries] = useState<LibEntry[]>([]);
  const [filter, setFilter] = useState<Filter>(props.mode === "video" ? "all" : "image");
  const [pics, setPics] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const st = await libraryState();
      setState(st);
      if (st?.ready) setEntries(await listLibrary());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // Fresh on open, after the app saves something, when the window comes back, and every few
  // seconds, so files copied into the folder by hand show up on their own.
  useEffect(() => {
    void refresh();
  }, [refresh, props.tick]);
  useEffect(() => {
    const again = () => void refresh();
    window.addEventListener("focus", again);
    const id = window.setInterval(again, 5000);
    return () => {
      window.removeEventListener("focus", again);
      window.clearInterval(id);
    };
  }, [refresh]);

  const shown = useMemo(
    () =>
      entries.filter((e) =>
        filter === "all" ? true : filter === "voice" ? isVoice(e) : filter === "audio" ? e.kind === "audio" && !isVoice(e) : e.kind === filter,
      ),
    [entries, filter],
  );

  // Pictures for the image tiles in view, a few at a time.
  useEffect(() => {
    let stop = false;
    void (async () => {
      for (const e of shown.filter((x) => x.kind === "image").slice(0, 60)) {
        const key = `${e.path}|${e.modified}`;
        if (pics[key]) continue;
        try {
          const url = await thumbOf(e);
          if (stop) return;
          setPics((p) => ({ ...p, [key]: url }));
        } catch {
          /* a file that can't be read shows its name only */
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [shown, pics]);

  const choose = async () => {
    setMsg(null);
    const name = await pickLibrary();
    if (name) await refresh();
  };

  const usable = (e: LibEntry) => props.mode === "video" || e.kind === "image";

  if (!librarySupported()) {
    return (
      <>
        <h3>Thư viện</h3>
        <p className="hint">Trình duyệt này chưa mở được thư mục. Dùng app SGM Studio trên máy tính, hoặc Chrome hay Edge.</p>
      </>
    );
  }

  return (
    <>
      <h3>Thư viện</h3>
      {state === null && (
        <>
          <p className="hint">
            Chọn một thư mục làm thư viện chung cho Hình và Video. App tạo sẵn các thư mục Ảnh, Video, Nhạc, Giọng đọc; ảnh xuất,
            ảnh và cảnh động Gemini vẽ, giọng đọc AI tự lưu vào đó.
          </p>
          <button className="primary wide" onClick={choose}>
            <FolderOpen size={16} /> Chọn thư mục thư viện
          </button>
        </>
      )}
      {state && !state.ready && (
        <>
          <p className="hint">Trình duyệt cần anh cho phép mở lại thư mục {state.name}.</p>
          <button className="primary wide" onClick={async () => (await reopenLibrary()) && refresh()}>
            <FolderOpen size={16} /> Mở lại thư viện
          </button>
        </>
      )}
      {state?.ready && (
        <>
          <div className="lib-head">
            <span className="lib-root" title={state.name}>
              <FolderOpen size={14} /> {state.name.split(/[\\/]/).filter(Boolean).pop()}
            </span>
            <button className="icon" title="Tải lại" onClick={() => void refresh()}>
              <RefreshCw size={14} />
            </button>
            <button className="ghost small" onClick={choose}>
              Đổi
            </button>
          </div>
          <div className="lib-filters">
            {FILTERS.filter((f) => props.mode === "video" || f.id === "image" || f.id === "all").map((f) => (
              <button key={f.id} className={filter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          {!shown.length && <p className="hint">Chưa có tệp nào. Chép ảnh, video, nhạc vào thư mục này là chúng hiện ở đây.</p>}
          <div className="lib-grid">
            {shown.map((e) => {
              const key = `${e.path}|${e.modified}`;
              const Icon = e.kind === "video" ? Film : isVoice(e) ? Mic : e.kind === "audio" ? AudioLines : ImageIcon;
              return (
                <button
                  key={key}
                  className={`lib-item kind-${e.kind}`}
                  title={usable(e) ? `${e.path}\nBấm để thêm, hoặc kéo vào khung` : `${e.path}\nDùng ở chế độ Video`}
                  disabled={!usable(e) || props.busy}
                  draggable={usable(e)}
                  onDragStart={(ev) => ev.dataTransfer.setData(LIB_DRAG, JSON.stringify(e))}
                  onClick={() => props.onUse(e)}
                >
                  {e.kind === "image" && pics[key] ? <img src={pics[key]} alt="" /> : <Icon size={22} />}
                  <span>{e.name}</span>
                </button>
              );
            })}
          </div>
          <p className="hint">Bấm vào tệp để thêm vào {props.mode === "video" ? "video" : "thiết kế"}, hoặc kéo thả vào khung.</p>
        </>
      )}
      {msg && <p className="hint pv-error">{msg}</p>}
    </>
  );
}
