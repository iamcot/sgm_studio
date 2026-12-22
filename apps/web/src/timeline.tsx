// The timeline under the preview in Video mode: the main track of clips, a row for each layer
// showing when it appears, the ruler and the playhead. Every change is a core command, so it
// can be undone; a whole drag is one undo step.
import { useEffect, useRef, useState } from "react";
import { Minus, Pause, Play, Plus, Scissors, Trash, Film, Blend, AudioLines } from "lucide-react";
import type { Command, Layer, SgmDocument } from "./types";
import { clipLen, clipStarts, formatTime, timelineMs, type VideoMedia } from "./video";

const MIN_MS = 100;

type Drag =
  | { kind: "clip"; id: string; x0: number; moved: boolean }
  | { kind: "clip-in" | "clip-out"; id: string; x0: number; in0: number; out0: number; key: string }
  | { kind: "layer" | "layer-start" | "layer-end"; id: string; x0: number; start0: number; end0: number; key: string }
  | { kind: "audio" | "audio-in" | "audio-out"; id: string; x0: number; start0: number; in0: number; out0: number; key: string }
  | { kind: "cap" | "cap-start" | "cap-end"; id: string; x0: number; start0: number; end0: number; key: string; moved?: boolean }
  | { kind: "cap-select"; x0: number; from: number; to: number; additive: boolean; base: string[] }
  | { kind: "seek" };

const KIND_LABEL: Record<Layer["type"], string> = { text: "Chữ", image: "Ảnh", shape: "Hình", vector: "Sticker" };

export function Timeline({
  doc,
  media,
  time,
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
  busy,
  onDelete,
  run,
  runMerging,
  endMerge,
}: {
  doc: SgmDocument;
  media: Record<string, VideoMedia>;
  time: number;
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
  busy?: boolean;
  onDelete: () => void;
  run: (c: Command) => unknown;
  runMerging: (c: Command, key: string) => unknown;
  endMerge: () => void;
}) {
  const clips = doc.clips ?? [];
  const total = timelineMs(doc);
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
  const onMove = (e: React.PointerEvent) => {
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
      if (drag.kind === "layer") {
        const shift = Math.max(-s, dms);
        s += shift;
        en += shift;
      } else if (drag.kind === "layer-start") s = Math.min(Math.max(0, s + dms), en - MIN_MS);
      else en = Math.max(s + MIN_MS, en + dms);
      runMerging({ op: "update_layer", id: drag.id, patch: { time: { start_ms: s, end_ms: en } } }, drag.key);
    } else if (drag.kind === "audio") {
      runMerging({ op: "update_audio", id: drag.id, start_ms: Math.max(0, drag.start0 + dms) }, drag.key);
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
      if (drag.kind === "cap") {
        const shift = Math.max(-s, dms);
        s += shift;
        en += shift;
      } else if (drag.kind === "cap-start") s = Math.min(Math.max(0, s + dms), en - MIN_MS);
      else en = Math.max(s + MIN_MS, en + dms);
      runMerging({ op: "update_caption", id: drag.id, start_ms: s, end_ms: en }, drag.key);
    }
  };
  const onUp = () => {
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

  return (
    <div className="timeline" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className="tl-bar">
        <button className="icon play" title={playing ? "Dừng (Space)" : "Phát (Space)"} onClick={onPlayPause} disabled={!total}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <span className="tl-time">
          <b>{formatTime(time)}</b> / {formatTime(total)}
        </span>
        <span className="sep" />
        <button className="ghost" onClick={onAddVideo} disabled={busy} title="Thêm video hoặc ảnh vào cuối">
          <Plus size={16} /> Thêm video
        </button>
        <button className="ghost" onClick={onSplit} disabled={!clips.length} title="Tách đoạn tại vị trí đang xem (S)">
          <Scissors size={16} /> Tách
        </button>
        <button className="ghost" onClick={onDelete} disabled={!selectedClip} title="Xóa đoạn đang chọn (Delete)">
          <Trash size={16} /> Xóa đoạn
        </button>
        <button className="ghost" onClick={onCutQuiet} disabled={!clips.length || busy} title="Bỏ những chỗ không ai nói gì">
          <AudioLines size={16} /> Cắt khoảng lặng
        </button>
        <span className="spacer" />
        <button className="icon" title="Thu nhỏ dòng thời gian" onClick={() => (setUserZoom(true), setPps(Math.max(8, k / 1.5)))}>
          <Minus size={16} />
        </button>
        <button className="icon" title="Phóng to dòng thời gian" onClick={() => (setUserZoom(true), setPps(Math.min(400, k * 1.5)))}>
          <Plus size={16} />
        </button>
      </div>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-inner" style={{ width }}>
          <div className="tl-ruler" onPointerDown={begin({ kind: "seek" })}>
            {ticks.map((s) => (
              <span key={s} className="tick" style={{ left: px(s * 1000) }}>
                {s % 60 === 0 && s ? `${s / 60}p` : `${s % 60}s`}
              </span>
            ))}
          </div>
          <div className="tl-row main" onPointerDown={begin({ kind: "seek" })}>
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
                  className={`tl-clip ${selectedClip === c.id ? "active" : ""} ${dragging ? "dragging" : ""}`}
                  style={{
                    left: px(starts[i]),
                    width: Math.max(4, px(clipLen(c))),
                    backgroundImage: m?.thumb && !m.strip?.length ? `url(${m.thumb})` : undefined,
                    transform: dragging ? `translateX(${dx}px)` : undefined,
                  }}
                  title={m?.name}
                  onPointerDown={(e) => {
                    onSelectClip(c.id);
                    begin({ kind: "clip", id: c.id, x0: e.clientX, moved: false })(e);
                  }}
                >
                  {m?.strip?.length ? <Filmstrip media={m} inMs={c.in_ms} speed={c.speed ?? 1} width={px(clipLen(c))} pxPerSec={k} /> : null}
                  <span className="tl-clip-label">
                    {m ? "" : "Thiếu tệp · "}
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
            <div className="tl-row music" onPointerDown={begin({ kind: "seek" })}>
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
                    className={`tl-music ${selectedAudio === a.id ? "active" : ""}`}
                    style={{ left: px(a.start_ms), width: Math.max(6, px(len)) }}
                    title={m?.name}
                    onPointerDown={grab("audio")}
                  >
                    <span className="tl-wave">
                      {Array.from({ length: bars }, (_, i) => {
                        const p = shown[Math.floor((i / bars) * shown.length)] ?? 0;
                        return <i key={i} style={{ height: `${Math.max(8, p * 100)}%` }} />;
                      })}
                    </span>
                    <span className="tl-layer-label">
                      <AudioLines size={11} /> {m?.name ?? "Thiếu tệp nhạc"}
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
              className="tl-row captions"
              onPointerDown={(e) => {
                const at = msAt(e.clientX);
                begin({ kind: "cap-select", x0: e.clientX, from: at, to: at, additive: e.shiftKey, base: selectedCaptions })(e);
              }}
            >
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
              <div key={l.id} className="tl-row" onPointerDown={begin({ kind: "seek" })}>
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
          <div className="tl-playhead" style={{ left: px(time) }} />
        </div>
      </div>
    </div>
  );
}

/** Pictures from along the clip, each one taken near the moment it sits over. */
function Filmstrip({ media, inMs, speed, width, pxPerSec }: { media: VideoMedia; inMs: number; speed: number; width: number; pxPerSec: number }) {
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
