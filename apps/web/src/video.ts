// Video mode: loading clips, playing the timeline, and exporting MP4.
//
// The core (sgm-core) owns the timeline: clips, their trims and when each layer shows. This
// file plays it. Preview uses <video> elements, which play smoothly with sound. Export reads
// exact frames with Mediabunny (WebCodecs underneath), draws each frame on a canvas with the
// layers from the Rust renderer on top, and encodes H.264 + AAC in an MP4, so it works the same
// in the browser, in WebView2 on Windows and in WebKit on macOS.
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from "mediabunny";
import { findBeats } from "./beats";
import type { Adjust, AudioItem, Clip, ClipFit, ClipLook, ClipZoom, FollowPoint, SgmDocument, Track, TransitionKind } from "./types";

export type VideoMedia = {
  id: string;
  /** A video or a still photo for the main track, or a sound for the music track. */
  kind?: "video" | "audio" | "image";
  /** A photo, decoded once. */
  bitmap?: ImageBitmap;
  /** Loudness outline of a sound, 0 to 1, for the timeline. */
  peaks?: number[];
  /** Beats of a song in ms from its start, and its tempo, for snapping and text on the beat. */
  beats?: number[];
  bpm?: number;
  /** A sound, decoded once, for the export. */
  sound?: AudioBuffer;
  name: string;
  url: string;
  file: Blob;
  duration_ms: number;
  width: number;
  height: number;
  /** A small picture of the first frame, for the timeline. */
  thumb: string;
  /** Small pictures along the video (source time in ms), so the timeline shows what happens where. */
  strip?: StripFrame[];
  hasAudio: boolean;
};

export type StripFrame = { t: number; src: string };

/**
 * Pictures every few seconds along a video, for the timeline. Made after the video is added so
 * adding stays quick; at most 40 pictures, 48 pixels high.
 */
export async function filmstrip(m: VideoMedia): Promise<StripFrame[]> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return [];
    const first = await track.getFirstTimestamp();
    const secs = m.duration_ms / 1000;
    const count = Math.max(2, Math.min(40, Math.ceil(secs / 2)));
    const times = Array.from({ length: count }, (_, i) => first + (secs * (i + 0.5)) / count);
    const sink = new CanvasSink(track, { height: 48 });
    const c = document.createElement("canvas");
    const out: StripFrame[] = [];
    let i = 0;
    for await (const w of sink.canvasesAtTimestamps(times)) {
      const t = Math.round((times[i++] - first) * 1000);
      if (!w) continue;
      c.width = w.canvas.width;
      c.height = w.canvas.height;
      c.getContext("2d")!.drawImage(w.canvas, 0, 0);
      out.push({ t, src: c.toDataURL("image/jpeg", 0.6) });
    }
    return out;
  } finally {
    input.dispose();
  }
}

/** Reads a video file's length, size and first frame. Throws a message for the user if it can't. */
export async function loadVideo(file: File, id: string): Promise<VideoMedia> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error(`${file.name} không có hình`);
    if (!(await track.canDecode())) throw new Error(`Máy này chưa đọc được kiểu video của ${file.name}`);
    const seconds = await input.computeDuration();
    const sink = new CanvasSink(track, { height: 96 });
    const first = await sink.getCanvas(await track.getFirstTimestamp());
    let thumb = "";
    if (first) {
      const c = document.createElement("canvas");
      c.width = first.canvas.width;
      c.height = first.canvas.height;
      c.getContext("2d")!.drawImage(first.canvas, 0, 0);
      thumb = c.toDataURL("image/jpeg", 0.7);
    }
    return {
      id,
      name: file.name,
      url: URL.createObjectURL(file),
      file,
      duration_ms: Math.floor(seconds * 1000),
      width: track.displayWidth,
      height: track.displayHeight,
      thumb,
      hasAudio: !!(await input.getPrimaryAudioTrack()),
    };
  } finally {
    input.dispose();
  }
}

/**
 * Where the main subject (usually a person) is in a video over time, from the same on-device
 * cut-out model as background removal: the centre of what the model keeps, every second
 * (or less often on long clips), smoothed so the crop glides instead of shaking.
 */
export async function findSubject(
  m: VideoMedia,
  inMs: number,
  outMs: number,
  cutout: (w: number, h: number, rgba: Uint8Array) => Promise<Uint8Array>,
  onProgress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<FollowPoint[]> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error("Máy này chưa đọc được video này");
    const first = await track.getFirstTimestamp();
    const step = Math.max(1000, (outMs - inMs) / 300);
    const times: number[] = [];
    for (let t = inMs + step / 2; t < outMs; t += step) times.push(t);
    if (!times.length) times.push((inMs + outMs) / 2);
    const sink = new CanvasSink(track, { width: 256, height: Math.max(16, Math.round((256 * track.displayHeight) / track.displayWidth)), fit: "fill" });
    const raw: ({ t: number; x: number; y: number } | null)[] = [];
    const c = document.createElement("canvas");
    let n = 0;
    for await (const w of sink.canvasesAtTimestamps(times.map((t) => first + t / 1000))) {
      if (cancelled()) throw new Error("cancelled");
      const t = Math.round(times[n++]);
      onProgress(n, times.length);
      if (!w) {
        raw.push(null);
        continue;
      }
      c.width = w.canvas.width;
      c.height = w.canvas.height;
      const x = c.getContext("2d", { willReadFrequently: true })!;
      x.drawImage(w.canvas, 0, 0);
      const rgba = new Uint8Array(x.getImageData(0, 0, c.width, c.height).data.buffer);
      const out = await cutout(c.width, c.height, rgba);
      // The centre of what the model kept, weighted so faint edges count little.
      let sum = 0;
      let sx = 0;
      let sy = 0;
      for (let y = 0; y < c.height; y++) {
        for (let i = 0; i < c.width; i++) {
          const a = out[(y * c.width + i) * 4 + 3] / 255;
          const k = a * a;
          sum += k;
          sx += k * i;
          sy += k * y;
        }
      }
      raw.push(sum > c.width * c.height * 0.01 ? { t, x: (sx / sum + 0.5) / c.width, y: (sy / sum + 0.5) / c.height } : null);
    }
    // Moments with no clear subject take the nearest one that has one; none at all stays centred.
    const known = raw.filter((p): p is FollowPoint => !!p);
    if (!known.length) return [];
    const filled = raw.map((p, i) => p ?? { ...known.reduce((b, q) => (Math.abs(q.t - times[i]) < Math.abs(b.t - times[i]) ? q : b)), t: Math.round(times[i]) });
    // A moving average over about three seconds, so the crop glides.
    const half = Math.max(1, Math.round(1000 / step));
    return filled.map((p, i) => {
      const from = Math.max(0, i - half);
      const to = Math.min(filled.length - 1, i + half);
      let x = 0;
      let y = 0;
      for (let j = from; j <= to; j++) {
        x += filled[j].x;
        y += filled[j].y;
      }
      const k = to - from + 1;
      return { t: p.t, x: Math.round((x / k) * 1000) / 1000, y: Math.round((y / k) * 1000) / 1000 };
    });
  } finally {
    input.dispose();
  }
}

/** How long a photo can be stretched on the main track. */
export const PHOTO_MAX_MS = 60_000;
/** How long a photo shows when it is added. */
export const PHOTO_MS = 3000;

/** Reads a still photo for the main track. */
export async function loadImage(file: File, id: string): Promise<VideoMedia> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`Máy này chưa đọc được ảnh ${file.name}`);
  }
  const h = 96;
  const w = Math.max(1, Math.round((bitmap.width / bitmap.height) * h));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  return {
    id,
    kind: "image",
    bitmap,
    name: file.name,
    url: URL.createObjectURL(file),
    file,
    duration_ms: PHOTO_MAX_MS,
    width: bitmap.width,
    height: bitmap.height,
    thumb: c.toDataURL("image/jpeg", 0.7),
    strip: [],
    hasAudio: false,
  };
}

/** Reads a sound file (mp3, m4a, wav, ogg…) for the music track. */
export async function loadAudio(file: File, id: string): Promise<VideoMedia> {
  let sound: AudioBuffer;
  try {
    const ctx = new OfflineAudioContext(2, 1, 48000);
    sound = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error(`Máy này chưa đọc được tệp nhạc ${file.name}`);
  }
  const data = sound.getChannelData(0);
  const n = 400;
  const step = Math.max(1, Math.floor(data.length / n));
  const peaks: number[] = [];
  for (let i = 0; i < n && i * step < data.length; i++) {
    let m = 0;
    for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 16) m = Math.max(m, Math.abs(data[j]));
    peaks.push(m);
  }
  const top = Math.max(0.01, ...peaks);
  return {
    id,
    kind: "audio",
    name: file.name,
    url: URL.createObjectURL(file),
    file,
    duration_ms: Math.floor(sound.duration * 1000),
    width: 0,
    height: 0,
    thumb: "",
    hasAudio: true,
    peaks: peaks.map((p) => p / top),
    sound,
    // A recorded voice has no beat to find.
    ...(id.startsWith("voice-") ? {} : songBeats(sound)),
  };
}

/** The beats of a decoded song, read at half rate to keep it quick. */
function songBeats(sound: AudioBuffer): { beats: number[]; bpm: number } {
  const half = (c: Float32Array) => {
    const out = new Float32Array(c.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = (c[2 * i] + c[2 * i + 1]) / 2;
    return out;
  };
  const channels = Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, i) => half(sound.getChannelData(i)));
  return findBeats(channels, sound.sampleRate / 2);
}

/** Same rule as `AudioItem::level_at` in sgm-core. */
/** Whether a whole timeline row is switched off. */
export const isHidden = (doc: SgmDocument, track: Track) => (doc.hidden ?? []).includes(track);

export function audioLevel(a: AudioItem, t: number): number {
  const end = a.start_ms + a.out_ms - a.in_ms;
  if (t < a.start_ms || t >= end) return 0;
  let k = 1;
  if (a.fade_in_ms && t - a.start_ms < a.fade_in_ms) k = Math.min(k, (t - a.start_ms) / a.fade_in_ms);
  if (a.fade_out_ms && end - t < a.fade_out_ms) k = Math.min(k, (end - t) / a.fade_out_ms);
  return k * (a.volume ?? 1);
}

/** The MIME type for a video file name, so a video taken out of a project plays again. */
export function videoType(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return (
    {
      mp4: "video/mp4",
      m4v: "video/mp4",
      mov: "video/quicktime",
      webm: "video/webm",
      mkv: "video/x-matroska",
      mp3: "audio/mpeg",
      m4a: "audio/mp4",
      aac: "audio/aac",
      wav: "audio/wav",
      ogg: "audio/ogg",
      opus: "audio/ogg",
      flac: "audio/flac",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
      avif: "image/avif",
    } as Record<
      string,
      string
    >
  )[ext] ?? "video/mp4";
}

/** Where the timeline is at `t`: same rule as `Document::clip_at` in sgm-core. */
export function clipAt(doc: SgmDocument, t: number): { index: number; start: number; source: number } | null {
  const clips = doc.clips ?? [];
  let start = 0;
  for (let i = 0; i < clips.length; i++) {
    const len = clipLen(clips[i]);
    if (t < start + len || i === clips.length - 1) {
      const into = Math.min(Math.max(0, t - start), len - 1);
      return { index: i, start, source: sourceAt(clips[i], into) };
    }
    start += len;
  }
  return null;
}

export function timelineMs(doc: SgmDocument): number {
  const clips = doc.clips ?? [];
  return clips.length ? clips.reduce((n, c) => n + clipLen(c), 0) : (doc.duration_ms ?? 0);
}

export function clipStarts(clips: Clip[]): number[] {
  let t = 0;
  return clips.map((c) => {
    const s = t;
    t += clipLen(c);
    return s;
  });
}

/** How long a clip plays on the timeline, after its speed: same rule as `Clip::duration_ms`. */
export function clipLen(c: Clip): number {
  const n = c.out_ms - c.in_ms;
  const s = c.speed ?? 1;
  return s === 1 ? n : Math.round(n / s);
}

/** Where in its source a clip is, `into` ms after it starts: same rule as `Clip::source_at`. */
export function sourceAt(c: Clip, into: number): number {
  const s = c.speed ?? 1;
  const v = s === 1 ? into : Math.round(into * s);
  return Math.min(c.in_ms + v, Math.max(c.in_ms, c.out_ms - 1));
}

/** `mm:ss.d` */
export function formatTime(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** Box of a `w`×`h` picture fitted inside `W`×`H` without cropping (or filling it, cut off), centred. */
export function containBox(w: number, h: number, W: number, H: number, fit: ClipFit = "contain") {
  const k = fit === "cover" ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
  const dw = w * k;
  const dh = h * k;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

/** A transition as it plays: same rule as `Document::transition_at_cut` in sgm-core. */
export type TransitionAt = { index: number; kind: TransitionKind; start: number; end: number };

export function transitionAtCut(doc: SgmDocument, index: number, starts = clipStarts(doc.clips ?? [])): TransitionAt | null {
  const clips = doc.clips ?? [];
  if (index < 1 || index >= clips.length) return null;
  const tr = clips[index].transition;
  if (!tr) return null;
  const len = Math.min(tr.duration_ms, clipLen(clips[index]), clipLen(clips[index - 1]));
  const start = starts[index] - Math.floor(len / 2);
  return { index, kind: tr.kind, start, end: start + len };
}

export function transitionAt(doc: SgmDocument, t: number): TransitionAt | null {
  const starts = clipStarts(doc.clips ?? []);
  for (let i = 1; i < (doc.clips ?? []).length; i++) {
    const tr = transitionAtCut(doc, i, starts);
    if (tr && t >= tr.start && t < tr.end) return tr;
  }
  return null;
}

/** Where clip `index` is in its source at timeline moment `t` (may run past its ends in a transition). */
export function sourceTime(doc: SgmDocument, index: number, t: number, starts = clipStarts(doc.clips ?? [])): number {
  const clip = doc.clips![index];
  return Math.max(0, clip.in_ms + (t - starts[index]) * (clip.speed ?? 1));
}

/** `zoom` above 1 draws the picture larger, about its centre (a clip's slow zoom). */
export type Picture = {
  src: CanvasImageSource;
  w: number;
  h: number;
  fit?: ClipFit;
  zoom?: number;
  /** How far the picture is moved, in fractions of the frame (a pan). */
  pan?: [number, number];
  look?: ClipLook;
  /** A cut-out drawn over it, its box in fractions of the frame. */
  over?: { src: CanvasImageSource; x: number; y: number; w: number; h: number };
} | null;

/** The part of a w×h picture a look keeps, and its size once turned. */
export function lookGeometry(w: number, h: number, look?: ClipLook) {
  const c = look?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const sx = c.x * w;
  const sy = c.y * h;
  const sw = Math.max(1, c.w * w);
  const sh = Math.max(1, c.h * h);
  const turned = look?.rotate === 90 || look?.rotate === 270;
  return { sx, sy, sw, sh, ow: turned ? sh : sw, oh: turned ? sw : sh, turned };
}

/** The look at source moment `t` (ms), its crop moved along the follow points: same rule as `ClipLook::crop_at`. */
export function lookAt(look: ClipLook | undefined, t: number): ClipLook | undefined {
  const f = look?.follow;
  if (!look?.crop || !f?.length) return look;
  let x: number;
  let y: number;
  if (t <= f[0].t) ({ x, y } = f[0]);
  else if (t >= f[f.length - 1].t) ({ x, y } = f[f.length - 1]);
  else {
    let i = 1;
    while (f[i].t <= t) i++;
    const a = f[i - 1];
    const b = f[i];
    const k = (t - a.t) / (b.t - a.t);
    x = a.x + (b.x - a.x) * k;
    y = a.y + (b.y - a.y) * k;
  }
  const c = look.crop;
  return {
    ...look,
    crop: { ...c, x: Math.min(Math.max(0, x - c.w / 2), 1 - c.w), y: Math.min(Math.max(0, y - c.h / 2), 1 - c.h) },
  };
}

const plainLook = (l?: ClipLook) => !l || (!l.crop && !l.rotate && !l.flip && !hasAdjust(l.adjust));
const hasAdjust = (a?: Adjust) => !!a && !!(a.brightness || a.contrast || a.saturation || a.warmth);

/**
 * Colour adjustments on straight RGBA, the same sums as `adjust_colors` in sgm-render, so a
 * clip looks the same as a photo with the same filter in Hình mode.
 */
export function adjustPixels(data: Uint8ClampedArray, a: Adjust) {
  const contrast = 1 + (a.contrast ?? 0);
  const saturation = 1 + (a.saturation ?? 0);
  const lift = (a.brightness ?? 0) * 0.35;
  const w = a.warmth ?? 0;
  const add = [lift + w * 0.08 - 0.5, lift + w * 0.02 - 0.5, lift - w * 0.08 - 0.5];
  // Brightness, warmth and contrast act on each colour alone, so they come from tables.
  const lut = add.map((k) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 + k) * contrast + 0.5));
  const [lr, lg, lb] = lut;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = lr[data[i]];
    const g = lg[data[i + 1]];
    const b = lb[data[i + 2]];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // The array rounds and clamps to 0..255 by itself.
    data[i] = (lum + (r - lum) * saturation) * 255;
    data[i + 1] = (lum + (g - lum) * saturation) * 255;
    data[i + 2] = (lum + (b - lum) * saturation) * 255;
  }
}

let scratch: HTMLCanvasElement | null = null;
/** The picture cut, turned, mirrored and coloured as `look` says, `bw`×`bh` pixels. */
function lookCanvas(pic: NonNullable<Picture>, bw: number, bh: number): HTMLCanvasElement {
  const look = pic.look!;
  const g = lookGeometry(pic.w, pic.h, look);
  const c = (scratch ??= document.createElement("canvas"));
  c.width = Math.max(1, Math.min(4096, Math.round(bw)));
  c.height = Math.max(1, Math.min(4096, Math.round(bh)));
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.save();
  x.translate(c.width / 2, c.height / 2);
  if (look.flip) x.scale(-1, 1);
  x.rotate(((look.rotate ?? 0) * Math.PI) / 180);
  const [dw, dh] = g.turned ? [c.height, c.width] : [c.width, c.height];
  x.drawImage(pic.src, g.sx, g.sy, g.sw, g.sh, -dw / 2, -dh / 2, dw, dh);
  x.restore();
  if (hasAdjust(look.adjust)) {
    const img = x.getImageData(0, 0, c.width, c.height);
    adjustPixels(img.data, look.adjust!);
    x.putImageData(img, 0, 0);
  }
  return c;
}

/** How much larger clip `c` (starting at `start` on the timeline) is drawn at `t`: same rule as `ClipZoom::scale_at`. */
export function zoomAt(c: Clip, t: number, start: number): number {
  if (!c.zoom) return 1;
  const p = Math.min(1, Math.max(0, (t - start) / Math.max(1, clipLen(c))));
  return zoomScale(c.zoom, p);
}

const zoomScale = (z: ClipZoom, p: number) => (z === "in" ? 1 + 0.2 * p : z === "out" ? 1.2 - 0.2 * p : 1.15);

/** Where a pan has moved the picture at `p`: same rule as `ClipZoom::offset_at`. */
function zoomOffset(z: ClipZoom | undefined, p: number): [number, number] {
  const e = p * p * (3 - 2 * p);
  const d = 0.065 - 0.13 * e;
  switch (z) {
    case "pan_left":
      return [d, 0];
    case "pan_right":
      return [-d, 0];
    case "pan_up":
      return [0, d];
    case "pan_down":
      return [0, -d];
    default:
      return [0, 0];
  }
}

/**
 * The camera move of clip `c` (starting at `start`) at timeline moment `t`: its zoom, its pan
 * and, with a floating cut-out, where that is drawn (same rule as `ClipFloat::box_at`).
 */
export function motionAt(
  c: Clip,
  t: number,
  start: number,
  cutout?: CanvasImageSource | null,
): { zoom: number; pan: [number, number]; over?: NonNullable<Picture>["over"] } {
  const p = Math.min(1, Math.max(0, (t - start) / Math.max(1, clipLen(c))));
  const zoom = c.zoom ? zoomScale(c.zoom, p) : 1;
  const pan = zoomOffset(c.zoom, p);
  if (!c.float || !cutout) return { zoom, pan };
  const f = c.float;
  const k = 1 + (zoom - 1) * 1.5;
  const bob = Math.sin(((t - start) / 2400) * Math.PI * 2) * 0.012;
  const cx = 0.5 + (f.x + f.w / 2 - 0.5) * k + pan[0] * 1.5;
  const cy = 0.5 + (f.y + f.h / 2 - 0.5) * k + pan[1] * 1.5 + bob;
  const w = f.w * k;
  const h = f.h * k;
  return { zoom, pan, over: { src: cutout, x: cx - w / 2, y: cy - h / 2, w, h } };
}

/** Draws a frame fitted in the W×H box, moved by `dx` and scaled around the centre. */
function drawPicture(ctx: CanvasRenderingContext2D, W: number, H: number, bg: string, pic: Picture, dx = 0, scale = 1) {
  ctx.save();
  ctx.translate(W / 2 + dx, H / 2);
  ctx.scale(scale, scale);
  ctx.translate(-W / 2, -H / 2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  if (pic && pic.w && pic.h) {
    const g = lookGeometry(pic.w, pic.h, pic.look);
    const b = containBox(g.ow, g.oh, W, H, pic.fit);
    const z = pic.zoom ?? 1;
    if (z !== 1) {
      b.x -= (b.w * (z - 1)) / 2;
      b.y -= (b.h * (z - 1)) / 2;
      b.w *= z;
      b.h *= z;
    }
    if (pic.pan) {
      b.x += pic.pan[0] * W;
      b.y += pic.pan[1] * H;
    }
    if (pic.fit === "cover" || z > 1) {
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.clip();
    }
    if (plainLook(pic.look)) ctx.drawImage(pic.src, b.x, b.y, b.w, b.h);
    else {
      // Made at about the size it shows, never much bigger than the frame.
      const k = Math.min(1, (Math.max(W, H) * 1.5) / Math.max(b.w, b.h));
      ctx.drawImage(lookCanvas(pic, b.w * k, b.h * k), b.x, b.y, b.w, b.h);
    }
    const o = pic.over;
    if (o) ctx.drawImage(o.src, o.x * W, o.y * H, o.w * W, o.h * H);
  }
  ctx.restore();
}

const ease = (p: number) => 1 - (1 - p) * (1 - p) * (1 - p);

/**
 * One frame of a transition from `a` (the old clip) to `b` (the new one), `p` from 0 to 1.
 * Used by both the preview and the export, so what you see is what you get.
 */
export function drawTransitionFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  background: string,
  kind: TransitionKind,
  p: number,
  a: Picture,
  b: Picture,
) {
  const bg = cssColor(background);
  const e = ease(p);
  switch (kind) {
    case "fade":
      drawPicture(ctx, W, H, bg, a);
      ctx.globalAlpha = p;
      drawPicture(ctx, W, H, bg, b);
      ctx.globalAlpha = 1;
      break;
    case "dip": {
      const first = p < 0.5;
      drawPicture(ctx, W, H, bg, first ? a : b);
      ctx.globalAlpha = first ? p * 2 : (1 - p) * 2;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      break;
    }
    case "slide":
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.clip();
      drawPicture(ctx, W, H, bg, a, -e * W);
      drawPicture(ctx, W, H, bg, b, (1 - e) * W);
      ctx.restore();
      break;
    case "wipe":
      drawPicture(ctx, W, H, bg, a);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W * p, H);
      ctx.clip();
      drawPicture(ctx, W, H, bg, b);
      ctx.restore();
      break;
    case "zoom":
      drawPicture(ctx, W, H, bg, a);
      ctx.globalAlpha = Math.min(1, p * 2);
      drawPicture(ctx, W, H, bg, b, 0, 0.5 + 0.5 * e);
      ctx.globalAlpha = 1;
      break;
  }
}

function cssColor(c: string) {
  return c.length === 9 ? `#${c.slice(1, 7)}` : c;
}

/**
 * Plays the timeline with one <video> element per clip, so two clips can show at once during
 * a transition (even two pieces of the same file). The elements sit in a hidden box in the
 * page, because some webviews only play videos that are in the document.
 */
export class Player {
  time = 0;
  playing = false;
  private els = new Map<string, HTMLVideoElement>();
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer | Promise<AudioBuffer | null>>();
  private nodes: AudioBufferSourceNode[] = [];
  private soundKey = "";
  private soundStartCtx = 0;
  private soundStartTime = 0;
  private box: HTMLDivElement;
  private raf = 0;
  private active = -1;
  private wallStart = 0;
  private timeStart = 0;

  constructor(
    private getDoc: () => SgmDocument,
    private getMedia: (id: string) => VideoMedia | undefined,
    /** Called whenever the picture or the time changes. */
    private onChange: () => void,
  ) {
    this.box = document.createElement("div");
    this.box.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none";
    document.body.appendChild(this.box);
  }

  dispose() {
    this.pause();
    for (const [, el] of this.els) el.removeAttribute("src");
    this.stopSounds();
    void this.ctx?.close();
    this.box.remove();
  }

  /** Decodes each sound file once, for the mixer. */
  private buffer(asset: string): AudioBuffer | null {
    const got = this.buffers.get(asset);
    if (got) return got instanceof AudioBuffer ? got : null;
    const m = this.getMedia(asset);
    if (m?.sound) {
      this.buffers.set(asset, m.sound);
      return m.sound;
    }
    if (!m?.file) return null;
    const ctx = this.audioCtx();
    this.buffers.set(
      asset,
      m.file
        .arrayBuffer()
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => {
          this.buffers.set(asset, buf);
          // It arrived while playing: put it in at the right place.
          if (this.playing) this.syncSounds(true);
          return buf;
        })
        .catch(() => {
          this.buffers.delete(asset);
          return null;
        }),
    );
    return null;
  }

  private audioCtx(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: "playback" });
    return this.ctx;
  }

  private stopSounds() {
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {
        /* already stopped */
      }
      n.disconnect();
    }
    this.nodes = [];
  }

  /**
   * Plays the music and voice through Web Audio, each sound scheduled on the audio clock from
   * where the timeline is. Media elements had to be nudged into sync, and every nudge on an mp3
   * was an audible gap; scheduled buffers play straight through. They are scheduled again only
   * when the timeline jumps, the sounds change, or the picture's clock drifts away.
   */
  private syncSounds(seeked: boolean) {
    const doc = this.getDoc();
    const items = isHidden(doc, "audio") ? [] : (doc.audio ?? []);
    for (const a of items) this.buffer(a.asset);
    if (!this.playing) {
      this.stopSounds();
      return;
    }
    const ctx = this.audioCtx();
    if (ctx.state === "suspended") void ctx.resume();
    const key = JSON.stringify(items) + [...this.buffers.values()].filter((b) => b instanceof AudioBuffer).length;
    const expected = this.soundStartTime + (ctx.currentTime - this.soundStartCtx) * 1000;
    const drift = Math.abs(expected - this.time);
    if (!seeked && key === this.soundKey && drift < 200) return;
    this.stopSounds();
    this.soundKey = key;
    // A little ahead, so every sound starts on time instead of late.
    const lead = 0.05;
    const at0 = ctx.currentTime + lead;
    this.soundStartCtx = at0;
    this.soundStartTime = this.time;
    for (const a of items) {
      const buf = this.buffer(a.asset);
      if (!buf) continue;
      const len = a.out_ms - a.in_ms;
      const end = a.start_ms + len;
      if (end <= this.time) continue;
      const from = Math.max(this.time, a.start_ms);
      const when = at0 + (from - this.time) / 1000;
      const offset = (a.in_ms + from - a.start_ms) / 1000;
      const dur = (end - from) / 1000;
      if (offset >= buf.duration || dur <= 0) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      // Volume and fades as gain steps along the way (the same curve as audioLevel).
      const steps = 24;
      gain.gain.setValueAtTime(audioLevel(a, from), when);
      for (let i = 1; i <= steps; i++) {
        const t = from + ((end - from) * i) / steps;
        const inFade = a.fade_in_ms && t - a.start_ms <= a.fade_in_ms;
        const outFade = a.fade_out_ms && end - t <= a.fade_out_ms;
        if (inFade || outFade || i === steps) gain.gain.linearRampToValueAtTime(Math.max(0, audioLevel(a, Math.min(t, end - 1))), when + (t - from) / 1000);
      }
      src.connect(gain).connect(ctx.destination);
      src.start(when, offset, dur);
      this.nodes.push(src);
    }
  }

  /** Forgets every element, after the media changed (a project was opened). */
  reset() {
    this.pause();
    for (const [, el] of this.els) {
      el.removeAttribute("src");
      el.remove();
    }
    this.els.clear();
    this.stopSounds();
    this.buffers.clear();
    this.time = 0;
  }

  private element(clip: Clip): HTMLVideoElement | null {
    const m = this.getMedia(clip.asset);
    if (!m || m.kind === "image") return null;
    let el = this.els.get(clip.id);
    if (el && el.dataset.asset !== clip.asset) {
      el.remove();
      el = undefined;
    }
    if (!el) {
      el = document.createElement("video");
      el.dataset.asset = clip.asset;
      el.src = m.url;
      el.preload = "auto";
      el.playsInline = true;
      el.addEventListener("seeked", () => this.onChange());
      el.addEventListener("loadeddata", () => this.onChange());
      this.box.appendChild(el);
      this.els.set(clip.id, el);
    }
    return el;
  }

  private motion(clip: Clip, start: number) {
    const cut = clip.float ? this.getMedia(clip.float.asset)?.bitmap : null;
    return motionAt(clip, this.time, start, cut);
  }

  private picture(clips: Clip[], index: number): Picture {
    const clip = clips[index];
    if (!clip) return null;
    const start = clipStarts(clips)[index];
    const m = this.getMedia(clip.asset);
    if (m?.kind === "image") {
      return m.bitmap ? { src: m.bitmap, w: m.width, h: m.height, fit: clip.fit, look: clip.look, ...this.motion(clip, start) } : null;
    }
    const el = this.element(clip);
    if (!el || el.readyState < 2) return null;
    const look = lookAt(clip.look, el.currentTime * 1000);
    return { src: el, w: el.videoWidth, h: el.videoHeight, fit: clip.fit, look, ...this.motion(clip, start) };
  }

  /** What to draw now: one clip's frame, or two clips in a transition. */
  frame(): { pic: Picture } | { tr: TransitionAt; p: number; a: Picture; b: Picture } | null {
    const doc = this.getDoc();
    const clips = doc.clips ?? [];
    const tr = transitionAt(doc, this.time);
    if (tr) {
      const p = Math.min(1, Math.max(0, (this.time - tr.start) / Math.max(1, tr.end - tr.start)));
      return { tr, p, a: this.picture(clips, tr.index - 1), b: this.picture(clips, tr.index) };
    }
    const at = clipAt(doc, this.time);
    if (!at) return null;
    return { pic: this.picture(clips, at.index) };
  }

  /** The clips that show at `t`, with where each is in its source. */
  private showing(t: number): { index: number; source: number }[] {
    const doc = this.getDoc();
    const starts = clipStarts(doc.clips ?? []);
    const tr = transitionAt(doc, t);
    if (tr) {
      return [tr.index - 1, tr.index].map((index) => ({ index, source: sourceTime(doc, index, t, starts) }));
    }
    const at = clipAt(doc, t);
    return at ? [{ index: at.index, source: at.source }] : [];
  }

  /** Jumps to `t` and shows that frame. */
  seek(t: number) {
    const doc = this.getDoc();
    this.time = Math.min(Math.max(0, t), timelineMs(doc));
    if (this.playing) {
      this.wallStart = performance.now();
      this.timeStart = this.time;
      const at = clipAt(doc, this.time);
      if (at) this.startClip(at.index, at.source);
      this.syncSounds(true);
    } else {
      for (const { index, source } of this.showing(this.time)) {
        const el = this.element(doc.clips![index]);
        if (el) el.currentTime = source / 1000;
      }
      // Decode the sounds now, so playing starts with them ready.
      this.syncSounds(true);
    }
    this.onChange();
  }

  private startClip(index: number, sourceMs: number) {
    const doc = this.getDoc();
    for (const [, el] of this.els) el.pause();
    const clip = doc.clips![index];
    const el = this.element(clip);
    this.active = index;
    if (!el) {
      // A photo (or a missing file) runs on the wall clock.
      this.wallStart = performance.now();
      this.timeStart = this.time;
      return;
    }
    el.currentTime = sourceMs / 1000;
    this.setVolume(el, clip, 1);
    void el.play().catch(() => {});
  }

  private setVolume(el: HTMLVideoElement, clip: Clip, k: number) {
    const off = isHidden(this.getDoc(), "video_sound");
    const v = off ? 0 : Math.min(1, Math.max(0, (clip.volume ?? 1) * k));
    el.volume = v;
    el.muted = v === 0;
    // Faster or slower; the voice goes higher or lower with it, as it does in the exported file.
    el.playbackRate = clip.speed ?? 1;
    el.preservesPitch = false;
  }

  play() {
    const doc = this.getDoc();
    const total = timelineMs(doc);
    if (total <= 0) return;
    if (this.time >= total - 1) this.time = 0;
    this.playing = true;
    this.wallStart = performance.now();
    this.timeStart = this.time;
    const at = clipAt(doc, this.time);
    if (at) this.startClip(at.index, at.source);
    this.syncSounds(true);
    const tick = () => {
      if (!this.playing) return;
      const d = this.getDoc();
      const clips = d.clips ?? [];
      const end = timelineMs(d);
      const starts = clipStarts(clips);
      const clip = clips[this.active];
      const el = clip ? this.els.get(clip.id) : undefined;
      if (clip && el && (!el.paused || el.ended) && !el.seeking) {
        // The video's own clock keeps picture and sound together.
        this.time = starts[this.active] + (el.currentTime * 1000 - clip.in_ms) / (clip.speed ?? 1);
        // A file can stop a frame before its stated length; then the clip is over.
        if (el.ended) this.time = Math.max(this.time, starts[this.active] + clipLen(clip));
        const next = clips[this.active + 1];
        if (next && this.time >= starts[this.active + 1]) {
          // Hand over to the next clip. In a transition it is already playing.
          const nextEl = this.els.get(next.id);
          const tr = transitionAtCut(d, this.active + 1, starts);
          this.active += 1;
          if (tr && nextEl && !nextEl.paused) {
            this.time = starts[this.active] + (nextEl.currentTime * 1000 - next.in_ms) / (next.speed ?? 1);
          } else {
            this.time = starts[this.active];
            this.startClip(this.active, next.in_ms);
          }
        } else if (!next && el.currentTime * 1000 >= clip.out_ms - 15 * (clip.speed ?? 1)) {
          this.time = end;
        }
        this.mixTransition(d, starts);
      } else if (!clip || this.getMedia(clip.asset)?.kind === "image" || !this.getMedia(clip.asset)) {
        this.time = this.timeStart + performance.now() - this.wallStart;
        const next = clips[this.active + 1];
        if (clip && next && this.time >= starts[this.active + 1]) {
          this.active += 1;
          this.startClip(this.active, sourceAt(next, this.time - starts[this.active]));
        }
        if (clip) this.mixTransition(d, starts);
      }
      if (this.time >= end) {
        this.time = end;
        this.pause();
        this.onChange();
        return;
      }
      this.syncSounds(false);
      this.onChange();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.onChange();
  }

  /** During a transition, keeps both clips playing and crossfades their sound. */
  private mixTransition(d: SgmDocument, starts: number[]) {
    const clips = d.clips ?? [];
    const tr = transitionAt(d, this.time);
    for (const [id, el] of this.els) {
      const i = clips.findIndex((c) => c.id === id);
      const inTr = tr && (i === tr.index - 1 || i === tr.index);
      if (i !== this.active && !inTr && !el.paused) el.pause();
    }
    if (!tr) {
      const clip = clips[this.active];
      const el = clip && this.els.get(clip.id);
      if (clip && el) this.setVolume(el, clip, 1);
      return;
    }
    const p = Math.min(1, Math.max(0, (this.time - tr.start) / Math.max(1, tr.end - tr.start)));
    for (const [index, k] of [
      [tr.index - 1, 1 - p],
      [tr.index, p],
    ] as const) {
      const clip = clips[index];
      const el = this.element(clip);
      if (!el) continue;
      this.setVolume(el, clip, k);
      if (index !== this.active && el.paused && !el.seeking) {
        el.currentTime = sourceTime(d, index, this.time, starts) / 1000;
        void el.play().catch(() => {});
      }
    }
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const [, el] of this.els) el.pause();
    this.stopSounds();
    this.onChange();
  }
}

/**
 * The clips' own sound as 16 kHz mono, the input speech recognition wants. Clips that are muted
 * in the edit still count, since their words may be the ones to subtitle. Null when no clip has sound.
 */
export async function speechAudio(doc: SgmDocument, media: (id: string) => VideoMedia | undefined): Promise<Float32Array | null> {
  const total = timelineMs(doc);
  if (!total || !(doc.clips ?? []).some((c) => media(c.asset)?.hasAudio)) return null;
  const buf = await mixSound(doc, media, total, { rate: 16000, channels: 1, music: false, ignoreVolume: true });
  const data = buf.getChannelData(0);
  let loud = 0;
  for (let i = 0; i < data.length; i += 64) loud = Math.max(loud, Math.abs(data[i]));
  return loud < 0.01 ? null : data;
}

/** Draws one frame of the video (without layers) onto a canvas of the document's size. */
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, background: string, pic: Picture) {
  drawPicture(ctx, W, H, cssColor(background), pic);
}

export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  background: string,
  frame: CanvasImageSource | null,
  frameW: number,
  frameH: number,
  fit: ClipFit = "contain",
) {
  drawPicture(ctx, W, H, cssColor(background), frame ? { src: frame, w: frameW, h: frameH, fit } : null);
}

export type ExportResult = { bytes: Uint8Array; codec: string; withSound: boolean; soundSkipped: boolean };

/**
 * Renders the whole timeline to an MP4. `overlay(t, scale)` returns the layers showing at `t`
 * as straight RGBA at the given scale (from the Rust renderer), or the same array as last time
 * if nothing changed.
 */
export async function exportVideo(opts: {
  doc: SgmDocument;
  media: (id: string) => VideoMedia | undefined;
  overlay: (t: number) => ImageData | null;
  fps?: number;
  onProgress: (done: number) => void;
  cancelled: () => boolean;
}): Promise<ExportResult> {
  const { doc, fps = 30 } = opts;
  // Encoders want even sizes.
  const W = doc.width - (doc.width % 2);
  const H = doc.height - (doc.height % 2);
  const total = timelineMs(doc);
  if (total <= 0) throw new Error("Video chưa có gì để xuất");
  const videoCodec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width: W, height: H, frameRate: fps });
  if (!videoCodec) throw new Error("Máy này chưa xuất được video (trình duyệt thiếu bộ mã hóa)");
  const clips = doc.clips ?? [];
  const wantsSound =
    (!isHidden(doc, "video_sound") && clips.some((c) => (c.volume ?? 1) > 0 && opts.media(c.asset)?.hasAudio)) ||
    (!isHidden(doc, "audio") && (doc.audio ?? []).some((a) => (a.volume ?? 1) > 0 && opts.media(a.asset)?.sound));
  const audioCodec = wantsSound
    ? await getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate: 48000 })
    : null;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const overlayCanvas = document.createElement("canvas");
  overlayCanvas.width = W;
  overlayCanvas.height = H;
  const octx = overlayCanvas.getContext("2d")!;
  let lastOverlay: ImageData | null = null;

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const videoSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: QUALITY_HIGH });
  output.addVideoTrack(videoSource, { frameRate: fps });
  const audioSource = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: QUALITY_HIGH }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  await output.start();

  // Sound first, mixed into one buffer, then fed a second at a time between the frames.
  const sound = audioSource ? await mixSound(doc, opts.media, total) : null;
  let soundSent = 0;
  const sendSoundUntil = async (ms: number) => {
    if (!sound || !audioSource) return;
    const rate = sound.sampleRate;
    const until = Math.min(sound.length, Math.round((ms / 1000) * rate));
    if (until <= soundSent) return;
    const piece = new AudioBuffer({ numberOfChannels: sound.numberOfChannels, length: until - soundSent, sampleRate: rate });
    for (let ch = 0; ch < sound.numberOfChannels; ch++) {
      piece.copyToChannel(sound.getChannelData(ch).subarray(soundSent, until), ch);
    }
    soundSent = until;
    await audioSource.add(piece);
  };

  const frames = Math.max(1, Math.round((total / 1000) * fps));
  const starts = clipStarts(clips);
  const inputs: Input[] = [];
  const timeOf = (f: number) => (f * 1000) / fps;
  /** A reader of clip `i`'s frames, sized to fit the canvas. */
  type FrameSource = { canvasesAtTimestamps(ts: number[]): AsyncIterable<{ canvas: HTMLCanvasElement | OffscreenCanvas } | null> };
  /**
   * How large to read clip `i`'s w×h source: so that the part it keeps fills its box at 1:1.
   * A zooming clip is read larger so its closest moment stays sharp.
   */
  const readSize = (w: number, h: number, i: number) => {
    const g = lookGeometry(w, h, clips[i].look);
    const box = containBox(g.ow, g.oh, W, H, clips[i].fit);
    const k = Math.min((box.w / g.ow) * (clips[i].zoom ? 1.2 : 1), 4096 / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  };
  const openSink = async (i: number): Promise<FrameSource> => {
    const m = opts.media(clips[i].asset);
    if (!m) throw new Error("Thiếu tệp video của một đoạn, hãy thêm lại video đó");
    if (m.kind === "image" && m.bitmap) {
      // A photo is the same picture at every moment, drawn once at the size it is shown.
      const size = readSize(m.width, m.height, i);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const c2 = canvas.getContext("2d")!;
      c2.imageSmoothingQuality = "high";
      c2.drawImage(m.bitmap, 0, 0, canvas.width, canvas.height);
      return {
        async *canvasesAtTimestamps(ts: number[]) {
          for (let n = 0; n < ts.length; n++) yield { canvas };
        },
      };
    }
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
    inputs.push(input);
    const track = (await input.getPrimaryVideoTrack())!;
    return new CanvasSink(track, { ...readSize(track.displayWidth, track.displayHeight, i), fit: "fill" });
  };
  /** Clip `i`'s frame as drawn at timeline moment `t`. */
  const picOf = (w: { canvas: HTMLCanvasElement | OffscreenCanvas } | null, i: number, t: number): Picture =>
    w
      ? {
          src: w.canvas,
          w: w.canvas.width,
          h: w.canvas.height,
          fit: clips[i].fit,
          ...motionAt(clips[i], t, starts[i], clips[i].float ? opts.media(clips[i].float!.asset)?.bitmap : null),
          look: lookAt(clips[i].look, sourceTime(doc, i, t, starts)),
        }
      : null;
  try {
    let frame = 0;
    const addFrame = async () => {
      const t = timeOf(frame);
      const o = opts.overlay(t);
      if (o && o !== lastOverlay) {
        octx.putImageData(o, 0, 0);
        lastOverlay = o;
      }
      if (o) ctx.drawImage(overlayCanvas, 0, 0);
      await videoSource.add(frame / fps, 1 / fps);
      frame++;
      if (frame % fps === 0) await sendSoundUntil(timeOf(frame));
      opts.onProgress(frame / frames);
      if (opts.cancelled()) throw new Error("Đã hủy xuất video");
    };

    if (!clips.length || isHidden(doc, "video")) {
      while (frame < frames) {
        drawVideoFrame(ctx, W, H, doc.background, null, 0, 0);
        await addFrame();
      }
    }
    // Frames of the old clip that run past its end, kept for the transition into the next one.
    let tail: Picture[] = [];
    for (let i = 0; i < (isHidden(doc, "video") ? 0 : clips.length); i++) {
      const into = transitionAtCut(doc, i, starts);
      const out = transitionAtCut(doc, i + 1, starts);
      const end = i + 1 < clips.length ? starts[i + 1] : total;
      // The new clip's first frames, shown during the first half of the transition out.
      let head: Picture[] = [];
      if (out) {
        const next = await openSink(i + 1);
        const times: number[] = [];
        const at: number[] = [];
        for (let f = frame; timeOf(f) < end && f < frames; f++) {
          if (timeOf(f) >= out.start) {
            times.push(sourceTime(doc, i + 1, timeOf(f), starts) / 1000);
            at.push(timeOf(f));
          }
        }
        for await (const w of next.canvasesAtTimestamps(times)) head.push(picOf(w, i + 1, at[head.length]));
      }
      const sink = await openSink(i);
      const times: number[] = [];
      const firstFrame = frame;
      for (let f = frame; timeOf(f) < end && f < frames; f++) times.push(sourceTime(doc, i, timeOf(f), starts) / 1000);
      const ownCount = times.length;
      // Past the end: the old clip keeps running during the second half of the transition.
      if (out) {
        for (let f = firstFrame + ownCount; f < frames && timeOf(f) < out.end; f++) {
          times.push(sourceTime(doc, i, timeOf(f), starts) / 1000);
        }
      }
      const headStart = firstFrame + ownCount - head.length;
      const nextTail: Picture[] = [];
      let n = 0;
      for await (const w of sink.canvasesAtTimestamps(times)) {
        const pic = picOf(w, i, timeOf(firstFrame + n));
        if (n >= ownCount) {
          nextTail.push(pic);
          n++;
          continue;
        }
        const f = firstFrame + n;
        const t = timeOf(f);
        if (into && t < into.end && tail.length) {
          const k = Math.min(tail.length - 1, n);
          drawTransitionFrame(ctx, W, H, doc.background, into.kind, (t - into.start) / (into.end - into.start), tail[k], pic);
        } else if (out && f >= headStart && head.length) {
          drawTransitionFrame(ctx, W, H, doc.background, out.kind, (t - out.start) / (out.end - out.start), pic, head[f - headStart]);
        } else {
          drawFrame(ctx, W, H, doc.background, pic);
        }
        await addFrame();
        n++;
      }
      tail = nextTail;
    }
    while (frame < frames) {
      drawVideoFrame(ctx, W, H, doc.background, null, 0, 0);
      await addFrame();
    }
    await sendSoundUntil(total);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const input of inputs) input.dispose();
  }
  const buffer = (output.target as BufferTarget).buffer!;
  return {
    bytes: new Uint8Array(buffer),
    codec: videoCodec,
    withSound: !!sound,
    soundSkipped: wantsSound && !sound,
  };
}

/**
 * The sound of every clip, trimmed, set to its volume and laid end to end, plus the music, at
 * 48 kHz stereo. Speech recognition asks for 16 kHz mono without the music.
 */
async function mixSound(
  doc: SgmDocument,
  media: (id: string) => VideoMedia | undefined,
  totalMs: number,
  { rate = 48000, channels = 2, music = true, ignoreVolume = false } = {},
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(channels, Math.max(1, Math.ceil((totalMs / 1000) * rate)), rate);
  const clips = doc.clips ?? [];
  const starts = clipStarts(clips);
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const volume = ignoreVolume ? 1 : isHidden(doc, "video_sound") ? 0 : (clip.volume ?? 1);
    const m = media(clip.asset);
    if (!m?.hasAudio || volume <= 0) continue;
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) continue;
      const sink = new AudioBufferSink(track);
      // In a transition the old clip's sound runs on and the new one's starts early.
      const into = transitionAtCut(doc, i, starts);
      const out = transitionAtCut(doc, i + 1, starts);
      const headMs = into ? starts[i] - into.start : 0;
      const tailMs = out ? out.end - starts[i + 1] : 0;
      const speed = clip.speed ?? 1;
      const from = Math.max(0, clip.in_ms - headMs * speed) / 1000;
      const to = Math.min(m.duration_ms, clip.out_ms + tailMs * speed) / 1000;
      let joined: AudioBuffer | null = null;
      for await (const { buffer, timestamp } of sink.buffers(from, to)) {
        if (!joined) {
          joined = ctx.createBuffer(
            buffer.numberOfChannels,
            Math.max(1, Math.ceil((to - from) * buffer.sampleRate)),
            buffer.sampleRate,
          );
        }
        // Place each decoded piece where it belongs, cutting what falls outside the clip.
        let at = Math.round((timestamp - from) * buffer.sampleRate);
        let skip = 0;
        if (at < 0) {
          skip = -at;
          at = 0;
        }
        const n = Math.min(buffer.length - skip, joined.length - at);
        if (n <= 0) continue;
        for (let ch = 0; ch < joined.numberOfChannels; ch++) {
          const src = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1));
          joined.copyToChannel(src.subarray(skip, skip + n), ch, at);
        }
      }
      if (!joined) continue;
      const node = ctx.createBufferSource();
      node.buffer = joined;
      node.playbackRate.value = speed;
      const gain = ctx.createGain();
      const at = (starts[i] - (clip.in_ms - from * 1000) / speed) / 1000;
      gain.gain.setValueAtTime(into ? 0 : volume, 0);
      if (into) {
        gain.gain.setValueAtTime(0, into.start / 1000);
        gain.gain.linearRampToValueAtTime(volume, into.end / 1000);
      }
      if (out) {
        gain.gain.setValueAtTime(volume, out.start / 1000);
        gain.gain.linearRampToValueAtTime(0, out.end / 1000);
      }
      node.connect(gain).connect(ctx.destination);
      node.start(Math.max(0, at), at < 0 ? -at * speed : 0);
    } finally {
      input.dispose();
    }
  }
  // The music track: each piece trimmed, placed and faded as on the timeline.
  for (const a of music && !isHidden(doc, "audio") ? (doc.audio ?? []) : []) {
    const sound = media(a.asset)?.sound;
    const volume = a.volume ?? 1;
    if (!sound || volume <= 0 || a.start_ms >= totalMs) continue;
    const node = ctx.createBufferSource();
    node.buffer = sound;
    const gain = ctx.createGain();
    const start = a.start_ms / 1000;
    const len = (a.out_ms - a.in_ms) / 1000;
    const end = start + len;
    const fin = (a.fade_in_ms ?? 0) / 1000;
    const fout = (a.fade_out_ms ?? 0) / 1000;
    gain.gain.setValueAtTime(fin ? 0 : volume, 0);
    if (fin) {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + fin);
    }
    if (fout) {
      gain.gain.setValueAtTime(volume, end - fout);
      gain.gain.linearRampToValueAtTime(0, end);
    }
    node.connect(gain).connect(ctx.destination);
    node.start(start, a.in_ms / 1000, len);
  }
  return ctx.startRendering();
}
