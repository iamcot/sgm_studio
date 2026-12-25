// The "photos to sales video" dialog: product photos, a few facts, the script to read, and the
// voice. The parent turns it into a project (see productVideo.ts).
import { useEffect, useMemo, useState } from "react";
import { CropDialog } from "./cropDialog";
import { joinLeaveOut, sceneOnly, splitLeaveOut } from "./geminiPrompts";
import { LeaveOutCheck } from "./leaveOut";
import { pickFiles as pickAny } from "./files";
import { libraryState, listLibrary, readLibrary, type LibEntry } from "./library";
import { stillOf, storyboard, type Board, type TextSpot } from "./storyboard";
import { readsTags } from "./storyVoice";
import { Clapperboard, Crop, FolderOpen, ImagePlus, LayoutList, Mic, RefreshCw, RotateCcw, Sparkles, Undo2, X } from "lucide-react";
import {
  DEFAULT_CTA,
  PRODUCT_STYLES,
  ROLE_LABEL,
  VIDEO_KINDS,
  checkVideo,
  cleanTag,
  VOICE_TAGS,
  estimateMs,
  photoIsPlain,
  lineTimes,
  videoKind,
  videoLength,
  type LineRole,
  type ProductInfo,
  type ScriptLine,
  type VideoKind,
  writeScript,
} from "./productVideo";
import {
  costText,
  draftFromPhotos,
  geminiDraw,
  geminiVideo,
  helpersAvailable,
  motionPrompts,
  writeScriptWithClaude,
  type KindScript,
  type ShotIdea,
} from "./helpers";
import {
  loadVoiceSettings,
  saveVoiceSettings,
  voiceReady,
  type VoiceSettings,
} from "./voice";
import { VoiceSettingsBox } from "./voicePanel";

export type ProductVideoRequest = {
  info: ProductInfo;
  lines: ScriptLine[];
  photos: File[];
  cutout: boolean;
  /** For each photo: a whole scene to keep as it is (no cut-out, no style background). */
  scenes: boolean[];
  voice: VoiceSettings | null;
  /** For each photo, its Gemini clip (the photo brought to life), if it has one. */
  clips: (File | null)[];
  /** The storyboard the owner checked, one row per line sent. */
  board?: Board;
  /** A song to lay low under the voice. */
  music?: File;
};

/** A photo brought to life by Gemini, with the prompts, so it can be made again for less. */
export type PhotoClip = { photo: File; clip: File; url: string; frame?: File; motion: string; cost: string };

const EMPTY: ProductInfo = {
  name: "",
  points: ["", "", ""],
  service: "",
  cta: DEFAULT_CTA,
  style: "nang-dong",
  kind: "chi-tiet",
};

/** A line's label, in the words of the kind of video it belongs to. */
const roleLabel = (role: LineRole, kind: VideoKind) =>
  role === "solution" && kind === "ket-qua" ? "Vì sao được vậy" : ROLE_LABEL[role];

/** What the dialog holds, kept by the app between openings so a video can be made again. */
export type ProductDraft = {
  photos: File[];
  info: ProductInfo;
  lines: ScriptLine[];
  edited: boolean;
  cutout: boolean;
  /** Photos that are whole scenes (made by Gemini, say), kept as they are. */
  scenes: File[];
  useVoice: boolean;
  /** Shots Claude suggested adding, each with a Gemini prompt. */
  shots: ShotIdea[];
  /** The scripts Claude wrote, one per kind of video, with other opening lines. */
  scripts: KindScript[];
  /** Photos Gemini brought to life. */
  clips: PhotoClip[];
  /** Claude's storyboard and what it was made for (the photos and the lines' roles). */
  board?: { board: Board; key: string; fixed: number[] };
  /** A song to lay low under the voice. */
  music?: File;
};

export const emptyDraft = (): ProductDraft => ({
  photos: [],
  info: EMPTY,
  lines: writeScript(EMPTY),
  edited: false,
  cutout: true,
  scenes: [],
  useVoice: voiceReady(loadVoiceSettings()),
  shots: [],
  scripts: [],
  clips: [],
});

export function ProductVideoDialog(props: {
  draft: ProductDraft;
  onDraft: (d: ProductDraft) => void;
  onClose: () => void;
  onMake: (r: ProductVideoRequest) => void;
  pickFiles: () => Promise<File[]>;
  /** Lets the app hand in pictures pasted while the dialog is open. */
  bindAddPhoto: (add: ((f: File) => void) | null) => void;
  onNotice: (s: string) => void;
  busy: string | null;
}) {
  const [photos, setPhotos] = useState<File[]>(props.draft.photos);
  const [info, setInfo] = useState<ProductInfo>(props.draft.info);
  const [lines, setLines] = useState<ScriptLine[]>(props.draft.lines);
  const [edited, setEdited] = useState(props.draft.edited);
  const [cutout, setCutout] = useState(props.draft.cutout);
  const [scenes, setScenes] = useState<File[]>(props.draft.scenes ?? []);
  const isScene = (f: File) => scenes.includes(f);
  const [voice, setVoice] = useState<VoiceSettings>(loadVoiceSettings);
  const [useVoice, setUseVoice] = useState(props.draft.useVoice);
  const [shots, setShots] = useState<ShotIdea[]>(props.draft.shots ?? []);
  const [scripts, setScripts] = useState<KindScript[]>(props.draft.scripts ?? []);
  const [clips, setClips] = useState<PhotoClip[]>(props.draft.clips ?? []);
  const clipOf = (f: File) => clips.find((c) => c.photo === f);
  /** Which photo Gemini is working on, and what it is doing. */
  const [moving, setMoving] = useState<{ photo: File; what: string } | null>(null);
  const [drawing, setDrawing] = useState<number | null>(null);
  /** A clip waiting for the owner to check what will be painted out of its frame. */
  const [pendingMove, setPendingMove] = useState<{ photo: File; body: string; leaveOut: string[]; motion: string } | null>(null);
  /** The photo being cropped, and each cropped photo's original, to undo the crop. */
  const [cropping, setCropping] = useState<File | null>(null);
  const [board, setBoard] = useState(props.draft.board);
  const [boarding, setBoarding] = useState(false);
  const [clipLib, setClipLib] = useState<LibEntry[] | null>(null);
  const [music, setMusic] = useState<File | undefined>(props.draft.music);
  const [musicLib, setMusicLib] = useState<LibEntry[] | null>(null);
  const [originals, setOriginals] = useState<Map<File, File>>(() => new Map());
  const kind = videoKind(info.kind);
  const written = scripts.find((s) => s.kind === info.kind);
  const { bindAddPhoto } = props;
  useEffect(() => {
    // Pasted pictures are whole scenes: kept as they are.
    bindAddPhoto((f) => {
      const same = (x: File) => x.name === f.name && x.size === f.size;
      setPhotos((p) => (p.some(same) ? p : [...p, f].slice(0, 8)));
      setScenes((s) => (s.some(same) ? s : [...s, f]));
    });
    return () => bindAddPhoto(null);
  }, [bindAddPhoto]);
  // Everything typed stays with the app, so closing and opening again picks up where it was.
  const { onDraft } = props;
  useEffect(
    () => onDraft({ photos, info, lines, edited, cutout, scenes, useVoice, shots, scripts, clips, board, music }),
    [onDraft, photos, info, lines, edited, cutout, scenes, useVoice, shots, scripts, clips, board, music],
  );
  const startOver = () => {
    const d = emptyDraft();
    setPhotos(d.photos);
    setInfo(d.info);
    setLines(d.lines);
    setEdited(false);
    setCutout(true);
    setScenes([]);
    setShots([]);
    setScripts([]);
    setClips([]);
    setBoard(undefined);
    setMusic(undefined);
  };

  /**
   * Brings a photo to life with Gemini: Claude writes the prompts from the photo (rules in
   * geminiPrompts.ts), Gemini redraws it as a clean 9:16 frame when it isn't vertical, then Omni
   * moves it for 5 seconds. "Again" makes only the clip again, from the same frame and prompt.
   * Each step that draws or moves is paid, and runs once per press.
   */
  const makeClip = async (photo: File, again = false) => {
    if (moving) return;
    const old = clipOf(photo);
    if (again && old?.motion) return runClip(photo, old.motion, old.frame);
    let p: { frame?: string; motion: string };
    try {
      setPendingMove(null);
      setMoving({ photo, what: "Claude đang xem ảnh và viết prompt…" });
      p = await motionPrompts(photo, { name: info.name, points: info.points, wish: info.wish });
    } catch (e) {
      props.onNotice(e instanceof Error ? e.message : String(e));
      setMoving(null);
      return;
    }
    setMoving(null);
    // What Claude says is not the product waits for the owner's check before the frame is drawn.
    if (p.frame) {
      const split = splitLeaveOut(p.frame);
      if (split.leaveOut.length) {
        setPendingMove({ photo, body: split.body, leaveOut: split.leaveOut, motion: p.motion });
        return;
      }
    }
    await runClip(photo, p.motion, undefined, p.frame);
  };

  /** The paid part: the 9:16 frame when there is a prompt for it, then the clip. */
  const runClip = async (photo: File, motion: string, frame?: File, framePrompt?: string) => {
    const old = clipOf(photo);
    try {
      const costs: string[] = [];
      if (!frame && framePrompt) {
        setMoving({ photo, what: "Gemini đang vẽ lại ảnh thành khung dọc sạch…" });
        const d = await geminiDraw({ prompt: framePrompt, width: 1080, height: 1920, refs: [photo] });
        frame = d.file;
        costs.push(`ảnh khung dọc ${costText(d)}`);
      }
      setMoving({ photo, what: "Gemini đang làm cảnh động, thường dưới một phút…" });
      const v = await geminiVideo({ prompt: motion, image: frame ?? photo, seconds: 5 });
      costs.push(`clip 5 giây ${costText(v)}`);
      if (old) URL.revokeObjectURL(old.url);
      const made: PhotoClip = { photo, clip: v.file, url: URL.createObjectURL(v.file), frame, motion, cost: costs.join("; ") };
      setClips((c) => [...c.filter((x) => x.photo !== photo), made]);
      props.onNotice(`Cảnh động đã xong: ${made.cost}.`);
    } catch (e) {
      props.onNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setMoving(null);
    }
  };

  /** A cropped photo takes the place of the one it was cut from, keeping its scene setting. */
  const replacePhoto = (old: File, f: File) => {
    setPhotos((p) => p.map((x) => (x === old ? f : x)));
    setScenes((s) => s.map((x) => (x === old ? f : x)));
    setClips((c) => c.filter((x) => x.photo !== old));
    setPendingMove((m) => (m?.photo === old ? null : m));
  };

  /** Gemini draws a shot Claude said is missing, with the real photos attached. "Again" replaces it. */
  const drawShot = async (i: number) => {
    const sh = shots[i];
    if (!sh || drawing !== null) return;
    setDrawing(i);
    try {
      const refs = (sh.refs ?? [0]).map((k) => photos[k]).filter(Boolean);
      const d = await geminiDraw({ prompt: sh.prompt, width: 1080, height: 1920, refs });
      const before = sh.drawn;
      setPhotos((p) => {
        const without = before ? p.filter((x) => x !== before) : p;
        return [...without, d.file].slice(0, 8);
      });
      setScenes((s) => [...s.filter((x) => x !== before), d.file]);
      setShots((x) => x.map((y, k) => (k === i ? { ...y, drawn: d.file } : y)));
      props.onNotice(`Gemini đã vẽ cảnh "${sh.title}": ${costText(d)}.`);
    } catch (e) {
      props.onNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setDrawing(null);
    }
  };
  const [claudeBusy, setClaudeBusy] = useState(false);
  const [claudeMsg, setClaudeMsg] = useState<string | null>(null);

  /** Claude looks at the photos and fills in what's empty, then writes the script. */
  const fromPhotos = async () => {
    setClaudeBusy(true);
    setClaudeMsg(null);
    try {
      const d = await draftFromPhotos(photos, info);
      // The points shown on screen follow the spoken ones; the ones the user typed stay as typed.
      const typed = info.points.map((p) => p.trim()).filter(Boolean);
      const points = Array.from({ length: Math.max(info.points.length, d.points.length) }, (_, k) => typed[k] ?? d.points[k] ?? "");
      const best = d.scripts[0];
      setInfo((cur) => ({
        ...cur,
        name: cur.name.trim() ? cur.name : d.name,
        points,
        kind: best.kind,
      }));
      setScripts(d.scripts);
      setLines(best.lines);
      setEdited(true);
      setShots(d.shots);
      const names = d.scripts.map((s) => videoKind(s.kind).name);
      setClaudeMsg(
        `Claude chọn kiểu ${names.join(" và kiểu ")}${best.why ? ` (${best.why.replace(/[.]$/, "")})` : ""}, mỗi kiểu một bài, bấm Kiểu video để đổi.` +
          (d.shots.length ? ` Video nên có thêm ${d.shots.length} cảnh nữa, prompt ở ngay dưới.` : ""),
      );
    } catch (e) {
      setClaudeMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setClaudeBusy(false);
    }
  };

  const claudeWrite = async () => {
    setClaudeBusy(true);
    setClaudeMsg(null);
    try {
      const s = await writeScriptWithClaude(info);
      setScripts((all) => [...all.filter((x) => x.kind !== s.kind), s]);
      setLines(s.lines);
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
  const urls = useMemo(
    () => photos.map((f) => URL.createObjectURL(f)),
    [photos],
  );
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const set = (patch: Partial<ProductInfo>) =>
    setInfo((i) => ({ ...i, ...patch }));
  /** Another kind of video: Claude's script for it if there is one, else the plain one. */
  const pickKind = (k: VideoKind) => {
    set({ kind: k });
    const s = scripts.find((x) => x.kind === k);
    if (s) {
      setLines(s.lines);
      setEdited(true);
    } else setEdited(false);
  };
  const hookAt = lines.findIndex((l) => l.role === "hook");
  const estimate = videoLength(lineTimes(lines.map((l) => estimateMs(l.text)), lines));
  const check = checkVideo({ info, lines, photos: photos.length, lengthMs: estimate });
  const ready = photos.length > 0 && info.name.trim().length > 0 && check.problems.length === 0;

  /** The lines that go into the video, and what a storyboard must have been made for. */
  const sent = lines.filter((l) => l.text.trim());
  const boardKey = JSON.stringify([photos.map((f) => `${f.name}|${f.size}`), clips.map((c) => `${c.photo.name}|${c.clip.size}`), sent.map((l) => l.role)]);
  const boardFresh = !!board && board.key === boardKey && board.board.rows.length === sent.length;

  /**
   * Claude looks at every photo and clip next to each line and makes the storyboard. Lines no
   * picture shows are rewritten to fit what there is (the owner sees which ones).
   */
  const makeBoard = async () => {
    if (boarding) return;
    setBoarding(true);
    setClaudeMsg(null);
    try {
      const media = photos.slice(0, 8).map((f) => ({ still: f, clip: clipOf(f)?.clip }));
      const r = await storyboard({ media, lines: sent, info });
      const fixed: number[] = [];
      let k = -1;
      const next = lines.map((l) => {
        if (!l.text.trim()) return l;
        k++;
        const t = r.texts[k];
        if (!t || t === l.text) return l;
        fixed.push(k);
        return { ...l, text: t };
      });
      setLines(next);
      if (fixed.length) setEdited(true);
      setBoard({ board: r.board, key: boardKey, fixed });
    } catch (e) {
      setClaudeMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBoarding(false);
    }
  };

  const setRow = (i: number, change: Partial<{ media: number[]; spot: TextSpot }>) =>
    setBoard((b) => b && { ...b, board: { ...b.board, rows: b.board.rows.map((r, k) => (k === i ? { ...r, ...change } : r)) } });

  /** Clips made before, from the library's Video folder or the computer: no need to pay again. */
  const addClips = async (files: File[]) => {
    for (const clip of files.slice(0, 8 - photos.length)) {
      try {
        const still = await stillOf(clip);
        const url = URL.createObjectURL(clip);
        setPhotos((p) => [...p, still].slice(0, 8));
        setScenes((s) => [...s, still]);
        setClips((c) => [...c, { photo: still, clip, url, motion: "", cost: "clip có sẵn, không tính thêm" }]);
      } catch {
        props.onNotice(`Không đọc được clip ${clip.name}`);
      }
    }
    setClipLib(null);
  };
  const openMusicLibrary = async () => {
    if (musicLib) return setMusicLib(null);
    const state = await libraryState().catch(() => null);
    if (!state?.ready) return props.onNotice("Chưa mở thư viện. Anh chọn thư mục ở mục Thư viện trước nhé");
    const songs = (await listLibrary()).filter((e) => e.kind === "audio" && !e.path.startsWith("Giọng đọc/")).slice(0, 24);
    if (!songs.length) return props.onNotice("Thư viện chưa có bài nhạc nào");
    setMusicLib(songs);
  };
  const openClipLibrary = async () => {
    if (clipLib) return setClipLib(null);
    const state = await libraryState().catch(() => null);
    if (!state?.ready) return props.onNotice("Chưa mở thư viện. Anh chọn thư mục ở mục Thư viện trước nhé");
    const vids = (await listLibrary()).filter((e) => e.kind === "video").slice(0, 24);
    if (!vids.length) return props.onNotice("Thư viện chưa có clip nào");
    setClipLib(vids);
  };
  const voiceOk = voiceReady(voice);

  return (
    <div
      className="pv-overlay"
      onMouseDown={(e) =>
        e.target === e.currentTarget && !props.busy && props.onClose()
      }
    >
      <div
        className="pv-dialog"
        role="dialog"
        aria-label="Video bán hàng từ ảnh sản phẩm"
      >
        <header>
          <h3>
            <Sparkles size={18} /> Video bán hàng từ ảnh sản phẩm
          </h3>
          <button
            className="icon"
            title="Đóng"
            onClick={props.onClose}
            disabled={!!props.busy}
          >
            <X size={16} />
          </button>
        </header>
        <div className="pv-body">
          <section>
            <h4>1. Ảnh sản phẩm</h4>
            <div className="pv-photos">
              {urls.map((u, i) => (
                <div key={u} className={`pv-photo${clipOf(photos[i]) ? " moving" : ""}`}>
                  {clipOf(photos[i]) ? (
                    <video src={clipOf(photos[i])!.url} muted loop autoPlay playsInline />
                  ) : (
                    <img src={u} alt="" />
                  )}
                  {helpersAvailable() && (
                    <button
                      className={`pv-move${clipOf(photos[i]) ? " on" : ""}`}
                      disabled={!!moving}
                      title={
                        clipOf(photos[i])
                          ? `Làm lại cảnh động từ cùng khung và prompt (tính thêm một clip). Lần trước: ${clipOf(photos[i])!.cost}`
                          : "Gemini biến ảnh này thành cảnh động 5 giây (có tính tiền, khoảng 0,36 USD mỗi clip)"
                      }
                      onClick={() => void makeClip(photos[i], !!clipOf(photos[i]))}
                    >
                      {moving?.photo === photos[i] ? "…" : clipOf(photos[i]) ? <RefreshCw size={12} /> : <Clapperboard size={12} />}
                      {moving?.photo === photos[i] ? "" : clipOf(photos[i]) ? " Làm lại" : " Cảnh động"}
                    </button>
                  )}
                  {cutout && (
                    <button
                      className={`pv-kind ${isScene(photos[i]) ? "scene" : ""}`}
                      title={
                        isScene(photos[i])
                          ? "Giữ nguyên cả cảnh, hiện kín khung. Bấm để tách nền sản phẩm"
                          : "Tách nền, đặt sản phẩm lên nền của phong cách. Bấm để giữ nguyên cả cảnh"
                      }
                      onClick={() => {
                        const f = photos[i];
                        setScenes((s) => (s.includes(f) ? s.filter((x) => x !== f) : [...s, f]));
                      }}
                    >
                      {isScene(photos[i]) ? "Giữ cảnh" : "Tách nền"}
                    </button>
                  )}
                  {originals.has(photos[i]) ? (
                    <button
                      className="icon pv-crop"
                      title="Bỏ cắt, dùng lại ảnh gốc"
                      onClick={() => replacePhoto(photos[i], originals.get(photos[i])!)}
                    >
                      <Undo2 size={13} />
                    </button>
                  ) : (
                    <button className="icon pv-crop" title="Cắt bỏ tay, dây, hộp hay đồ xung quanh" onClick={() => setCropping(photos[i])}>
                      <Crop size={13} />
                    </button>
                  )}
                  <button
                    className="icon"
                    title="Bỏ ảnh này"
                    onClick={() => {
                      const f = photos[i];
                      setPhotos((p) => p.filter((_, k) => k !== i));
                      setClips((c) => c.filter((x) => x.photo !== f));
                    }}
                  >
                    <X size={15} strokeWidth={2.5} />
                  </button>
                </div>
              ))}
              {photos.length < 8 && (
                <button
                  className="pv-add"
                  onClick={async () => {
                    const files = await props.pickFiles();
                    setPhotos((p) => [...p, ...files].slice(0, 8));
                    // A photo with a scene around the product is kept whole; only a photo on a
                    // plain backdrop is cut out. The chip on each photo still switches it.
                    const kept = (await Promise.all(files.map(async (f) => ((await photoIsPlain(f).catch(() => true)) ? null : f)))).filter((f): f is File => !!f);
                    if (kept.length) setScenes((s) => [...s, ...kept.filter((f) => !s.includes(f))]);
                  }}
                >
                  <ImagePlus size={22} />
                  <span>{photos.length ? "Thêm ảnh" : "Chọn 1 đến 8 ảnh"}</span>
                </button>
              )}
              {photos.length < 8 && (
                <div className="pv-add pv-add-clip">
                  <Clapperboard size={20} />
                  <span>Clip đã có</span>
                  <div className="row">
                    <button title="Lấy clip Gemini đã làm trong thư mục Video của thư viện" onClick={() => void openClipLibrary()}>
                      <FolderOpen size={13} /> Thư viện
                    </button>
                    <button title="Chọn clip trên máy" onClick={async () => void addClips(await pickAny("video/*", true))}>
                      <ImagePlus size={13} /> Máy
                    </button>
                  </div>
                </div>
              )}
            </div>
            {clipLib && (
              <div className="pv-cliplib">
                {clipLib.map((e) => (
                  <button key={e.path} title={e.name} onClick={async () => void addClips([await readLibrary(e)])}>
                    <Clapperboard size={13} /> {e.name}
                  </button>
                ))}
              </div>
            )}
            <label className="pv-wish">
              <b>
                <Sparkles size={13} /> Yêu cầu cho AI
              </b>
              <textarea
                rows={2}
                value={info.wish ?? ""}
                placeholder="Ví dụ: kể như mẹ kể chuyện bé đi dạo, nhấn mạnh gấp gọn một tay, giọng vui"
                onChange={(e) => set({ wish: e.target.value })}
              />
              <small>Claude dùng ý này khi viết lời, phân cảnh, vẽ cảnh thiếu và làm cảnh động. Luật không ghi giá và giữ nguyên sản phẩm vẫn giữ.</small>
            </label>
            <button
              className="primary wide pv-ai"
              onClick={fromPhotos}
              disabled={claudeBusy || !photos.length || !helpersAvailable()}
              title={
                helpersAvailable()
                  ? "Claude xem ảnh, điền tên, điểm nổi bật và viết lời đọc"
                  : "Chỉ có trong app SGM Studio trên máy tính"
              }
            >
              <Sparkles size={15} />{" "}
              {claudeBusy ? "Claude đang xem ảnh và viết…" : "AI viết từ ảnh"}
            </button>
            {claudeMsg && <p className="hint">{claudeMsg}</p>}
            {moving && <p className="hint pv-moving">{moving.what}</p>}
            {cropping && (
              <CropDialog
                file={cropping}
                onDone={(f) => {
                  const old = cropping;
                  setCropping(null);
                  if (!f) return;
                  setOriginals((m) => new Map(m).set(f, originals.get(old) ?? old));
                  replacePhoto(old, f);
                }}
              />
            )}
            {pendingMove && photos.includes(pendingMove.photo) && (
              <div className="pv-check">
                <p className="hint">Cảnh động cho ảnh {photos.indexOf(pendingMove.photo) + 1}: Gemini vẽ lại thành khung dọc sạch trước.</p>
                <LeaveOutCheck
                  items={pendingMove.leaveOut}
                  onChange={(leaveOut) => setPendingMove({ ...pendingMove, leaveOut })}
                  go="Làm cảnh động"
                  busy={!!moving}
                  onGo={() => {
                    const m = pendingMove;
                    setPendingMove(null);
                    void runClip(m.photo, m.motion, undefined, joinLeaveOut(m.body, m.leaveOut));
                  }}
                  onCancel={() => setPendingMove(null)}
                />
              </div>
            )}
            {shots.length > 0 && (
              <div className="pv-shots">
                <h5>Nên có thêm ảnh</h5>
                {shots.map((sh, i) => (
                  <div key={i} className="pv-shot">
                    <div>
                      <b>{sh.title}</b>
                      <span title={sh.prompt}>{sceneOnly(splitLeaveOut(sh.prompt).body)}</span>
                    </div>
                    {splitLeaveOut(sh.prompt).leaveOut.length > 0 && (
                      <LeaveOutCheck
                        items={splitLeaveOut(sh.prompt).leaveOut}
                        onChange={(list) =>
                          setShots((x) => x.map((y, k) => (k === i ? { ...y, prompt: joinLeaveOut(splitLeaveOut(y.prompt).body, list) } : y)))
                        }
                      />
                    )}
                    <div className="row">
                      <button
                        className={sh.drawn ? "" : "primary"}
                        disabled={drawing !== null || !helpersAvailable()}
                        title={
                          helpersAvailable()
                            ? "Gemini vẽ cảnh này với ảnh sản phẩm thật đính kèm (có tính tiền)"
                            : "Chỉ có trong app SGM Studio trên máy tính"
                        }
                        onClick={() => void drawShot(i)}
                      >
                        {sh.drawn ? <RefreshCw size={13} /> : <Sparkles size={13} />}{" "}
                        {drawing === i ? "Gemini đang vẽ…" : sh.drawn ? "Vẽ lại" : "Vẽ bằng Gemini"}
                      </button>
                      <button className="icon" title="Bỏ cảnh này" onClick={() => setShots((x) => x.filter((_, k) => k !== i))}>
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                ))}
                <p className="hint">
                  Ảnh Gemini vẽ tự vào mục ảnh sản phẩm ở trên, giữ nguyên cảnh. Vẽ lại thì ảnh mới thay ảnh cũ.
                </p>
              </div>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={cutout}
                onChange={(e) => setCutout(e.target.checked)}
              />
              Tách nền ảnh chụp trên nền trơn, cho sản phẩm nổi giữa khung (ảnh
              có bối cảnh tự giữ nguyên cảnh; chạy trên máy, vài giây mỗi ảnh)
            </label>

            <h4>2. Thông tin</h4>
            <div className="pv-form">
              <label className="wide">
                Tên sản phẩm
                <input
                  value={info.name}
                  placeholder="Xe điều khiển địa hình"
                  onChange={(e) => set({ name: e.target.value })}
                />
              </label>
              {info.points.map((p, i) => (
                <label key={i} className="wide">
                  Điểm nổi bật {i + 1}
                  <input
                    value={p}
                    placeholder={
                      [
                        "Chạy pin sạc, chơi 40 phút",
                        "Chống va đập, an toàn cho bé",
                        "Leo dốc, chạy được trên cỏ",
                      ][i]
                    }
                    onChange={(e) =>
                      set({
                        points: info.points.map((x, k) =>
                          k === i ? e.target.value : x,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <label className="wide">
                Dịch vụ của shop
                <input
                  value={info.service}
                  placeholder="Tư vấn nhiệt tình, gói quà"
                  onChange={(e) => set({ service: e.target.value })}
                />
              </label>
              <p className="hint wide">
                Không ghi giá, giảm giá hay freeship: video đăng nhiều sàn,
                giá mỗi nơi mỗi khác. Giá để sàn hiện.
              </p>
              <label className="wide">
                Câu kêu gọi
                <input
                  value={info.cta}
                  onChange={(e) => set({ cta: e.target.value })}
                />
              </label>
            </div>

            <h4>3. Kiểu video</h4>
            <div className="pv-kinds">
              {VIDEO_KINDS.map((k) => {
                const byClaude = scripts.some((s) => s.kind === k.id);
                return (
                  <button
                    key={k.id}
                    className={info.kind === k.id ? "active" : ""}
                    onClick={() => pickKind(k.id)}
                    title={`Hợp với: ${k.suits.toLowerCase()}`}
                  >
                    <b>
                      {k.name}
                      {byClaude && <em>Claude gợi ý</em>}
                    </b>
                    <small>{k.note}</small>
                  </button>
                );
              })}
            </div>

            <h4>4. Phong cách</h4>
            <div className="pv-styles">
              {PRODUCT_STYLES.map((s) => (
                <button
                  key={s.id}
                  className={info.style === s.id ? "active" : ""}
                  onClick={() => set({ style: s.id })}
                >
                  <span
                    className="pv-swatch"
                    style={{
                      background: `linear-gradient(160deg, ${s.bg[0]}, ${s.bg[1]})`,
                    }}
                  >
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
              5. Lời đọc
              {edited && (
                <button
                  className="ghost small"
                  onClick={() => setEdited(false)}
                  title="Viết lại lời từ thông tin bên trái"
                >
                  <RotateCcw size={13} /> Viết lại từ thông tin
                </button>
              )}
            </h4>
            <button
              className="wide pv-claude"
              onClick={claudeWrite}
              disabled={claudeBusy || !info.name.trim() || !helpersAvailable()}
              title={
                helpersAvailable()
                  ? "Claude Code trên máy anh viết lời từ thông tin bên trái"
                  : "Chỉ có trong app SGM Studio trên máy tính"
              }
            >
              <Sparkles size={14} />{" "}
              {claudeBusy ? "Claude đang viết…" : "Viết lời bằng Claude"}
            </button>
            <p className="hint">
              Kiểu {kind.name}. Mỗi dòng là một câu và một cảnh; câu mở hiện to
              trên màn hình, các câu khác thành phụ đề. Sửa thoải mái.
            </p>
            {written && written.hooks.length > 1 && hookAt >= 0 && (
              <div className="pv-hooks">
                <small>Câu mở khác:</small>
                {written.hooks.map((h) => (
                  <button
                    key={h}
                    className={lines[hookAt]?.text === h ? "active" : ""}
                    onClick={() => {
                      setEdited(true);
                      setLines((ls) => ls.map((x, k) => (k === hookAt ? { ...x, text: h } : x)));
                    }}
                  >
                    {h}
                  </button>
                ))}
              </div>
            )}
            <div className="pv-lines">
              {lines.map((l, i) => (
                <label key={i}>
                  <small>{roleLabel(l.role, info.kind)}</small>
                  <span className="pv-line">
                    <input
                      value={l.text}
                      onChange={(e) => {
                        setEdited(true);
                        setLines((ls) =>
                          ls.map((x, k) =>
                            k === i ? { ...x, text: e.target.value } : x,
                          ),
                        );
                      }}
                    />
                    <input
                      className={`pv-tag${l.tag && !cleanTag(l.tag) ? " bad" : ""}`}
                      value={l.tag ?? ""}
                      list="pv-tags"
                      placeholder="cảm xúc"
                      title={`Cách giọng đọc câu này (ElevenLabs v3, v4): ${VOICE_TAGS.join(", ")}. Không hiện trên video.`}
                      onChange={(e) => {
                        setEdited(true);
                        setLines((ls) => ls.map((x, k) => (k === i ? { ...x, tag: e.target.value } : x)));
                      }}
                    />
                  </span>
                </label>
              ))}
              <datalist id="pv-tags">
                {VOICE_TAGS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
            {useVoice && !readsTags(voice) && lines.some((l) => l.tag) && (
              <p className="hint">Thẻ cảm xúc chỉ có tác dụng với ElevenLabs Eleven v4 hoặc v3; giọng đang chọn sẽ bỏ qua.</p>
            )}

            <div className="pv-checks">
              <b>
                Khoảng {Math.round(estimate / 1000)} giây
                {check.problems.length + check.warnings.length === 0 && ", ổn để tạo"}
              </b>
              {check.problems.map((p) => (
                <p key={p} className="bad">
                  {p}
                </p>
              ))}
              {check.warnings.map((p) => (
                <p key={p} className="warn">
                  {p}
                </p>
              ))}
            </div>

            {helpersAvailable() && photos.length > 0 && (
              <div className="pv-board">
                <h5>
                  <LayoutList size={14} /> Phân cảnh
                  <button className="ghost small" disabled={boarding} onClick={() => void makeBoard()}>
                    <Sparkles size={13} /> {boarding ? "Claude đang xem…" : board ? "Phân cảnh lại" : "Claude phân cảnh"}
                  </button>
                </h5>
                {!board && <p className="hint">Claude xem từng ảnh, từng clip và từng câu, chọn hình khớp với câu và chỗ đặt chữ không che sản phẩm. Bấm Tạo video cũng tự làm bước này trước.</p>}
                {board && !boardFresh && <p className="hint warn">Ảnh hoặc số câu đã đổi sau lần phân cảnh trước, bấm Phân cảnh lại.</p>}
                {board && boardFresh &&
                  sent.map((l, i) => {
                    const row = board.board.rows[i];
                    const m = row.media[0] ?? 0;
                    const c = photos[m] ? clipOf(photos[m]) : undefined;
                    return (
                      <div key={i} className={`pv-row${row.note ? " note" : ""}`}>
                        <button
                          className="pv-row-pic"
                          title="Bấm để đổi sang hình khác"
                          onClick={() => setRow(i, { media: [(m + 1) % photos.length] })}
                        >
                          <img src={urls[m]} alt="" />
                          <small>
                            {c && <Clapperboard size={9} />} {row.media.map((x) => x + 1).join(" + ")}
                            {c && row.from_ms ? ` từ giây ${(row.from_ms / 1000).toFixed(1).replace(".0", "")}` : ""}
                          </small>
                        </button>
                        <div>
                          <small>{roleLabel(l.role, info.kind)}{board.fixed.includes(i) ? " · Claude sửa câu cho khớp hình" : ""}</small>
                          <span>{l.text}</span>
                          {row.note && <em>Cần thêm cảnh: {row.note}</em>}
                        </div>
                        {l.role !== "cta" && (
                          <button
                            className="ghost small"
                            title="Đổi chỗ đặt chữ của câu này"
                            onClick={() =>
                              l.role === "hook"
                                ? setBoard((b) => b && { ...b, board: { ...b.board, hookSpot: b.board.hookSpot === "top" ? "low" : "top" } })
                                : setRow(i, { spot: row.spot === "top" ? "low" : "top" })
                            }
                          >
                            {(l.role === "hook" ? board.board.hookSpot : row.spot) === "top" ? "Chữ trên" : "Chữ dưới"}
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}

            <h4>6. Giọng đọc</h4>
            <label className="check">
              <input
                type="checkbox"
                checked={useVoice}
                onChange={(e) => setUseVoice(e.target.checked)}
              />
              Có giọng đọc
            </label>
            {useVoice && (
              <VoiceSettingsBox
                voice={voice}
                onChange={setVoice}
                sample={
                  lines.find((l) => l.role === "name")?.text ??
                  lines[0]?.text ??
                  "Xin chào"
                }
              />
            )}
            <div className="pv-music">
              <b>Nhạc nền</b>
              {music ? (
                <span className="pv-music-on">
                  {music.name}
                  <button className="icon" title="Bỏ nhạc nền" onClick={() => setMusic(undefined)}>
                    <X size={12} />
                  </button>
                </span>
              ) : (
                <span className="hint">Không có</span>
              )}
              <button className="ghost small" onClick={() => void openMusicLibrary()}>
                <FolderOpen size={13} /> Thư viện
              </button>
              <button className="ghost small" onClick={async () => setMusic((await pickAny("audio/*"))[0] ?? music)}>
                <ImagePlus size={13} /> Máy
              </button>
            </div>
            {musicLib && (
              <div className="pv-cliplib">
                {musicLib.map((e) => (
                  <button
                    key={e.path}
                    title={e.name}
                    onClick={async () => {
                      setMusic(await readLibrary(e));
                      setMusicLib(null);
                    }}
                  >
                    {e.name}
                  </button>
                ))}
              </div>
            )}
            <p className="hint">Nhạc nhỏ lót dưới giọng kể, to lên lúc hết lời. Xuất không kèm nhạc vẫn được, để dùng nhạc của sàn.</p>
            {!useVoice && (
              <p className="hint">
                <Mic size={13} /> Không có giọng đọc thì video vẫn có chữ và phụ
                đề; anh thu giọng mình sau bằng nút Thu giọng đọc ở mục Nhạc.
              </p>
            )}
          </section>
        </div>
        <footer>
          <button
            className="ghost"
            onClick={startOver}
            disabled={!!props.busy}
            title="Xóa ảnh, thông tin và lời đọc để làm sản phẩm khác"
          >
            <RotateCcw size={14} /> Làm sản phẩm mới
          </button>
          <span className="hint pv-status">
            {props.busy ??
              (ready
                ? "Video dọc 9:16, thay video đang làm (Ctrl+Z để lấy lại)."
                : check.problems.length
                  ? "Sửa chỗ báo đỏ ở mục Lời đọc rồi tạo video."
                  : "Cần ít nhất 1 ảnh và tên sản phẩm.")}
          </span>
          <button
            className="primary"
            disabled={!ready || !!props.busy || boarding || (useVoice && !voiceOk)}
            onClick={() => {
              // On the desktop, the storyboard comes first, for the owner to check.
              if (helpersAvailable() && !boardFresh) return void makeBoard();
              props.onMake({
                info,
                lines: sent,
                photos,
                cutout,
                scenes: photos.map(isScene),
                voice: useVoice ? voice : null,
                clips: photos.map((f) => clipOf(f)?.clip ?? null),
                ...(boardFresh ? { board: board!.board } : {}),
                ...(music ? { music } : {}),
              });
            }}
          >
            <Sparkles size={16} /> {boarding ? "Claude đang phân cảnh…" : helpersAvailable() && !boardFresh ? "Phân cảnh trước" : "Ráp video"}
          </button>
        </footer>
      </div>
    </div>
  );
}
