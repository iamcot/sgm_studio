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
import type { Clip, SgmDocument } from "./types";

export type VideoMedia = {
  id: string;
  name: string;
  url: string;
  file: Blob;
  duration_ms: number;
  width: number;
  height: number;
  /** A small picture of the first frame, for the timeline. */
  thumb: string;
  hasAudio: boolean;
};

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

/** Where the timeline is at `t`: same rule as `Document::clip_at` in sgm-core. */
export function clipAt(doc: SgmDocument, t: number): { index: number; start: number; source: number } | null {
  const clips = doc.clips ?? [];
  let start = 0;
  for (let i = 0; i < clips.length; i++) {
    const len = clips[i].out_ms - clips[i].in_ms;
    if (t < start + len || i === clips.length - 1) {
      const into = Math.min(Math.max(0, t - start), len - 1);
      return { index: i, start, source: clips[i].in_ms + into };
    }
    start += len;
  }
  return null;
}

export function timelineMs(doc: SgmDocument): number {
  const clips = doc.clips ?? [];
  return clips.length ? clips.reduce((n, c) => n + c.out_ms - c.in_ms, 0) : (doc.duration_ms ?? 0);
}

export function clipStarts(clips: Clip[]): number[] {
  let t = 0;
  return clips.map((c) => {
    const s = t;
    t += c.out_ms - c.in_ms;
    return s;
  });
}

/** `mm:ss.d` */
export function formatTime(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** Box of a `w`×`h` picture fitted inside `W`×`H` without cropping, centred. */
export function containBox(w: number, h: number, W: number, H: number) {
  const k = Math.min(W / w, H / h);
  const dw = w * k;
  const dh = h * k;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

/**
 * Plays the timeline with one <video> element per source file. The elements sit in a hidden
 * box in the page, because some webviews only play videos that are in the document.
 */
export class Player {
  time = 0;
  playing = false;
  private els = new Map<string, HTMLVideoElement>();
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
    this.box.remove();
  }

  private element(assetId: string): HTMLVideoElement | null {
    const m = this.getMedia(assetId);
    if (!m) return null;
    let el = this.els.get(assetId);
    if (!el) {
      el = document.createElement("video");
      el.src = m.url;
      el.preload = "auto";
      el.playsInline = true;
      el.addEventListener("seeked", () => this.onChange());
      el.addEventListener("loadeddata", () => this.onChange());
      this.box.appendChild(el);
      this.els.set(assetId, el);
    }
    return el;
  }

  /** The element showing the current frame, and the clip it plays. */
  current(): { el: HTMLVideoElement; clip: Clip } | null {
    const doc = this.getDoc();
    const at = clipAt(doc, this.time);
    if (!at) return null;
    const clip = doc.clips![at.index];
    const el = this.element(clip.asset);
    return el ? { el, clip } : null;
  }

  /** Jumps to `t` and shows that frame. */
  seek(t: number) {
    const doc = this.getDoc();
    this.time = Math.min(Math.max(0, t), timelineMs(doc));
    const at = clipAt(doc, this.time);
    if (at) {
      const clip = doc.clips![at.index];
      const el = this.element(clip.asset);
      if (el) {
        if (this.playing) {
          this.startClip(at.index, at.source);
        } else {
          el.currentTime = at.source / 1000;
        }
      }
    }
    if (this.playing) {
      this.wallStart = performance.now();
      this.timeStart = this.time;
    }
    this.onChange();
  }

  private startClip(index: number, sourceMs: number) {
    const doc = this.getDoc();
    for (const [, el] of this.els) el.pause();
    const clip = doc.clips![index];
    const el = this.element(clip.asset);
    this.active = index;
    if (!el) return;
    el.currentTime = sourceMs / 1000;
    el.volume = Math.min(1, clip.volume ?? 1);
    el.muted = (clip.volume ?? 1) === 0;
    void el.play().catch(() => {});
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
    const tick = () => {
      if (!this.playing) return;
      const d = this.getDoc();
      const end = timelineMs(d);
      const starts = clipStarts(d.clips ?? []);
      const clip = d.clips?.[this.active];
      const el = clip ? this.els.get(clip.asset) : undefined;
      if (clip && el && !el.paused && !el.seeking) {
        // The video's own clock keeps picture and sound together.
        this.time = starts[this.active] + el.currentTime * 1000 - clip.in_ms;
        if (el.currentTime * 1000 >= clip.out_ms - 15) {
          if (this.active + 1 < (d.clips?.length ?? 0)) {
            this.time = starts[this.active + 1];
            this.startClip(this.active + 1, d.clips![this.active + 1].in_ms);
          } else {
            this.time = end;
          }
        }
      } else if (!clip) {
        this.time = this.timeStart + performance.now() - this.wallStart;
      }
      if (this.time >= end) {
        this.time = end;
        this.pause();
        this.onChange();
        return;
      }
      this.onChange();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.onChange();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const [, el] of this.els) el.pause();
    this.onChange();
  }
}

/** Draws one frame of the video (without layers) onto a canvas of the document's size. */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  background: string,
  frame: CanvasImageSource | null,
  frameW: number,
  frameH: number,
) {
  ctx.fillStyle = background.length === 9 ? `#${background.slice(1, 7)}` : background;
  ctx.fillRect(0, 0, W, H);
  if (frame && frameW && frameH) {
    const b = containBox(frameW, frameH, W, H);
    ctx.drawImage(frame, b.x, b.y, b.w, b.h);
  }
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
  const wantsSound = clips.some((c) => (c.volume ?? 1) > 0 && opts.media(c.asset)?.hasAudio);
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
  try {
    let frame = 0;
    const drawAndAdd = async (picture: CanvasImageSource | null, pw: number, ph: number) => {
      const t = (frame * 1000) / fps;
      drawVideoFrame(ctx, W, H, doc.background, picture, pw, ph);
      const o = opts.overlay(t);
      if (o && o !== lastOverlay) {
        octx.putImageData(o, 0, 0);
        lastOverlay = o;
      }
      if (o) ctx.drawImage(overlayCanvas, 0, 0);
      await videoSource.add(frame / fps, 1 / fps);
      frame++;
      if (frame % fps === 0) await sendSoundUntil((frame * 1000) / fps);
      opts.onProgress(frame / frames);
      if (opts.cancelled()) throw new Error("Đã hủy xuất video");
    };

    if (!clips.length) {
      while (frame < frames) await drawAndAdd(null, 0, 0);
    }
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const m = opts.media(clip.asset);
      if (!m) throw new Error("Thiếu tệp video của một đoạn, hãy thêm lại video đó");
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
      inputs.push(input);
      const track = (await input.getPrimaryVideoTrack())!;
      const box = containBox(track.displayWidth, track.displayHeight, W, H);
      const sink = new CanvasSink(track, { width: Math.round(box.w), height: Math.round(box.h), fit: "fill" });
      const end = i + 1 < clips.length ? starts[i + 1] : total;
      const times: number[] = [];
      for (let f = frame; (f * 1000) / fps < end && f < frames; f++) {
        times.push((clip.in_ms + (f * 1000) / fps - starts[i]) / 1000);
      }
      for await (const wrapped of sink.canvasesAtTimestamps(times)) {
        await drawAndAdd(wrapped?.canvas ?? null, wrapped?.canvas.width ?? 0, wrapped?.canvas.height ?? 0);
      }
    }
    while (frame < frames) await drawAndAdd(null, 0, 0);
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

/** The sound of every clip, trimmed, set to its volume and laid end to end, at 48 kHz stereo. */
async function mixSound(doc: SgmDocument, media: (id: string) => VideoMedia | undefined, totalMs: number): Promise<AudioBuffer> {
  const rate = 48000;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((totalMs / 1000) * rate)), rate);
  const clips = doc.clips ?? [];
  const starts = clipStarts(clips);
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const volume = clip.volume ?? 1;
    const m = media(clip.asset);
    if (!m?.hasAudio || volume <= 0) continue;
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(m.file) });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) continue;
      const sink = new AudioBufferSink(track);
      const from = clip.in_ms / 1000;
      const to = clip.out_ms / 1000;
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
      const gain = ctx.createGain();
      gain.gain.value = volume;
      node.connect(gain).connect(ctx.destination);
      node.start(starts[i] / 1000);
    } finally {
      input.dispose();
    }
  }
  return ctx.startRendering();
}
