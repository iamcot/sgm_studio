// The timeline under the preview in Video mode: the main track of clips, a row for each layer
// showing when it appears, the ruler and the playhead. Every change is a core command, so it
// can be undone; a whole drag is one undo step.
import { memo, useEffect, useRef, useState } from "react";
import { Minus, Pause, Play, Plus, Scissors, Trash, Film, Blend, AudioLines, Mic, ArrowLeftToLine, ArrowRightToLine, Keyboard, Eye, EyeOff, Volume2, VolumeX, Magnet } from "lucide-react";
import type { Command, Layer, SgmDocument, Track } from "./types";
import { clipLen, clipStarts, formatTime, isHidden, timelineMs, type VideoMedia } from "./video";
import { isEmptyScene } from "./videoTemplates";

const MIN_MS = 100;

type Drag =
  | { kind: "clip"; id: string; x0: number; moved: boolean }
  | { kind: "clip-in" | "clip-out"; id: string; x0: number; in0: number; out0: number; key: string }
  | { kind: "layer" | "layer-start" | "layer-end"; id: string; x0: number; start0: number; end0: number; key: string }
  | { kind: "audio" | "audio-in" | "audio-out"; id: string; x0: number; start0: number; in0: number; out0: number; key: string }
  | { kind: "cap" | "cap-start" | "cap-end"; id: string; x0: number; start0: number; end0: number; key: string; moved?: boolean }
  | { kind: "cap-select"; x0: number; from: number; to: number; additive: boolean; base: string[] }
  | { kind: "seek" };

/** Every shortcut of the video editor, shown in the Phím tắt panel. */
const SHORTCUTS: [string[], string][] = [
  [["Space"], "Phát, dừng"],
  [["←", "→"], "Lùi, tới một khung hình"],
  [["Shift", "← →"], "Lùi, tới 1 giây"],
  [["↑", "↓"], "Về chỗ nối trước, tới chỗ nối sau"],
  [["Home", "End"], "Về đầu, tới cuối video"],
  [["S"], "Tách đoạn tại vạch xem (cũng là Ctrl+B)"],
  [["Q"], "Bỏ phần của đoạn trước vạch xem"],
  [["W"], "Bỏ phần của đoạn sau vạch xem"],
  [["Del"], "Xóa đoạn, nhạc, dòng phụ đề hay layer đang chọn"],
  [["Ctrl", "D"], "Nhân đôi đoạn hoặc layer đang chọn"],
  [["Ctrl", "Z"], "Hoàn tác (Ctrl+Y hoặc Ctrl+Shift+Z để làm lại)"],
  [["=", "-"], "Phóng to, thu nhỏ dòng thời gian (hoặc Ctrl + lăn chuột)"],
  [["Shift", "kéo"], "Chọn thêm dòng phụ đề"],
  [["N"], "Bật, tắt nam châm: kéo gần mép đoạn khác là hít khít vào"],
  [["?"], "Mở, đóng bảng này"],
];

const KIND_LABEL: Record<Layer["type"], string> = { text: "Chữ", image: "Ảnh", shape: "Hình", vector: "Sticker" };

export function Timeline({
  doc,
  media,
  time,
  getTime,
  playing,
  selectedClip,
  selectedAudio,
  selectedLayers,
  onSeek,
  onPlayPause,
  onSelectClip,
  onSelectAudio,
  onSelectCaption,
  selectedCaptions,
  onSelectCaptions,
  onSelectLayer,
  onAddVideo,
  onSplit,
  onCutQuiet,
  onTrim,
  shortcutsOpen,
  onToggleShortcuts,
  busy,
  onDelete,
  run,
  runMerging,
  endMerge,
}: {
  doc: SgmDocument;
  media: Record<string, VideoMedia>;
  time: number;
  /** The player's time right now; while playing, the playhead follows it every frame. */
  getTime?: () => number;
  playing: boolean;
  selectedClip: string | null;
  selectedAudio: string | null;
  selectedLayers: string[];
  onSeek: (t: number) => void;
  onPlayPause: () => void;
  onSelectClip: (id: string | null) => void;
  onSelectAudio: (id: string) => void;
  onSelectCaption: (id: string) => void;
  selectedCaptions: string[];
  onSelectCaptions: (ids: string[]) => void;
  onSelectLayer: (id: string) => void;
  onAddVideo: () => void;
  onSplit: () => void;
  /** Cuts the quiet stretches out of the whole video. */
  onCutQuiet: () => void;
  /** Q and W: drops the part of the clip under the playhead before or after it. */
  onTrim: (side: "before" | "after") => void;
  shortcutsOpen: boolean;
  onToggleShortcuts: () => void;
  busy?: boolean;
  onDelete: () => void;
  run: (c: Command) => unknown;
  runMerging: (c: Command, key: string) => unknown;
  endMerge: () => void;
}) {
  const clips = doc.clips ?? [];
  const total = timelineMs(doc);
  const toggleTrack = (track: Track) => run({ op: "set_track_hidden", track, hidden: !isHidden(doc, track) });
  const starts = clipStarts(clips);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Pixels per second. Until the user zooms, the whole video fits the visible width.
  const [pps, setPps] = useState(0);
  const [userZoom, setUserZoom] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dx, setDx] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (userZoom || !total || !el) return;
    const fit = () => setPps(Math.max(8, Math.min(200, (el.clientWidth - 80) / (total / 1000))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [total, userZoom]);
  const k = pps || 60;
  const px = (ms: number) => (ms / 1000) * k;
  // Beats of the music on the timeline, for the markers and for snapping (within 8 pixels).
  const beatTimes = (doc.audio ?? []).flatMap((a) =>
    (media[a.asset]?.beats ?? []).filter((b) => b >= a.in_ms && b < a.out_ms).map((b) => a.start_ms + b - a.in_ms),
  );
  // The magnet: an edge dragged within 8 pixels of another edge (a scene cut, a layer, a sound,
  // a subtitle, the playhead) or a beat lands right on it, and a line shows where.
  const [magnet, setMagnet] = useState(() => localStorage.getItem("sgm-magnet") !== "0");
  const [guide, setGuide] = useState<number | null>(null);
  const toggleMagnet = () =>
    setMagnet((m) => {
      localStorage.setItem("sgm-magnet", m ? "0" : "1");
      return !m;
    });
  const points = (skip: string): number[] => {
    if (!magnet) return beatTimes;
    const out = [0, ...beatTimes];
    starts.forEach((st, i) => out.push(st, st + clipLen(clips[i])));
    for (const l of doc.layers) if (l.time && `layer:${l.id}` !== skip) out.push(l.time.start_ms, l.time.end_ms);
    for (const a of doc.audio ?? []) if (`audio:${a.id}` !== skip) out.push(a.start_ms, a.start_ms + a.out_ms - a.in_ms);
    for (const c of doc.captions ?? []) if (`cap:${c.id}` !== skip) out.push(c.start_ms, c.end_ms);
    out.push(getTime ? getTime() : time);
    return out;
  };
  const near = (t: number, pts: number[]) => {
    let best = t;
    let gap = (8 / k) * 1000;
    let hit = false;
    for (const p of pts) {
      const d = Math.abs(p - t);
      if (d < gap) {
        gap = d;
        best = p;
        hit = true;
      }
    }
    return { t: best, hit };
  };
  /** One edge: where it lands, and the guide line when it snapped. */
  const snapEdge = (t: number, skip: string) => {
    const r = near(t, points(skip));
    setGuide(r.hit ? r.t : null);
    return r.t;
  };
  /** A whole block moved by `shift`: whichever of its two edges is nearer another edge snaps. */
  const snapMove = (s: number, en: number, shift: number, skip: string) => {
    const pts = points(skip);
    const a = near(s + shift, pts);
    const b = near(en + shift, pts);
    if (a.hit && (!b.hit || Math.abs(a.t - (s + shift)) <= Math.abs(b.t - (en + shift)))) {
      setGuide(a.t);
      return a.t - s;
    }
    if (b.hit) {
      setGuide(b.t);
      return b.t - en;
    }
    setGuide(null);
    return shift;
  };
  const zoomIn = () => (setUserZoom(true), setPps(Math.min(400, k * 1.5)));
  const zoomOut = () => (setUserZoom(true), setPps(Math.max(8, k / 1.5)));
  // = and - zoom the timeline, as in other video editors.
  const zoomKeys = useRef({ zoomIn, zoomOut, toggleMagnet });
  zoomKeys.current = { zoomIn, zoomOut, toggleMagnet };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "=" || e.key === "+") zoomKeys.current.zoomIn();
      else if (e.key === "-" || e.key === "_") zoomKeys.current.zoomOut();
      else if (e.key === "n" || e.key === "N") zoomKeys.current.toggleMagnet();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Ctrl + wheel (or a trackpad pinch) over the timeline zooms it instead of the page.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) zoomKeys.current.zoomIn();
      else zoomKeys.current.zoomOut();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // While playing, the playhead and clock move every screen frame without redrawing the timeline,
  // and the view turns the page when the playhead reaches its right edge.
  const headRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLElement>(null);
  const kRef = useRef(k);
  kRef.current = k;
  useEffect(() => {
    if (!playing || !getTime) return;
    let req = 0;
    let shown = "";
    const step = () => {
      const t = getTime();
      const x = (t / 1000) * kRef.current;
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`;
      const text = formatTime(t);
      // Change React's own text node, so React keeps track of it.
      const node = clockRef.current?.firstChild;
      if (node && text !== shown) node.nodeValue = shown = text;
      const el = scrollRef.current;
      if (el && (x + 16 > el.scrollLeft + el.clientWidth - 24 || x + 16 < el.scrollLeft)) el.scrollLeft = Math.max(0, x - 24);
      req = requestAnimationFrame(step);
    };
    req = requestAnimationFrame(step);
    return () => cancelAnimationFrame(req);
  }, [playing, getTime]);
  const msAt = (clientX: number) => {
    const r = scrollRef.current!.getBoundingClientRect();
    return Math.max(0, ((clientX - r.left + scrollRef.current!.scrollLeft - 16) / k) * 1000);
  };

  const begin = (d: Drag) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag(d);
    setDx(0);
    if (d.kind === "seek") onSeek(Math.min(total, msAt(e.clientX)));
  };
  // Pointer moves are handled once per screen frame, so dragging never queues up work.
  const pending = useRef<{ clientX: number } | null>(null);
  const frameReq = useRef(0);
  const moveRef = useRef<(e: { clientX: number }) => void>(() => {});
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    pending.current = { clientX: e.clientX };
    if (!frameReq.current) {
      frameReq.current = requestAnimationFrame(() => {
        frameReq.current = 0;
        if (pending.current) moveRef.current(pending.current);
        pending.current = null;
      });
    }
  };
  const flushMove = () => {
    if (frameReq.current) cancelAnimationFrame(frameReq.current);
    frameReq.current = 0;
    if (pending.current) moveRef.current(pending.current);
    pending.current = null;
  };
  moveRef.current = (e: { clientX: number }) => {
    if (!drag) return;
    if (drag.kind === "seek") return onSeek(Math.min(total, msAt(e.clientX)));
    if (drag.kind === "cap-select") {
      // Every line the box touches is selected, together with what was selected before a Shift drag.
      const to = msAt(e.clientX);
      const [a, b] = drag.from < to ? [drag.from, to] : [to, drag.from];
      const hit = (doc.captions ?? []).filter((c) => c.end_ms > a && c.start_ms < b).map((c) => c.id);
      setDrag({ ...drag, to });
      onSelectCaptions(drag.additive ? [...new Set([...drag.base, ...hit])] : hit);
      return;
    }
    const moved = e.clientX - drag.x0;
    setDx(moved);
    const dms = Math.round((moved / k) * 1000);
    if (drag.kind === "clip") {
      if (Math.abs(moved) > 4 && !drag.moved) setDrag({ ...drag, moved: true });
    } else if (drag.kind === "clip-in") {
      // A faster clip uses more of its file for the same stretch of timeline.
      const sp = clips.find((x) => x.id === drag.id)?.speed ?? 1;
      const in_ms = Math.min(Math.max(0, drag.in0 + Math.round(dms * sp)), drag.out0 - MIN_MS * Math.max(1, sp));
      runMerging({ op: "update_clip", id: drag.id, in_ms }, drag.key);
    } else if (drag.kind === "clip-out") {
      const c = clips.find((x) => x.id === drag.id);
      const max = media[c?.asset ?? ""]?.duration_ms ?? drag.out0;
      const sp = c?.speed ?? 1;
      const out_ms = Math.max(Math.min(max, drag.out0 + Math.round(dms * sp)), drag.in0 + MIN_MS * Math.max(1, sp));
      runMerging({ op: "update_clip", id: drag.id, out_ms }, drag.key);
    } else if (drag.kind === "layer" || drag.kind === "layer-start" || drag.kind === "layer-end") {
      let { start0: s, end0: en } = drag;
      const skip = `layer:${drag.id}`;
      if (drag.kind === "layer") {
        const shift = Math.max(-s, snapMove(s, en, Math.max(-s, dms), skip));
        s += shift;
        en += shift;
      } else if (drag.kind === "layer-start") s = Math.min(Math.max(0, snapEdge(s + dms, skip)), en - MIN_MS);
      else en = Math.max(s + MIN_MS, snapEdge(en + dms, skip));
      runMerging({ op: "update_layer", id: drag.id, patch: { time: { start_ms: s, end_ms: en } } }, drag.key);
    } else if (drag.kind === "audio") {
      const a = (doc.audio ?? []).find((x) => x.id === drag.id);
      const len = a ? a.out_ms - a.in_ms : 0;
      const shift = snapMove(drag.start0, drag.start0 + len, Math.max(-drag.start0, dms), `audio:${drag.id}`);
      runMerging({ op: "update_audio", id: drag.id, start_ms: Math.max(0, drag.start0 + shift) }, drag.key);
    } else if (drag.kind === "audio-in") {
      // Trimming the start keeps the rest of the song where it was.
      const d = Math.min(Math.max(-Math.min(drag.in0, drag.start0), dms), drag.out0 - drag.in0 - MIN_MS);
      runMerging({ op: "update_audio", id: drag.id, in_ms: drag.in0 + d, start_ms: drag.start0 + d }, drag.key);
    } else if (drag.kind === "audio-out") {
      const a = (doc.audio ?? []).find((x) => x.id === drag.id);
      const max = media[a?.asset ?? ""]?.duration_ms ?? drag.out0;
      const out_ms = Math.max(Math.min(max, drag.out0 + dms), drag.in0 + MIN_MS);
      const fades = (a?.fade_in_ms ?? 0) + (a?.fade_out_ms ?? 0);
      const len = out_ms - drag.in0;
      // Shorten the fades with the song, so the trim is never refused.
      const shrink = fades > len ? len / fades : 1;
      runMerging(
        {
          op: "update_audio",
          id: drag.id,
          out_ms,
          ...(shrink < 1 ? { fade_in_ms: Math.floor((a?.fade_in_ms ?? 0) * shrink), fade_out_ms: Math.floor((a?.fade_out_ms ?? 0) * shrink) } : {}),
        },
        drag.key,
      );
    } else if (drag.kind === "cap" || drag.kind === "cap-start" || drag.kind === "cap-end") {
      if (drag.kind === "cap" && !drag.moved) {
        if (Math.abs(moved) <= 4) return;
        setDrag({ ...drag, moved: true });
      }
      let { start0: s, end0: en } = drag;
      const skip = `cap:${drag.id}`;
      if (drag.kind === "cap") {
        const shift = Math.max(-s, snapMove(s, en, Math.max(-s, dms), skip));
        s += shift;
        en += shift;
      } else if (drag.kind === "cap-start") s = Math.min(Math.max(0, snapEdge(s + dms, skip)), en - MIN_MS);
      else en = Math.max(s + MIN_MS, snapEdge(en + dms, skip));
      runMerging({ op: "update_caption", id: drag.id, start_ms: s, end_ms: en }, drag.key);
    }
  };
  const onUp = () => {
    flushMove();
    setGuide(null);
    if (drag?.kind === "cap-select") {
      // A click without a drag moves the playhead, as on the other rows.
      if (Math.abs(drag.to - drag.from) < (4 / k) * 1000) {
        onSeek(Math.min(total, drag.from));
        if (!drag.additive) onSelectCaptions([]);
      }
      setDrag(null);
      setDx(0);
      return;
    }
    if (drag?.kind === "clip" && drag.moved) {
      // Drop the clip where its middle landed.
      const i = clips.findIndex((c) => c.id === drag.id);
      const c = clips[i];
      const mid = starts[i] + (dx / k) * 1000 + clipLen(c) / 2;
      const index = clips.filter((o, j) => j !== i && starts[j] + clipLen(o) / 2 < mid).length;
      if (index !== i) run({ op: "move_clip", id: c.id, index });
    } else if (drag && drag.kind !== "seek" && drag.kind !== "clip") {
      endMerge();
    }
    setDrag(null);
    setDx(0);
  };

  // Ruler ticks: every second, labelled every 1, 2, 5 or 10 s depending on zoom.
  const every = k > 80 ? 1 : k > 40 ? 2 : k > 16 ? 5 : 10;
  const ticks: number[] = [];
  for (let s = 0; s <= Math.ceil(total / 1000) + 1; s += every) ticks.push(s);
  const width = Math.max(px(total) + 120, 400);
  const layers = [...doc.layers].reverse();
  // Sounds that overlap (music under a voice-over) sit on separate lanes of the sound row.
  const lanes = (() => {
    const of: Record<string, number> = {};
    const ends: number[] = [];
    for (const a of [...(doc.audio ?? [])].sort((x, y) => x.start_ms - y.start_ms)) {
      let lane = ends.findIndex((e) => e <= a.start_ms);
      if (lane < 0) lane = ends.length;
      ends[lane] = a.start_ms + a.out_ms - a.in_ms;
      of[a.id] = lane;
    }
    return { of, count: Math.max(1, ends.length) };
  })();

  return (
    <div className="timeline" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className="tl-bar">
        <button className="icon play" title={playing ? "Dừng (Space)" : "Phát (Space)"} onClick={onPlayPause} disabled={!total}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <span className="tl-time">
          <b ref={clockRef}>{formatTime(time)}</b> / {formatTime(total)}
        </span>
        <span className="sep" />
        <div className="tl-tools">
        <button className="ghost" onClick={onAddVideo} disabled={busy} title="Thêm video hoặc ảnh vào cuối">
          <Plus size={16} /> <span className="lbl">Thêm</span>
        </button>
        <button className="ghost" onClick={onSplit} disabled={!clips.length} title="Tách đoạn tại vạch xem (S hoặc Ctrl+B)">
          <Scissors size={16} /> <span className="lbl">Tách</span> <kbd>S</kbd>
        </button>
        <button className="ghost" onClick={() => onTrim("before")} disabled={!clips.length} title="Bỏ phần của đoạn nằm trước vạch xem (Q)">
          <ArrowLeftToLine size={16} /> <span className="lbl">Bỏ trước</span> <kbd>Q</kbd>
        </button>
        <button className="ghost" onClick={() => onTrim("after")} disabled={!clips.length} title="Bỏ phần của đoạn nằm sau vạch xem (W)">
          <ArrowRightToLine size={16} /> <span className="lbl">Bỏ sau</span> <kbd>W</kbd>
        </button>
        <button className="ghost" onClick={onDelete} disabled={!selectedClip} title="Xóa đoạn đang chọn (Delete)">
          <Trash size={16} /> <span className="lbl">Xóa</span> <kbd>Del</kbd>
        </button>
        <button className="ghost" onClick={onCutQuiet} disabled={!clips.length || busy} title="Bỏ những chỗ không ai nói gì">
          <AudioLines size={16} /> Cắt khoảng lặng
        </button>
        </div>
        <button
          className={`icon ${magnet ? "active" : ""}`}
          title={magnet ? "Nam châm đang bật: kéo gần mép đoạn khác là hít khít vào (N để tắt)" : "Nam châm đang tắt (N để bật)"}
          onClick={toggleMagnet}
        >
          <Magnet size={16} />
        </button>
        <button className={`icon ${shortcutsOpen ? "active" : ""}`} title="Phím tắt (?)" onClick={onToggleShortcuts}>
          <Keyboard size={16} />
        </button>
        <button className="icon" title="Thu nhỏ dòng thời gian (-)" onClick={zoomOut}>
          <Minus size={16} />
        </button>
        <button className="icon" title="Phóng to dòng thời gian (=)" onClick={zoomIn}>
          <Plus size={16} />
        </button>
      </div>
      {shortcutsOpen && (
        <div className="shortcuts" role="dialog" aria-label="Phím tắt">
          <h4>Phím tắt</h4>
          <dl>
            {SHORTCUTS.map(([keys, what]) => (
              <div key={what}>
                <dt>
                  {keys.map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-inner" style={{ width }}>
          <div className="tl-ruler" onPointerDown={begin({ kind: "seek" })}>
            {ticks.map((s) => (
              <span key={s} className="tick" style={{ left: px(s * 1000) }}>
                {s % 60 === 0 && s ? `${s / 60}p` : `${s % 60}s`}
              </span>
            ))}
          </div>
          <div className={`tl-row main ${isHidden(doc, "video") ? "row-off" : ""}`} onPointerDown={begin({ kind: "seek" })}>
            {clips.length > 0 && (
              <div className="tl-switches">
                <RowSwitch on={!isHidden(doc, "video")} kind="eye" label="hình video" onToggle={() => toggleTrack("video")} />
                <RowSwitch on={!isHidden(doc, "video_sound")} kind="sound" label="tiếng của video" onToggle={() => toggleTrack("video_sound")} />
              </div>
            )}
            {!clips.length && (
              <button className="tl-empty" onPointerDown={(e) => e.stopPropagation()} onClick={onAddVideo}>
                <Film size={16} /> Thêm video để bắt đầu
              </button>
            )}
            {clips.map((c, i) => {
              const m = media[c.asset];
              const dragging = drag?.kind === "clip" && drag.id === c.id && drag.moved;
              return (
                <div
                  key={c.id}
                  className={`tl-clip ${!m && isEmptyScene(c.asset) ? "scene" : ""} ${selectedClip === c.id ? "active" : ""} ${dragging ? "dragging" : ""}`}
                  style={{
                    left: px(starts[i]),
                    width: Math.max(4, px(clipLen(c))),
                    backgroundImage: m?.thumb && !m.strip?.length ? `url(${m.thumb})` : undefined,
                    transform: dragging ? `translateX(${dx}px)` : undefined,
                  }}
                  title={m?.name ?? (isEmptyScene(c.asset) ? "Cảnh trống: bấm rồi thêm video hoặc ảnh" : undefined)}
                  onPointerDown={(e) => {
                    onSelectClip(c.id);
                    begin({ kind: "clip", id: c.id, x0: e.clientX, moved: false })(e);
                  }}
                >
                  {m?.strip?.length ? <Filmstrip media={m} inMs={c.in_ms} speed={c.speed ?? 1} width={px(clipLen(c))} pxPerSec={k} /> : null}
                  <span className="tl-clip-label">
                    {m ? "" : isEmptyScene(c.asset) ? `Cảnh ${i + 1} trống · ` : "Thiếu tệp · "}
                    {formatTime(clipLen(c))}
                    {(c.speed ?? 1) !== 1 ? ` · ${c.speed}×` : ""}
                  </span>
                  <span
                    className="tl-edge left"
                    onPointerDown={(e) => {
                      onSelectClip(c.id);
                      begin({ kind: "clip-in", id: c.id, x0: e.clientX, in0: c.in_ms, out0: c.out_ms, key: `trim:${c.id}:${Date.now()}` })(e);
                    }}
                  />
                  <span
                    className="tl-edge right"
                    onPointerDown={(e) => {
                      onSelectClip(c.id);
                      begin({ kind: "clip-out", id: c.id, x0: e.clientX, in0: c.in_ms, out0: c.out_ms, key: `trim:${c.id}:${Date.now()}` })(e);
                    }}
                  />
                </div>
              );
            })}
            {clips.map((c, i) =>
              i === 0 ? null : (
                <button
                  key={`cut-${c.id}`}
                  className={`tl-cut ${c.transition ? "on" : ""}`}
                  style={{ left: px(starts[i]) }}
                  title={c.transition ? "Chuyển cảnh: bấm để sửa" : "Thêm chuyển cảnh"}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    if (!c.transition) run({ op: "update_clip", id: c.id, transition: { kind: "fade", duration_ms: 600 } });
                    onSelectClip(c.id);
                  }}
                >
                  <Blend />
                </button>
              ),
            )}
          </div>
          {(doc.audio ?? []).length > 0 && (
            <div
              className={`tl-row music ${isHidden(doc, "audio") ? "row-off" : ""}`}
              style={{ height: lanes.count * 30 }}
              onPointerDown={begin({ kind: "seek" })}
            >
              <div className="tl-switches">
                <RowSwitch on={!isHidden(doc, "audio")} kind="sound" label="nhạc và giọng đọc" onToggle={() => toggleTrack("audio")} />
              </div>
              {(doc.audio ?? []).map((a) => {
                const m = media[a.asset];
                const len = a.out_ms - a.in_ms;
                const grab = (kind: "audio" | "audio-in" | "audio-out") => (e: React.PointerEvent) => {
                  onSelectAudio(a.id);
                  begin({ kind, id: a.id, x0: e.clientX, start0: a.start_ms, in0: a.in_ms, out0: a.out_ms, key: `music:${a.id}:${Date.now()}` })(e);
                };
                // The part of the song's loudness outline that is used.
                const peaks = m?.peaks ?? [];
                const from = m ? Math.floor((a.in_ms / m.duration_ms) * peaks.length) : 0;
                const to = m ? Math.ceil((a.out_ms / m.duration_ms) * peaks.length) : 0;
                const shown = peaks.slice(from, to);
                const bars = Math.max(1, Math.min(shown.length, Math.floor(px(len) / 3)));
                return (
                  <div
                    key={a.id}
                    className={`tl-music ${m?.id.startsWith("voice-") ? "voice" : ""} ${selectedAudio === a.id ? "active" : ""}`}
                    style={{ left: px(a.start_ms), width: Math.max(6, px(len)), top: lanes.of[a.id] * 30, bottom: "auto", height: 28 }}
                    title={m?.name}
                    onPointerDown={grab("audio")}
                  >
                    <span className="tl-wave">
                      {Array.from({ length: bars }, (_, i) => {
                        const p = shown[Math.floor((i / bars) * shown.length)] ?? 0;
                        return <i key={i} style={{ height: `${Math.max(8, p * 100)}%` }} />;
                      })}
                    </span>
                    {(m?.beats ?? [])
                      .filter((b) => b >= a.in_ms && b < a.out_ms)
                      .map((b) => (
                        <i key={b} className="tl-beat" style={{ left: px(b - a.in_ms) }} />
                      ))}
                    <span className="tl-layer-label">
                      {m?.id.startsWith("voice-") ? <Mic size={11} /> : <AudioLines size={11} />} {m?.name ?? "Thiếu tệp nhạc"}
                    </span>
                    <span className="tl-edge left" onPointerDown={grab("audio-in")} />
                    <span className="tl-edge right" onPointerDown={grab("audio-out")} />
                  </div>
                );
              })}
            </div>
          )}
          {(doc.captions ?? []).length > 0 && (
            <div
              className={`tl-row captions ${isHidden(doc, "captions") ? "row-off" : ""}`}
              onPointerDown={(e) => {
                const at = msAt(e.clientX);
                begin({ kind: "cap-select", x0: e.clientX, from: at, to: at, additive: e.shiftKey, base: selectedCaptions })(e);
              }}
            >
              <div className="tl-switches">
                <RowSwitch on={!isHidden(doc, "captions")} kind="eye" label="phụ đề" onToggle={() => toggleTrack("captions")} />
              </div>
              {drag?.kind === "cap-select" && (
                <div
                  className="tl-marquee"
                  style={{ left: px(Math.min(drag.from, drag.to)), width: px(Math.abs(drag.to - drag.from)) }}
                />
              )}
              {(doc.captions ?? []).map((c) => {
                const grab = (kind: "cap" | "cap-start" | "cap-end") => (e: React.PointerEvent) => {
                  onSelectCaption(c.id);
                  if (e.shiftKey) {
                    e.stopPropagation();
                    onSelectCaptions(
                      selectedCaptions.includes(c.id) ? selectedCaptions.filter((x) => x !== c.id) : [...selectedCaptions, c.id],
                    );
                    return;
                  }
                  if (!selectedCaptions.includes(c.id)) onSelectCaptions([c.id]);
                  begin({ kind, id: c.id, x0: e.clientX, start0: c.start_ms, end0: c.end_ms, key: `cap:${c.id}:${Date.now()}` })(e);
                };
                return (
                  <div
                    key={c.id}
                    className={`tl-caption ${time >= c.start_ms && time < c.end_ms ? "active" : ""} ${selectedCaptions.includes(c.id) ? "selected" : ""}`}
                    style={{ left: px(c.start_ms), width: Math.max(6, px(c.end_ms - c.start_ms)) }}
                    title={c.text}
                    onPointerDown={grab("cap")}
                  >
                    <span className="tl-layer-label">{c.text.replace(/\n/g, " ")}</span>
                    <span className="tl-edge left" onPointerDown={grab("cap-start")} />
                    <span className="tl-edge right" onPointerDown={grab("cap-end")} />
                  </div>
                );
              })}
            </div>
          )}
          {layers.map((l) => {
            const s = l.time?.start_ms ?? 0;
            const en = l.time?.end_ms ?? Math.max(total, 1000);
            const name = l.name || (l.type === "text" ? l.text.split("\n")[0] : l.id);
            const grab = (kind: "layer" | "layer-start" | "layer-end") => (e: React.PointerEvent) => {
              onSelectLayer(l.id);
              begin({ kind, id: l.id, x0: e.clientX, start0: s, end0: en, key: `time:${l.id}:${Date.now()}` })(e);
            };
            return (
              <div key={l.id} className={`tl-row ${l.visible === false ? "row-off" : ""}`} onPointerDown={begin({ kind: "seek" })}>
                <div className="tl-switches">
                  <RowSwitch
                    on={l.visible !== false}
                    kind="eye"
                    label={name}
                    onToggle={() => run({ op: "update_layer", id: l.id, patch: { visible: l.visible === false } })}
                  />
                </div>
                <div
                  className={`tl-layer kind-${l.type} ${selectedLayers.includes(l.id) ? "active" : ""} ${l.time ? "" : "always"}`}
                  style={{ left: px(s), width: Math.max(6, px(en - s)) }}
                  onPointerDown={grab("layer")}
                  title={l.time ? `${formatTime(s)} đến ${formatTime(en)}` : "Hiện suốt video"}
                >
                  <span className="tl-layer-label">
                    <b>{KIND_LABEL[l.type]}</b> {name}
                  </span>
                  <span className="tl-edge left" onPointerDown={grab("layer-start")} />
                  <span className="tl-edge right" onPointerDown={grab("layer-end")} />
                </div>
              </div>
            );
          })}
          {guide !== null && <div className="tl-guide" style={{ transform: `translateX(${px(guide)}px)` }} />}
          <div className="tl-playhead" ref={headRef} style={{ transform: `translateX(${px(time)}px)` }} />
        </div>
      </div>
    </div>
  );
}

/** Pictures from along the clip, each one taken near the moment it sits over. */
const Filmstrip = memo(FilmstripTiles);
function FilmstripTiles({ media, inMs, speed, width, pxPerSec }: { media: VideoMedia; inMs: number; speed: number; width: number; pxPerSec: number }) {
  const strip = media.strip ?? [];
  const tileW = Math.max(24, Math.round((58 * (media.width || 16)) / (media.height || 9)));
  const count = Math.min(200, Math.ceil(width / tileW));
  const tiles = [];
  for (let i = 0; i < count; i++) {
    const at = inMs + ((i * tileW + tileW / 2) / pxPerSec) * 1000 * speed;
    let best = strip[0];
    for (const f of strip) if (Math.abs(f.t - at) < Math.abs(best.t - at)) best = f;
    tiles.push(<span key={i} className="tl-frame" style={{ left: i * tileW, width: tileW, backgroundImage: `url(${best.src})` }} />);
  }
  return <div className="tl-strip">{tiles}</div>;
}

/** The small switches pinned to the left of a timeline row: show or hide it, sound on or off. */
function RowSwitch({ on, kind, label, onToggle }: { on: boolean; kind: "eye" | "sound"; label: string; onToggle: () => void }) {
  const Icon = kind === "eye" ? (on ? Eye : EyeOff) : on ? Volume2 : VolumeX;
  return (
    <button
      className={`tl-switch ${on ? "" : "off"}`}
      title={`${on ? (kind === "eye" ? "Ẩn" : "Tắt tiếng") : kind === "eye" ? "Hiện" : "Bật tiếng"} ${label}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onToggle}
    >
      <Icon size={13} />
    </button>
  );
}
