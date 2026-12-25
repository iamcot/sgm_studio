import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import init, { Studio } from "./wasm/sgm_wasm.js";
import sampleDoc from "../../../examples/banner-sale.json?raw";
import sampleAiEdit from "../../../examples/ai-edit.json?raw";
import productCarUrl from "../../../examples/product-car.png?url";
import type {
  Adjust,
  AnimKind,
  Caption,
  Clip,
  ClipFit,
  ClipLook,
  ClipFloat,
  ClipZoom,
  Crop as CropRect,
  Command,
  Frame,
  ImageContent,
  ImageMask,
  Layer,
  LayerPatch,
  SgmDocument,
  Shadow,
  ShapeContent,
  TextContent,
  Transition,
  TransitionKind,
  VectorContent,
} from "./types";
import { contentOf } from "./types";
import { CaptionsDrawer, LANGUAGE_NAMES, MusicDrawer, MusicPanel, type AutoState, type SpeechLanguage } from "./mediaPanels";
import { chunksToCaptions, cutCommands, quietStretches } from "./autoCaptions";
import { VIDEO_TEMPLATES, isEmptyScene, templateCommands, templateMs, type VideoTemplate } from "./videoTemplates";
import { checkVideo, estimateMs, findMoney, framePhoto, frameScene, lineTimes, productStyle, productVideoCommands, videoLength, videoWords } from "./productVideo";
import { ProductVideoDialog, emptyDraft, type ProductDraft, type ProductVideoRequest } from "./productVideoPanel";
import { alignLines, readsTags, storyText } from "./storyVoice";
import { loadDraft, loadMedia, loadWork, markWritten, saveDraft, saveWork, type SavedMedia } from "./autosave";
import { cleanTag } from "./productVideo";
import { speak, speakViaClaude, viaClaude } from "./voice";
import { GeminiImagePanel } from "./geminiPanel";
import { VoiceOverPanel } from "./voicePanel";
import { LIB_FOLDERS, readLibrary, saveToLibrary, slug, type LibEntry } from "./library";
import { LIB_DRAG, LibraryDrawer } from "./libraryPanel";
import type { VoiceSettings } from "./voice";
import type { AsrMessage } from "./asr.worker";
import { removeBackground } from "./ai";
import { pngUrl, type AssetInfo } from "./assets";
import { applyRatio, dragBox, finishCrop, startCrop, RATIOS, type CropState, type Handle } from "./crop";
import { pickFiles, saveBytes } from "./files";
import { ADJUSTMENTS, FILTERS, cleanAdjust, sameAdjust } from "./filters";
import { collageFrames, layoutFor, LAYOUTS, type CollageLayout } from "./collage";
import { STICKERS } from "./stickers";
import { alignFrames, bounds, distribute, snapMove, type AlignMode } from "./align";
import { CANVAS_PRESETS } from "./presets";
import {
  brandColors,
  dataUrlBytes,
  DEFAULT_BRAND,
  fontFor,
  FONTS,
  loadBrand,
  logoDataUrl,
  saveBrand,
  type Brand,
} from "./brand";
import { buildTemplate, TEMPLATES } from "./templates";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Copy,
  Crop,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Library,
  LayoutGrid,
  LayoutTemplate,
  Lock,
  LockOpen,
  Maximize,
  Minus,
  Palette,
  Plus,
  Redo2,
  Save,
  Shapes,
  SlidersHorizontal,
  Sticker,
  Trash,
  Type,
  Undo2,
  Sparkles,
  WandSparkles,
  X,
  Film,
  Scissors,
  AudioLines,
  Captions,
  RotateCw,
  FlipHorizontal,
  ScanFace,
} from "lucide-react";
import { Timeline } from "./timeline";
import {
  Player,
  clipAt,
  clipLen,
  clipStarts,
  drawTransitionFrame,
  drawFrame,
  exportVideo,
  filmstrip,
  findSubject,
  formatTime,
  loadAudio,
  isHidden,
  loadImage,
  PHOTO_MS,
  loadVideo,
  speechAudio,
  timelineMs,
  videoType,
  type VideoMedia,
} from "./video";

type Tool =
  | "templates"
  | "media"
  | "music"
  | "captions"
  | "text"
  | "photos"
  | "stickers"
  | "shapes"
  | "collage"
  | "brand"
  | "layers"
  | "library"
  | "ai";
type Mode = "image" | "video";

const TOOLS: { id: Tool; label: string; icon: typeof Type }[] = [
  { id: "templates", label: "Mẫu", icon: LayoutTemplate },
  { id: "text", label: "Chữ", icon: Type },
  { id: "photos", label: "Ảnh", icon: ImageIcon },
  { id: "library", label: "Thư viện", icon: Library },
  { id: "stickers", label: "Sticker", icon: Sticker },
  { id: "shapes", label: "Hình khối", icon: Shapes },
  { id: "collage", label: "Ghép ảnh", icon: LayoutGrid },
  { id: "brand", label: "Thương hiệu", icon: Palette },
  { id: "layers", label: "Layer", icon: Layers },
  { id: "ai", label: "Lệnh AI", icon: Bot },
];

/** Video mode keeps the tools that make sense over moving pictures. */
const VIDEO_TOOLS: { id: Tool; label: string; icon: typeof Type }[] = [
  { id: "media", label: "Video", icon: Film },
  { id: "library", label: "Thư viện", icon: Library },
  { id: "music", label: "Nhạc", icon: AudioLines },
  { id: "captions", label: "Phụ đề", icon: Captions },
  ...TOOLS.filter((t) => ["text", "photos", "stickers", "shapes", "brand", "layers"].includes(t.id)),
];

/** A new video: vertical 9:16 on black, empty until clips are added. */
const NEW_VIDEO = JSON.stringify({ version: 1, width: 1080, height: 1920, background: "#000000", duration_ms: 5000, layers: [] });

/** Frame sizes for video. */
const VIDEO_SIZES: { label: string; w: number; h: number; note: string }[] = [
  { label: "Dọc 9:16", w: 1080, h: 1920, note: "TikTok, Reels, Shorts" },
  { label: "Vuông 1:1", w: 1080, h: 1080, note: "Bài đăng Facebook, Shopee" },
  { label: "Ngang 16:9", w: 1920, h: 1080, note: "YouTube, màn hình ngang" },
];

/** Resize handles: which way each one moves the left/right and top/bottom edges. */
const HANDLE_SIGNS: Record<string, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

type Xform = {
  id: string;
  mode: "resize" | "rotate";
  handle: string;
  startX: number;
  startY: number;
  frame: Frame;
  rotation: number;
  fontSize?: number;
};


type Drag = {
  ids: string[];
  startX: number;
  startY: number;
  frames: Record<string, Frame>;
  dx: number;
  dy: number;
  guidesX: number[];
  guidesY: number[];
};

const TYPE_LABEL: Record<Layer["type"], string> = { text: "chữ", shape: "hình", image: "ảnh", vector: "sticker" };

import {
  ArrangePanel,
  BrandPanel,
  Brush,
  BrushPanel,
  CanvasSize,
  Collage,
  CollagePanel,
  ColorField,
  CropOverlay,
  ExportPanel,
  Field,
  HANDLES,
  ImageProperties,
  LayerPanel,
  MASKS,
  Properties,
  ShadowControls,
  Slider,
  StickerPanel,
  StickerPreview,
  SwatchContext,
  TEXT_STYLES,
  TemplatePanel,
  TextBox,
  TextEffects,
} from "./panels";

export default function App() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [version, setVersion] = useState(0);
  // Selected layer ids; the last one is the one the properties panel shows.
  const [selection, setSelection] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [commandText, setCommandText] = useState(sampleAiEdit.trim());
  const [drag, setDrag] = useState<Drag | null>(null);
  // Scale that fits the canvas in the stage; zoom multiplies it.
  const [fitScale, setFitScale] = useState(0.5);
  const [zoom, setZoom] = useState(1);
  const viewScale = fitScale * zoom;
  const [tool, setTool] = useState<Tool | null>("templates");
  const [xform, setXform] = useState<Xform | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const frameReq = useRef(0);
  const pendingFrame = useRef<(() => void) | null>(null);
  /** Runs `fn` on the next animation frame, dropping older calls: one render per frame. */
  const onFrame = (fn: () => void) => {
    pendingFrame.current = fn;
    if (!frameReq.current)
      frameReq.current = requestAnimationFrame(() => {
        frameReq.current = 0;
        const f = pendingFrame.current;
        pendingFrame.current = null;
        f?.();
      });
  };
  const flushFrame = () => {
    if (frameReq.current) cancelAnimationFrame(frameReq.current);
    frameReq.current = 0;
    const f = pendingFrame.current;
    pendingFrame.current = null;
    f?.();
  };
  const [assets, setAssets] = useState<Record<string, AssetInfo>>({});
  const [crop, setCrop] = useState<CropState | null>(null);
  const [cropDrag, setCropDrag] = useState<{ handle: Handle; x: number; y: number; start: Frame } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [collage, setCollage] = useState<Collage | null>(null);
  const [brush, setBrush] = useState<Brush | null>(null);
  const [strokePts, setStrokePts] = useState<number[] | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [brand, setBrand] = useState<Brand>(() => loadBrand());
  // Image and Video each keep their own document and undo history.
  const [mode, setMode] = useState<Mode>("image");
  const studios = useRef<Record<Mode, Studio | null>>({ image: null, video: null });
  const [media, setMedia] = useState<Record<string, VideoMedia>>({});
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // Pictures along each video for the timeline, made in the background after it is added.
  const stripping = useRef(new WeakSet<Blob>());
  useEffect(() => {
    for (const m of Object.values(media)) {
      if (m.kind === "audio" || m.strip || stripping.current.has(m.file)) continue;
      stripping.current.add(m.file);
      filmstrip(m)
        .catch(() => [])
        .then((strip) => {
          const cur = mediaRef.current[m.id];
          if (!cur || cur.file !== m.file) return;
          const next = { ...mediaRef.current, [m.id]: { ...cur, strip } };
          mediaRef.current = next;
          setMedia(next);
        });
    }
  }, [media]);
  const playerRef = useRef<Player | null>(null);
  const [playTime, setPlayTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // The app's look, kept between visits.
  const [theme, setTheme] = useState<ThemeId>(() => (localStorage.getItem("sgm-theme") as ThemeId) || "co-ban");
  const [themeOpen, setThemeOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  // Bumped whenever the app saves into the library, so its drawer shows the new file.
  const [libraryTick, setLibraryTick] = useState(0);
  // Library files already loaded as video media, by path and version.
  const libMedia = useRef(new Map<string, string>());
  // The sales-video dialog's inputs, and what was already made from them, kept for the next try.
  const productDraft = useRef<ProductDraft | null>(null);
  const draftTimer = useRef<number | undefined>(undefined);
  const keepDraft = useCallback((d: ProductDraft) => {
    productDraft.current = d;
    // Kept on this computer too, a moment after the last change; object links are made again on opening.
    window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => void saveDraft({ ...d, clips: d.clips.map(({ url: _, ...c }) => c) }), 1500);
  }, []);
  // How tall the top bar is, for what sits under it (the sales video dialog).
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>(".topbar");
    if (!bar) return;
    const set = () => document.documentElement.style.setProperty("--topbar-h", `${bar.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [!!studio]);
  // A picture pasted with Ctrl/⌘+V comes into the design, the Video panel or the sales video.
  const pastedImage = useRef<(f: File) => void>(() => {});
  // While the product video dialog is open, new pictures go to its photos.
  const productAdd = useRef<((f: File) => void) | null>(null);
  const bindProductAdd = useCallback((add: ((f: File) => void) | null) => {
    productAdd.current = add;
  }, []);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
      if (!f) return;
      e.preventDefault();
      const ext = f.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      pastedImage.current(new File([f], f.name && f.name !== "image.png" ? f.name : `anh-dan-${Date.now()}.${ext}`, { type: f.type }));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  const productCache = useRef({ framed: new Map<string, { id: string; float?: ClipFloat }>(), cut: new Map<string, ImageBitmap>(), voice: new Map<string, string>() });
  useEffect(() => {
    if (theme === "co-ban") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    localStorage.setItem("sgm-theme", theme);
  }, [theme]);
  // Set to stop a running search for the person in a clip.
  const followCancel = useRef(false);
  // The voice-over being recorded, if any.
  const recorder = useRef<{ rec: MediaRecorder; stream: MediaStream; at: number; chunks: Blob[] } | null>(null);
  const [recording, setRecording] = useState<{ since: number } | null>(null);
  const [selectedAudio, setSelectedAudio] = useState<string | null>(null);
  const [autoCaptions, setAutoCaptions] = useState<AutoState>(null);
  const [selectedCaptions, setSelectedCaptions] = useState<string[]>([]);
  const asrWorker = useRef<Worker | null>(null);
  const asrCancel = useRef<(() => void) | null>(null);
  const exportCancel = useRef(false);
  const [videoExport, setVideoExport] = useState<number | null>(null);
  /** Export with the voice only, so the music can be added from the marketplace's own library. */
  const [noMusic, setNoMusic] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  /** Opens the work saved last time, both sides, the video's files and the sales video dialog. */
  const reopenWork = async (): Promise<boolean> => {
    const draft = await loadDraft<ProductDraft>();
    if (draft && Array.isArray(draft.photos)) {
      productDraft.current = { ...draft, clips: (draft.clips ?? []).map((c) => ({ ...c, url: URL.createObjectURL(c.clip) })) };
    }
    const w = await loadWork();
    if (!w || (!w.image && !w.video)) return false;
    try {
      setBusy("Đang mở lại phần đang làm dở…");
      const infos: Record<string, AssetInfo> = {};
      const open = (bytes?: Uint8Array) => {
        if (!bytes) return null;
        const st = Studio.fromProject(bytes);
        for (const id of st.assetIds()) {
          const png = st.assetPng(id);
          const [width, height] = st.assetSize(id);
          if (png) infos[id] = { url: pngUrl(png), width, height };
        }
        return st;
      };
      const image = open(w.image);
      const video = open(w.video);
      const loaded: Record<string, VideoMedia> = {};
      for (const id of w.media) {
        const m = await loadMedia(id);
        if (!m) continue;
        const file = new File([m.file], m.name, { type: m.file.type || videoType(m.name) });
        try {
          loaded[id] = m.kind === "audio" ? await loadAudio(file, id) : m.kind === "image" ? await loadImage(file, id) : await loadVideo(file, id);
        } catch {
          /* a file that no longer opens is left out */
        }
      }
      markWritten(Object.keys(loaded));
      mediaRef.current = loaded;
      setMedia(loaded);
      studios.current.image = image;
      studios.current.video = video;
      const m: Mode = w.mode === "video" && video ? "video" : image ? "image" : "video";
      setAssets(infos);
      setMode(m);
      setTool(m === "video" ? "media" : "templates");
      setStudio(m === "video" ? video : image);
      setNotice(`Đã mở lại phần đang làm dở lúc ${new Date(w.at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}. Lịch sử Ctrl+Z bắt đầu lại từ đây.`);
      return true;
    } catch {
      return false;
    } finally {
      setBusy(null);
    }
  };

  // Saves the work a few seconds after each change, so closing or rebuilding loses nothing.
  useEffect(() => {
    if (!studio) return;
    const t = window.setTimeout(() => {
      const sides = { ...studios.current, [mode]: studio };
      const files: Record<string, SavedMedia> = {};
      for (const m of Object.values(mediaRef.current)) files[m.id] = { name: m.name, kind: m.kind ?? "video", file: m.file };
      void saveWork(
        {
          at: Date.now(),
          mode,
          ...(sides.image ? { image: new Uint8Array(sides.image.saveProject()) } : {}),
          ...(sides.video ? { video: new Uint8Array(sides.video.saveProject()) } : {}),
          media: Object.keys(files),
        },
        files,
      );
    }, 2500);
    return () => window.clearTimeout(t);
  }, [studio, mode, version, media]);

  // Load the WebAssembly core and the sample banner.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await init();
      // Work left open last time comes back first (autosave.ts).
      if (await reopenWork()) return;
      const s = new Studio(sampleDoc);
      const png = new Uint8Array(await (await fetch(productCarUrl)).arrayBuffer());
      s.addPngAsset("product", png);
      const [w, h] = s.assetSize("product");
      if (!cancelled) {
        setAssets({ product: { url: productCarUrl, width: w, height: h } });
        studios.current.image = s;
        setStudio(s);
      }
    })().catch((e) => setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const doc: SgmDocument | null = useMemo(
    () => (studio ? (JSON.parse(studio.documentJson()) as SgmDocument) : null),
    [studio, version],
  );
  // Ids that no longer exist (after undo, delete or opening a file) drop out of the selection.
  const live = selection.filter((id) => doc?.layers.some((l) => l.id === id));
  const selected = live.length ? live[live.length - 1] : null;
  const layer = doc?.layers.find((l) => l.id === selected) ?? null;
  /** A layer and the rest of its group, the clicked one last. */
  const withGroup = (id: string) => {
    const g = doc?.layers.find((l) => l.id === id)?.group;
    if (!g || !doc) return [id];
    return [...doc.layers.filter((l) => l.group === g && l.id !== id).map((l) => l.id), id];
  };
  const setSelected = (id: string | null) => setSelection(id ? withGroup(id) : []);
  const toggleSelected = (id: string) => {
    const ids = withGroup(id);
    setSelection(live.includes(id) ? live.filter((x) => !ids.includes(x)) : [...live.filter((x) => !ids.includes(x)), ...ids]);
  };

  // Fit the canvas into the stage.
  useEffect(() => {
    if (!doc || !stageRef.current) return;
    const fit = () => {
      const r = stageRef.current!.getBoundingClientRect();
      // A stage squeezed to nothing keeps a small scale rather than 0.
      setFitScale(Math.max(0.05, Math.min((r.width - 96) / doc.width, (r.height - 96) / doc.height, 1)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [doc?.width, doc?.height]);

  // Render with the Rust renderer: the same pixels the PNG export produces.
  useEffect(() => {
    if (!studio || !canvasRef.current || mode === "video" || !(viewScale > 0)) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = viewScale * dpr;
    try {
      // While cropping, the layer is drawn by the crop view instead.
      const rgba = studio.renderRgba(scale, crop?.layerId ?? editing?.id);
      const w = Math.max(1, Math.round(studio.width() * scale));
      const h = Math.max(1, Math.round(studio.height() * scale));
      const canvas = canvasRef.current;
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${studio.width() * viewScale}px`;
      canvas.style.height = `${studio.height() * viewScale}px`;
      canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
    } catch (e) {
      setError(String(e));
    }
  }, [studio, version, viewScale, crop?.layerId, editing?.id, mode]);

  // Video mode: the preview is the current video frame with the layers showing at that moment
  // on top. The layers are drawn by the Rust renderer, and drawn again only when the set of
  // showing layers or the document changes.
  const docRef = useRef(doc);
  docRef.current = doc;
  const overlayCache = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const drawVideoRef = useRef<() => void>(() => {});
  drawVideoRef.current = () => {
    const canvas = canvasRef.current;
    const player = playerRef.current;
    if (mode !== "video" || !studio || !doc || !canvas || !player || !(viewScale > 0)) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = viewScale * dpr;
    const w = Math.max(1, Math.round(doc.width * scale));
    const h = Math.max(1, Math.round(doc.height * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${doc.width * viewScale}px`;
    canvas.style.height = `${doc.height * viewScale}px`;
    const ctx = canvas.getContext("2d")!;
    // A hidden video row shows only the background under the layers.
    const now = isHidden(doc, "video") ? null : player.frame();
    if (now && "tr" in now) {
      drawTransitionFrame(ctx, w, h, doc.background, now.tr.kind, now.p, now.a, now.b);
    } else {
      drawFrame(ctx, w, h, doc.background, now?.pic ?? null);
    }
    const t = player.time;
    // An empty scene of a template shows where the user's video or photo will go.
    const at = clipAt(doc, t);
    const sceneClip = at ? doc.clips![at.index] : null;
    if (sceneClip && !mediaRef.current[sceneClip.asset] && isEmptyScene(sceneClip.asset)) {
      const u = w / 1080;
      ctx.save();
      ctx.strokeStyle = "rgb(255 255 255 / 0.55)";
      ctx.lineWidth = 6 * u;
      ctx.setLineDash([28 * u, 20 * u]);
      ctx.strokeRect(60 * u, 60 * u, w - 120 * u, h - 120 * u);
      ctx.setLineDash([]);
      ctx.fillStyle = "rgb(255 255 255 / 0.85)";
      ctx.textAlign = "center";
      ctx.font = `700 ${64 * u}px "Be Vietnam Pro", sans-serif`;
      ctx.fillText(`Cảnh ${at!.index + 1}`, w / 2, h * 0.42);
      ctx.font = `400 ${40 * u}px "Be Vietnam Pro", sans-serif`;
      ctx.fillText("Thêm video hoặc ảnh vào đây", w / 2, h * 0.42 + 70 * u);
      ctx.restore();
    }
    const hide = crop?.layerId ?? editing?.id ?? "";
    try {
      const key = `${version}|${studio.overlayKey(t)}|${w}x${h}|${hide}`;
      let oc = overlayCache.current;
      if (!oc || oc.key !== key) {
        const rgba = studio.renderOverlayRgba(scale, t, hide || undefined);
        const c = oc?.canvas ?? document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
        oc = overlayCache.current = { key, canvas: c };
      }
      ctx.drawImage(oc.canvas, 0, 0);
    } catch (e) {
      setError(String(e));
    }
  };
  // Redraw after every render in video mode (cheap: the layer picture is cached).
  useEffect(() => drawVideoRef.current());

  // One player for the video document; it tells us when the picture or the time changes.
  const lastTick = useRef(0);
  useEffect(() => {
    if (mode !== "video" || playerRef.current) return;
    const player = new Player(
      () => docRef.current!,
      (id) => mediaRef.current[id],
      () => {
        drawVideoRef.current();
        const now = performance.now();
        // While playing, the playhead follows the player by itself every frame; the rest of the
        // screen (subtitle list, panels) only needs the time a few times a second.
        if (!player.playing || now - lastTick.current > 250) {
          lastTick.current = now;
          setPlayTime(player.time);
          setPlaying(player.playing);
        }
      },
    );
    playerRef.current = player;
  }, [mode]);
  useEffect(() => () => playerRef.current?.dispose(), []);
  const getPlayerTime = useCallback(() => playerRef.current?.time ?? 0, []);

  // The brand logo is an image asset like any other, so layers and saved projects can use it.
  useEffect(() => {
    if (!studio || !brand.logo) return;
    try {
      const png = dataUrlBytes(brand.logo);
      studio.addPngAsset("brand-logo", png);
      const [width, height] = studio.assetSize("brand-logo");
      setAssets((a) => ({ ...a, "brand-logo": { url: brand.logo!, width, height } }));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(String(e));
    }
  }, [studio, brand.logo]);

  const updateBrand = (b: Brand) => {
    setBrand(b);
    const err = saveBrand(b);
    if (err) setError(err);
  };

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const run = useCallback(
    (cmd: Command | Command[] | string) => {
      if (!studio) return false;
      try {
        studio.apply(typeof cmd === "string" ? cmd : JSON.stringify(cmd));
        setError(null);
        setVersion((v) => v + 1);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [studio],
  );

  // For sliders: every change while dragging folds into one undo step.
  const runMerging = useCallback(
    (cmd: Command | Command[], key: string) => {
      if (!studio) return;
      try {
        studio.applyMerging(JSON.stringify(cmd), key);
        setError(null);
        setVersion((v) => v + 1);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [studio],
  );
  const endMerge = useCallback(() => studio?.endMerge(), [studio]);

  const patch = (p: LayerPatch) => layer && run({ op: "update_layer", id: layer.id, patch: p });
  const patchContent = (c: Partial<TextContent> | Partial<ShapeContent>) =>
    layer && patch({ content: { ...contentOf(layer), ...c } as TextContent | ShapeContent });

  const undo = useCallback(() => {
    if (studio?.undo()) setVersion((v) => v + 1);
  }, [studio]);
  const redo = useCallback(() => {
    if (studio?.redo()) setVersion((v) => v + 1);
  }, [studio]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, select");
      if (typing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape" && busy?.startsWith("Đang tìm người")) {
        followCancel.current = true;
        return;
      }
      if (collage && e.key === "Escape") return setCollage(null);
      if (exportOpen && e.key === "Escape") return setExportOpen(false);
      if (mod && e.key.toLowerCase() === "d" && live.length) {
        e.preventDefault();
        return duplicateSel();
      }
      if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        return setZoom((z) => Math.min(8, z * 1.25));
      }
      if (mod && e.key === "-") {
        e.preventDefault();
        return setZoom((z) => Math.max(0.1, z / 1.25));
      }
      if (mod && e.key === "0") {
        e.preventDefault();
        return setZoom(1);
      }
      if (brush) {
        // Undo and redo still work while brushing; other shortcuts don't.
        if (e.key === "Escape" || e.key === "Enter") return setBrush(null);
        if (e.key === "[") return setBrush({ ...brush, size: Math.max(4, Math.round(brush.size / 1.25)) });
        if (e.key === "]") return setBrush({ ...brush, size: Math.min(300, Math.round(brush.size * 1.25)) });
        if (e.key === "Delete" || e.key === "Backspace") return;
      }
      if (crop) {
        if (e.key === "Enter") {
          e.preventDefault();
          applyCrop();
        } else if (e.key === "Escape") {
          setCrop(null);
        }
        return;
      }
      if (mode === "video" && mod) {
        const key = e.key.toLowerCase();
        if (key === "b") {
          e.preventDefault();
          return splitAtPlayhead();
        }
        if (key === "d" && selectedClip && !live.length) {
          e.preventDefault();
          return duplicateClip(selectedClip);
        }
      }
      if (mode === "video" && !mod && !e.altKey) {
        const key = e.key.toLowerCase();
        if (e.key === "?") return setShortcutsOpen((v) => !v);
        if (key === "q" && !e.shiftKey) return trimAtPlayhead("before");
        if (key === "w" && !e.shiftKey) return trimAtPlayhead("after");
        if (e.key === "Home" || e.key === "End") {
          e.preventDefault();
          return seekTo(e.key === "Home" ? 0 : timelineMs(doc!));
        }
        if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !live.length) {
          // Jump to the cut before or after the playhead.
          e.preventDefault();
          const t = playerRef.current?.time ?? 0;
          const cuts = [...clipStarts(doc?.clips ?? []), timelineMs(doc!)];
          const to = e.key === "ArrowUp" ? [...cuts].reverse().find((c) => c < t - 1) : cuts.find((c) => c > t + 1);
          if (to !== undefined) seekTo(to);
          return;
        }
        if (e.key === "Escape" && shortcutsOpen) return setShortcutsOpen(false);
        if (e.key === " ") {
          e.preventDefault();
          if (recording) return stopRecording();
          return togglePlay();
        }
        if (key === "s") return splitAtPlayhead();
        if ((e.key === "Delete" || e.key === "Backspace") && selectedClip && !live.length) return removeClip();
        if ((e.key === "Delete" || e.key === "Backspace") && selectedAudio && !live.length) return removeAudio();
        if ((e.key === "Delete" || e.key === "Backspace") && selectedCaptions.length && !live.length) {
          run({ op: "set_captions", captions: (doc?.captions ?? []).filter((c) => !selectedCaptions.includes(c.id)) });
          setSelectedCaptions([]);
          return;
        }
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !live.length) {
          e.preventDefault();
          const step = e.shiftKey ? 1000 : 1000 / 30;
          return seekTo((playerRef.current?.time ?? 0) + (e.key === "ArrowLeft" ? -step : step));
        }
      }
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && live.length) {
        const ok = run({ op: "batch", label: "Xóa", commands: live.map((id) => ({ op: "remove_layer", id }) as Command) });
        if (ok) setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Ctrl + wheel (and a trackpad pinch) zooms the canvas. React's wheel handler can't stop the
  // browser from zooming the whole page, so this listener is added by hand as non-passive.
  const ready = !!(studio && doc);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(8, Math.max(0.1, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ready]);

  // The product photo for template thumbnails. Kept stable so the thumbnails redraw only when the photo changes.
  const productUrl = assets.product?.url;
  const productPng = useMemo(
    () => (studio && productUrl && studio.assetSize("product").length ? (studio.assetPng("product") ?? null) : null),
    [studio, productUrl],
  );

  if (!studio || !doc) {
    return <div className="loading">{error ?? "Đang tải SGM Studio…"}</div>;
  }

  /** Topmost layer under a canvas point; in video mode only layers showing right now count. */
  const hitAt = (x: number, y: number) =>
    mode === "video" ? studio.hitTestAt(x, y, playerRef.current?.time ?? 0) : studio.hitTest(x, y);

  const toDoc = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / viewScale, y: (e.clientY - r.top) / viewScale };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (crop) return;
    if (brush) {
      const p = toDoc(e);
      (e.target as Element).setPointerCapture(e.pointerId);
      setStrokePts([p.x, p.y]);
      return;
    }
    const p = toDoc(e);
    const id = hitAt(p.x, p.y) ?? null;
    if (e.shiftKey && id) return toggleSelected(id);
    // Clicking a layer that is already selected keeps the whole selection, so it drags together.
    const ids = id ? (live.includes(id) ? live : withGroup(id)) : [];
    setSelection(ids);
    const movable = doc.layers.filter((l) => ids.includes(l.id) && !l.locked);
    if (movable.length) {
      (e.target as Element).setPointerCapture(e.pointerId);
      setDrag({
        ids: movable.map((l) => l.id),
        startX: p.x,
        startY: p.y,
        frames: Object.fromEntries(movable.map((l) => [l.id, l.frame])),
        dx: 0,
        dy: 0,
        guidesX: [],
        guidesY: [],
      });
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (brush) {
      const p = toDoc(e);
      setCursor(p);
      if (strokePts) {
        const [lx, ly] = strokePts.slice(-2);
        // Skip points closer than a quarter of the brush, to keep strokes light.
        if (Math.hypot(p.x - lx, p.y - ly) >= Math.max(1, brush.size / 8)) setStrokePts([...strokePts, p.x, p.y]);
      }
      return;
    }
    if (xform) return moveHandle(e, xform);
    if (!drag) return;
    const p = toDoc(e);
    const box = bounds(Object.values(drag.frames));
    const others = doc.layers.filter((l) => l.visible !== false && !drag.ids.includes(l.id)).map((l) => l.frame);
    const canvasBox = { x: 0, y: 0, w: doc.width, h: doc.height };
    // Alt turns snapping off for fine moves.
    const s = e.altKey
      ? { dx: p.x - drag.startX, dy: p.y - drag.startY, guidesX: [], guidesY: [] }
      : snapMove(box, p.x - drag.startX, p.y - drag.startY, others, canvasBox, 6 / viewScale);
    setDrag({ ...drag, ...s });
    if (Math.abs(s.dx) <= 1 && Math.abs(s.dy) <= 1) return;
    // Move the layers for real while dragging; the whole drag is one undo step.
    onFrame(() =>
      runMerging(
        {
          op: "batch",
          label: "Di chuyển",
          commands: drag.ids.map((id) => {
            const f = drag.frames[id];
            return {
              op: "update_layer",
              id,
              patch: { frame: { ...f, x: Math.round(f.x + s.dx), y: Math.round(f.y + s.dy) } },
            } as Command;
          }),
        },
        `move:${drag.ids.join(",")}:${drag.startX},${drag.startY}`,
      ),
    );
  };
  const onPointerUp = () => {
    if (brush) {
      if (strokePts) paintStroke(strokePts);
      setStrokePts(null);
      return;
    }
    if (xform) {
      flushFrame();
      endMerge();
      setXform(null);
      return;
    }
    if (drag) {
      flushFrame();
      endMerge();
    }
    setDrag(null);
  };

  const onHandleDown = (handle: string) => (e: React.PointerEvent) => {
    if (!layer || layer.locked) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toDoc(e);
    setXform({
      id: layer.id,
      mode: handle === "rot" ? "rotate" : "resize",
      handle,
      startX: p.x,
      startY: p.y,
      frame: layer.frame,
      rotation: layer.rotation ?? 0,
      fontSize: layer.type === "text" ? layer.font_size : undefined,
    });
  };

  /** Resize or rotate the selected layer while a handle is dragged. */
  const moveHandle = (e: React.PointerEvent, x: Xform) => {
    const target = doc.layers.find((l) => l.id === x.id);
    if (!target) return;
    const p = toDoc(e);
    const f = x.frame;
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    let patch: LayerPatch;
    if (x.mode === "rotate") {
      let a = (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      else {
        const near = Math.round(a / 45) * 45;
        if (Math.abs(a - near) < 3) a = near;
      }
      a = ((((a + 180) % 360) + 360) % 360) - 180;
      patch = { rotation: Math.round(a * 10) / 10 };
    } else {
      const [sx, sy] = HANDLE_SIGNS[x.handle];
      const th = (x.rotation * Math.PI) / 180;
      const [cos, sin] = [Math.cos(th), Math.sin(th)];
      const dx = p.x - x.startX;
      const dy = p.y - x.startY;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      let nw = sx ? Math.max(8, f.w + sx * lx) : f.w;
      let nh = sy ? Math.max(8, f.h + sy * ly) : f.h;
      // Corners keep the proportions of pictures, stickers and text (Shift does it for shapes).
      const corner = sx !== 0 && sy !== 0;
      const keep = corner && (target.type !== "shape" || e.shiftKey);
      let k = 1;
      if (keep) {
        k = Math.max(nw / f.w, nh / f.h);
        nw = f.w * k;
        nh = f.h * k;
      }
      // The opposite edge or corner stays where it was.
      const ax = cx + (-sx * f.w * cos) / 2 - (-sy * f.h * sin) / 2;
      const ay = cy + (-sx * f.w * sin) / 2 + (-sy * f.h * cos) / 2;
      const ncx = ax + (sx * nw * cos) / 2 - (sy * nh * sin) / 2;
      const ncy = ay + (sx * nw * sin) / 2 + (sy * nh * cos) / 2;
      const frame = {
        x: Math.round(ncx - nw / 2),
        y: Math.round(ncy - nh / 2),
        w: Math.round(nw),
        h: Math.round(nh),
      };
      patch = { frame };
      if (target.type === "text" && corner && x.fontSize) {
        patch.content = { ...(contentOf(target) as TextContent), font_size: Math.max(4, Math.round(x.fontSize * k)) };
      }
    }
    onFrame(() =>
      runMerging({ op: "update_layer", id: x.id, patch }, `xform:${x.id}:${x.handle}:${x.startX},${x.startY}`),
    );
  };

  const duplicateSel = () => {
    const sel = doc.layers.filter((l) => live.includes(l.id));
    if (!sel.length) return;
    const groups = new Map<string, string>();
    const used = new Set(doc.layers.map((l) => l.group).filter(Boolean));
    const taken = new Set(doc.layers.map((l) => l.id));
    const copies = sel.map((l) => {
      let id = `${l.id}-ban-sao`;
      for (let n = 2; taken.has(id); n++) id = `${l.id}-ban-sao-${n}`;
      taken.add(id);
      let group = "";
      if (l.group) {
        if (!groups.has(l.group)) {
          let n = 1;
          while (used.has(`nhom-${n}`)) n++;
          used.add(`nhom-${n}`);
          groups.set(l.group, `nhom-${n}`);
        }
        group = groups.get(l.group)!;
      }
      return { ...l, id, group, name: l.name ? `${l.name} (bản sao)` : undefined, frame: { ...l.frame, x: l.frame.x + 24, y: l.frame.y + 24 } };
    });
    if (run({ op: "batch", label: "Nhân đôi", commands: copies.map((layer) => ({ op: "add_layer", layer }) as Command) }))
      setSelection(copies.map((c) => c.id));
  };

  const removeSel = () => {
    if (!live.length) return;
    if (run({ op: "batch", label: "Xóa", commands: live.map((id) => ({ op: "remove_layer", id }) as Command) }))
      setSelected(null);
  };

  const commitEdit = () => {
    if (!editing) return;
    const target = doc.layers.find((l) => l.id === editing.id);
    if (target?.type === "text" && editing.text !== target.text) {
      run({ op: "update_layer", id: editing.id, patch: { text: editing.text } });
    }
    setEditing(null);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (crop || brush) return;
    const r = canvasRef.current!.getBoundingClientRect();
    const id = hitAt((e.clientX - r.left) / viewScale, (e.clientY - r.top) / viewScale);
    const hit = doc.layers.find((l) => l.id === id);
    if (hit?.type === "text" && !hit.locked) {
      setSelection([hit.id]);
      setEditing({ id: hit.id, text: hit.text });
    } else if (hit?.type === "image") {
      setSelection([hit.id]);
      beginCrop(hit as Layer & ImageContent);
    }
  };

  const imageLayer = layer?.type === "image" ? (layer as Layer & ImageContent) : null;

  const beginCrop = (target: (Layer & ImageContent) | null = imageLayer) => {
    if (!target) return;
    let info = assets[target.asset];
    if (!info) {
      // Images made by the brush get their preview URL only when needed.
      const png = studio.assetPng(target.asset);
      const [width, height] = studio.assetSize(target.asset);
      if (!png) return setError("Chưa có ảnh gốc để cắt");
      info = { url: pngUrl(png), width, height };
      setAssets((a) => ({ ...a, [target.asset]: info! }));
    }
    if (target.rotation) return setError("Đưa góc xoay về 0 rồi hãy cắt ảnh");
    if (target.flip_x || target.flip_y) return setError("Bỏ lật ảnh rồi hãy cắt ảnh");
    setCrop(startCrop(target.id, target.frame, target, info.width, info.height));
  };

  function applyCrop() {
    if (!crop || !studio) return;
    const target = doc?.layers.find((l) => l.id === crop.layerId);
    if (target?.type === "image") {
      const { crop: c, frame } = finishCrop(crop);
      const full = c.x <= 0 && c.y <= 0 && c.w >= 1 && c.h >= 1;
      const content: ImageContent = { ...(contentOf(target) as ImageContent), fit: "fill" };
      if (full) delete content.crop;
      else content.crop = c;
      run({ op: "update_layer", id: target.id, patch: { frame, content } });
    }
    setCrop(null);
  }

  const resetCrop = () => crop && setCrop({ ...crop, box: { ...crop.full }, ratio: null });

  const cutOutBackground = async () => {
    if (!imageLayer || busy) return;
    const target = imageLayer;
    const [w, h] = studio.assetSize(target.asset);
    if (!w) return setError("Chưa có ảnh gốc để tách nền");
    setBusy("Đang tách nền… lần đầu cần tải model khoảng 5 MB");
    try {
      const out = await removeBackground(w, h, studio.assetRgba(target.asset));
      const id = studio.freeAssetId(`${target.asset.replace(/-nobg(-\d+)?$/, "")}-nobg`);
      studio.addRgbaAsset(id, w, h, out);
      const png = studio.assetPng(id);
      if (png) setAssets((a) => ({ ...a, [id]: { url: pngUrl(png), width: w, height: h } }));
      run({
        op: "update_layer",
        id: target.id,
        patch: { content: { ...(contentOf(target) as ImageContent), asset: id } },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  function paintStroke(points: number[]) {
    if (!brush || !studio) return;
    const target = doc?.layers.find((l) => l.id === brush.layerId);
    if (target?.type !== "image") return setBrush(null);
    try {
      const id = studio.brushLayer(target.id, new Float32Array(points), brush.size / 2, brush.hardness, brush.mode);
      run({
        op: "update_layer",
        id: target.id,
        patch: { content: { ...(contentOf(target) as ImageContent), asset: id } },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const beginBrush = () => {
    if (!imageLayer) return;
    const restore = studio.canRestore(imageLayer.asset);
    setCrop(null);
    setBrush({ layerId: imageLayer.id, mode: restore ? "restore" : "erase", size: 40, hardness: 0.6 });
  };

  const addSticker = (id: string) => {
    const st = STICKERS.find((x) => x.id === id);
    if (!st) return;
    add({ id: studio.nextId(st.id), name: st.name, frame: center(240, 240), ...st.content });
  };

  const onCropPointerDown = (handle: Handle) => (e: React.PointerEvent) => {
    if (!crop) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setCropDrag({ handle, x: e.clientX, y: e.clientY, start: crop.box });
  };
  const onCropPointerMove = (e: React.PointerEvent) => {
    if (!crop || !cropDrag) return;
    const dx = (e.clientX - cropDrag.x) / viewScale;
    const dy = (e.clientY - cropDrag.y) / viewScale;
    setCrop({ ...crop, box: dragBox(crop, cropDrag.start, cropDrag.handle, dx, dy) });
  };

  const add = (l: Layer) => {
    if (mode === "video" && !l.time) {
      const total = timelineMs(doc);
      const t = Math.round(playerRef.current?.time ?? 0);
      if (total > 0) {
        const start = t >= total - 500 ? 0 : t;
        l = { ...l, time: { start_ms: start, end_ms: Math.min(total, start + 3000) } };
      }
    }
    if (run({ op: "add_layer", layer: l })) setSelected(l.id);
  };

  // ---- Video mode -------------------------------------------------------------------------

  /** `count` ids like `doan-3` that no clip or layer uses yet. */
  const freeIds = (prefix: string, count: number) => {
    const used = new Set([...doc.layers.map((l) => l.id), ...(doc.clips ?? []).map((c) => c.id)]);
    const out: string[] = [];
    for (let n = 1; out.length < count; n++) if (!used.has(`${prefix}-${n}`)) out.push(`${prefix}-${n}`);
    return out;
  };

  const switchMode = (m: Mode) => {
    if (m === mode) return;
    playerRef.current?.pause();
    studios.current[mode] = studio;
    let next = studios.current[m];
    if (!next) {
      next = new Studio(m === "video" ? NEW_VIDEO : sampleDoc);
      studios.current[m] = next;
    }
    // Pictures live in each side's renderer; bring over the ones only the other side has.
    for (const id of studio.assetIds()) {
      if (next.assetSize(id).length) continue;
      const png = studio.assetPng(id);
      if (png) next.addPngAsset(id, png);
    }
    setSelection([]);
    setSelectedClip(null);
    setSelectedAudio(null);
    setCrop(null);
    setBrush(null);
    setCollage(null);
    setEditing(null);
    setExportOpen(false);
    setTool(m === "video" ? "media" : "templates");
    setZoom(1);
    overlayCache.current = null;
    setMode(m);
    setStudio(next);
    setVersion((v) => v + 1);
  };

  const seekTo = (t: number) => {
    setEditing(null);
    playerRef.current?.seek(Math.round(t));
  };
  const togglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    setEditing(null);
    if (p.playing) p.pause();
    else p.play();
  };

  /**
   * Builds a short vertical sales video from product photos: frames each photo for 9:16
   * (optionally cut out onto the style's colours), reads the script aloud with the chosen voice,
   * and lays out scenes, text, voice and subtitles as one undo step.
   */
  const makeProductVideo = async (r: ProductVideoRequest) => {
    if (!doc || busy) return;
    playerRef.current?.pause();
    const style = productStyle(r.info.style);
    const have = new Set(Object.keys(mediaRef.current));
    const freeMedia = (base: string) => {
      let n = 1;
      while (have.has(`${base}-${n}`)) n++;
      have.add(`${base}-${n}`);
      return `${base}-${n}`;
    };
    const added: VideoMedia[] = [];
    try {
      // 1. Photos, framed for the vertical video. A photo framed before in the same way is reused.
      const cache = productCache.current;
      const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
      const photos: string[] = [];
      const floats: (ClipFloat | undefined)[] = [];
      for (let i = 0; i < r.photos.length; i++) {
        const f = r.photos[i];
        // A whole scene (made by Gemini, say) keeps its picture: no cut-out, no style background.
        // Without the cut-out, every photo is laid in whole the same way.
        // A photo with a Gemini clip shows the clip; its still is only a fallback, so no cut-out.
        const scene = !!r.scenes?.[i] || !r.cutout || !!r.clips?.[i];
        const key = `${fileKey(f)}|${style.id}|${scene ? "scene" : "cut"}`;
        const had = cache.framed.get(key);
        if (had && mediaRef.current[had.id] && (!had.float || mediaRef.current[had.float.asset])) {
          photos.push(had.id);
          floats.push(had.float);
          continue;
        }
        setBusy(`Đang dựng ảnh ${i + 1}/${r.photos.length}${!scene ? " (tách nền, lần đầu tải model khoảng 5 MB)" : ""}…`);
        const bitmap = await createImageBitmap(f, { imageOrientation: "from-image" });
        if (scene) {
          const id = freeMedia("photo");
          added.push(await loadImage(new File([await frameScene(bitmap)], `canh-${i + 1}.png`, { type: "image/png" }), id));
          cache.framed.set(key, { id });
          photos.push(id);
          floats.push(undefined);
          continue;
        }
        let cut = cache.cut.get(fileKey(f));
        if (!cut) {
          // The cut-out runs on a copy no bigger than 1024 px, then is trimmed to the product.
          const k = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
          const w = Math.max(1, Math.round(bitmap.width * k));
          const h = Math.max(1, Math.round(bitmap.height * k));
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const g = c.getContext("2d")!;
          g.drawImage(bitmap, 0, 0, w, h);
          const px = g.getImageData(0, 0, w, h);
          const out = await removeBackground(w, h, new Uint8Array(px.data.buffer.slice(0)));
          cut = await trimmedBitmap(out, w, h);
          cache.cut.set(fileKey(f), cut);
        }
        // A cut-out product hovers over its own background, so the scene has depth.
        const framed = await framePhoto(bitmap, style, cut, true);
        const id = freeMedia("photo");
        added.push(await loadImage(new File([framed.frame], `san-pham-${i + 1}.png`, { type: "image/png" }), id));
        let float: ClipFloat | undefined;
        if (framed.product) {
          const pid = freeMedia("photo");
          added.push(await loadImage(new File([framed.product.blob], `san-pham-${i + 1}-noi.png`, { type: "image/png" }), pid));
          float = { asset: pid, x: framed.product.x, y: framed.product.y, w: framed.product.w, h: framed.product.h };
        }
        cache.framed.set(key, { id, float });
        photos.push(id);
        floats.push(float);
      }
      // The clips Gemini made of some photos: shown in their place.
      const videos: ({ asset: string; ms: number } | null)[] = [];
      for (let i = 0; i < r.photos.length; i++) {
        const c = r.clips?.[i];
        if (!c) {
          videos.push(null);
          continue;
        }
        const key = `clip|${fileKey(c)}`;
        let id = cache.framed.get(key)?.id;
        if (!id || !mediaRef.current[id]) {
          setBusy(`Đang nạp cảnh động ${i + 1}…`);
          const m = await loadVideo(c, freeMedia("video"));
          added.push(m);
          id = m.id;
          cache.framed.set(key, { id });
        }
        const ms = mediaRef.current[id]?.duration_ms ?? added.find((m) => m.id === id)?.duration_ms ?? 0;
        videos.push(ms ? { asset: id, ms } : null);
      }
      // 2. The voice: the whole story read in one take, so it flows; where each line is said
      // comes from the take's pauses. The same story in the same voice is read once.
      const voices: string[] = [];
      let lens: number[] = r.lines.map((l) => estimateMs(l.text));
      let take: { asset: string; ms: number; spans: { start: number; end: number }[] } | undefined;
      if (r.voice) {
        setBusy("Đang tạo giọng đọc cả câu chuyện…");
        const texts = r.lines.map((l) => l.text);
        // With a voice model that reads them, each line carries its mood as an audio tag.
        const tags = readsTags(r.voice) ? r.lines.map((l) => cleanTag(l.tag)) : undefined;
        const m = await voiceFor(storyText(texts, tags), r.voice, 1);
        const sound = m.sound;
        // Without the decoded sound (never expected), the lines share the take by their length.
        const spans = sound
          ? alignLines(sound.getChannelData(0), sound.sampleRate, texts)
          : alignLines(new Float32Array(Math.round(m.duration_ms * 48)).fill(0.2), 48000, texts);
        take = { asset: m.id, ms: m.duration_ms, spans };
        lens = spans.map((t) => t.end - t.start);
      }
      // A song under the voice, if the owner picked one.
      let music: { asset: string; ms: number } | undefined;
      if (r.music) {
        const key = `music|${fileKey(r.music)}`;
        let id = cache.framed.get(key)?.id;
        if (!id || !mediaRef.current[id]) {
          setBusy("Đang nạp nhạc nền…");
          const m = await loadAudio(r.music, freeMedia("music"));
          added.push(m);
          id = m.id;
          cache.framed.set(key, { id });
        }
        const ms = mediaRef.current[id]?.duration_ms ?? added.find((m) => m.id === id)?.duration_ms ?? 0;
        if (ms) music = { asset: id, ms };
      }
      const next = { ...mediaRef.current, ...Object.fromEntries(added.map((m) => [m.id, m])) };
      mediaRef.current = next;
      setMedia(next);
      // 3. Everything into the project, one undo step.
      const commands = productVideoCommands({
        info: r.info,
        lines: r.lines,
        lens,
        photos,
        floats,
        videos,
        voices,
        ...(r.board ? { board: r.board } : {}),
        ...(take ? { take } : {}),
        ...(music ? { music } : {}),
        current: { clips: (doc.clips ?? []).map((c) => c.id), audio: (doc.audio ?? []).map((a) => a.id), layers: doc.layers.map((l) => l.id) },
      });
      if (run({ op: "batch", label: "Video từ ảnh sản phẩm", commands })) {
        setProductOpen(false);
        setSelectedClip(null);
        setSelectedAudio(null);
        setSelection([]);
        setSelectedCaptions([]);
        playerRef.current?.seek(0);
        // The real length now the voice is measured: say so if it is outside what holds people.
        const len = videoLength(lineTimes(lens, r.lines));
        const warn = checkVideo({ info: r.info, lines: r.lines, photos: r.photos.length, lengthMs: len }).warnings.find((w) => w.startsWith("Video khoảng"));
        setNotice(`Đã dựng video ${Math.round(len / 1000)} giây, ${r.lines.length} câu. Bấm Phát để xem. Ctrl+Z để bỏ.${warn ? ` ${warn}` : ""}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Starts the video over from a template: its empty scenes, text and timing (one undo step). */
  const applyVideoTemplate = (t: VideoTemplate) => {
    if (!doc) return;
    playerRef.current?.pause();
    const commands = templateCommands(
      t,
      { clips: (doc.clips ?? []).map((c) => c.id), audio: (doc.audio ?? []).map((a) => a.id), layers: doc.layers.map((l) => l.id) },
      { width: doc.width, height: doc.height },
    );
    if (run({ op: "batch", label: `Mẫu ${t.name}`, commands })) {
      setSelectedClip("canh-1");
      setSelectedAudio(null);
      setSelection([]);
      setSelectedCaptions([]);
      playerRef.current?.seek(0);
      setNotice(`Mẫu ${t.name}: thêm video hoặc ảnh, chúng lần lượt vào ${t.scenes.length} cảnh trống. Ctrl+Z để bỏ mẫu.`);
    }
  };

  /** Commands that put a video or photo into an empty scene, keeping the scene's length when it can. */
  const fillSceneCommand = (clip: Clip, m: VideoMedia): Command => {
    const len = clip.out_ms - clip.in_ms;
    return {
      op: "update_clip",
      id: clip.id,
      asset: m.id,
      in_ms: 0,
      out_ms: m.kind === "image" ? len : Math.max(100, Math.min(len, m.duration_ms)),
    };
  };

  /** Fills the empty scenes in order with these files; returns the files left over. */
  const fillScenes = (items: VideoMedia[]): VideoMedia[] => {
    const empty = (doc?.clips ?? []).filter((c) => isEmptyScene(c.asset) && !mediaRef.current[c.asset]);
    const usable = items.filter((m) => m.kind === "image" || m.duration_ms >= 100);
    const n = Math.min(empty.length, usable.length);
    if (!n) return items;
    const commands = empty.slice(0, n).map((c, i) => fillSceneCommand(c, usable[i]));
    if (run({ op: "batch", label: "Thêm vào cảnh", commands })) {
      const left = empty.length - n;
      setNotice(left ? `Còn ${left} cảnh trống, thêm tiếp video hoặc ảnh nhé.` : "Đã đủ cảnh. Bấm Phát để xem, sửa chữ trên khung nếu cần.");
      return usable.slice(n);
    }
    return items;
  };

  /** Puts these videos at the end of the main track. */
  const appendClips = (items: VideoMedia[]) => {
    const usable = items.filter((m) => m.duration_ms >= 100);
    if (!usable.length) return;
    const ids = freeIds("doan", usable.length);
    run({
      op: "batch",
      label: "Thêm video",
      commands: usable.map(
        (m, i) =>
          ({
            op: "add_clip",
            clip:
              m.kind === "image"
                ? // A photo shows for a few seconds with a slow zoom, so it doesn't sit still.
                  { id: ids[i], asset: m.id, in_ms: 0, out_ms: PHOTO_MS, zoom: "in" }
                : { id: ids[i], asset: m.id, in_ms: 0, out_ms: m.duration_ms },
          }) as Command,
      ),
    });
  };

  /** Reads picked videos and photos into the media store. */
  const loadPicked = async (files: File[]): Promise<VideoMedia[]> => {
    const have = new Set(Object.keys(mediaRef.current));
    const added: VideoMedia[] = [];
    for (const f of files) {
      const photo = (f.type || videoType(f.name)).startsWith("image/");
      const base = photo ? "photo" : "video";
      let n = have.size + 1;
      while (have.has(`${base}-${n}`)) n++;
      have.add(`${base}-${n}`);
      added.push(photo ? await loadImage(f, `${base}-${n}`) : await loadVideo(f, `${base}-${n}`));
    }
    const next = { ...mediaRef.current, ...Object.fromEntries(added.map((m) => [m.id, m])) };
    mediaRef.current = next;
    setMedia(next);
    return added;
  };

  const addVideos = async () => {
    const files = await pickFiles("video/*,image/*", true);
    if (!files.length) return;
    setBusy("Đang đọc video…");
    try {
      appendClips(fillScenes(await loadPicked(files)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Puts one picked video or photo into the selected empty scene. */
  const fillSelectedScene = async () => {
    const clip = doc?.clips?.find((c) => c.id === selectedClip);
    if (!clip) return;
    const files = await pickFiles("video/*,image/*", false);
    if (!files.length) return;
    setBusy("Đang đọc video…");
    try {
      const [m] = await loadPicked(files.slice(0, 1));
      if (m) run(fillSceneCommand(clip, m));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const splitAtPlayhead = () => {
    const t = Math.round(playerRef.current?.time ?? 0);
    const at = clipAt(doc, t);
    if (!at) return;
    const clip = doc.clips![at.index];
    const len = clipLen(clip);
    if (t - at.start < 100 || at.start + len - t < 100) {
      setNotice("Đưa vạch xem vào giữa một đoạn rồi bấm Tách");
      return;
    }
    run({ op: "split_clip", id: clip.id, at_ms: t, new_id: freeIds("doan", 1)[0] });
  };

  const removeClip = () => {
    if (!selectedClip) return;
    if (run({ op: "remove_clip", id: selectedClip })) setSelectedClip(null);
  };

  /** Lays these sounds one after another on the music track, from the playhead. */
  const placeMusic = (items: VideoMedia[]) => {
    const total = timelineMs(doc);
    let at = Math.round(playerRef.current?.time ?? 0);
    if (total && at >= total - 100) at = 0;
    const commands: Command[] = [];
    const ids = freeIds("nhac", items.length);
    items.forEach((m, i) => {
      // Fill the video from here; with no video yet, use the whole song.
      const room = total ? Math.max(1000, total - at) : m.duration_ms;
      const len = Math.max(100, Math.min(m.duration_ms, room));
      commands.push({
        op: "add_audio",
        item: { id: ids[i], asset: m.id, start_ms: at, in_ms: 0, out_ms: len, fade_out_ms: len >= 3000 ? 1500 : 0 },
      });
      at += len;
    });
    if (commands.length && run({ op: "batch", label: "Thêm nhạc", commands })) setSelectedAudio(ids[0]);
  };

  const addMusic = async () => {
    const files = await pickFiles("audio/*,.mp3,.m4a,.wav,.ogg,.aac,.flac", true);
    if (!files.length) return;
    setBusy("Đang đọc nhạc…");
    try {
      const have = new Set(Object.keys(mediaRef.current));
      const added: VideoMedia[] = [];
      for (const f of files) {
        let n = 1;
        while (have.has(`song-${n}`)) n++;
        have.add(`song-${n}`);
        added.push(await loadAudio(f, `song-${n}`));
      }
      const next = { ...mediaRef.current, ...Object.fromEntries(added.map((m) => [m.id, m])) };
      mediaRef.current = next;
      setMedia(next);
      placeMusic(added);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Voice-over: records the microphone while the video plays from the playhead, then puts the
   * recording on the sound track where it started. The sound never leaves the computer.
   */
  /** Copies a result into the library, quietly; a failed copy never stops the work. */
  const keepInLibrary = async (folder: string, name: string, data: Blob | Uint8Array) => {
    try {
      if (await saveToLibrary(folder, name, data)) setLibraryTick((t) => t + 1);
    } catch {
      /* no library, or no permission this visit */
    }
  };

  /** Puts a library file into the design (Hình) or the video (pictures and clips on the main track, sounds on the sound row). */
  const applyLibraryEntry = async (e: LibEntry) => {
    if (!doc || busy) return;
    try {
      if (mode !== "video") {
        if (e.kind !== "image") return setNotice("Video và nhạc dùng ở chế độ Video");
        await addImage(await readLibrary(e));
        return;
      }
      setBusy(`Đang đọc ${e.name}…`);
      const key = `${e.path}|${e.modified}`;
      let m = mediaRef.current[libMedia.current.get(key) ?? ""];
      if (!m) {
        const file = await readLibrary(e);
        if (e.kind === "audio") {
          let k = 1;
          const base = e.path.startsWith(`${LIB_FOLDERS.voice}/`) ? "voice" : "music";
          while (mediaRef.current[`${base}-${k}`]) k++;
          m = await loadAudio(file, `${base}-${k}`);
          const next = { ...mediaRef.current, [m.id]: m };
          mediaRef.current = next;
          setMedia(next);
        } else {
          [m] = await loadPicked([file]);
        }
        libMedia.current.set(key, m.id);
      }
      if (m.kind === "audio") {
        if (m.id.startsWith("voice-")) {
          const at = Math.round(playerRef.current?.time ?? 0);
          const [id] = freeAudioIds(1);
          run({ op: "add_audio", item: { id, asset: m.id, start_ms: at, in_ms: 0, out_ms: m.duration_ms } });
        } else placeMusic([m]);
      } else appendClips(fillScenes([m]));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  /** One line read aloud, as a sound file in the media store; the same line in the same voice is read once. */
  const voiceFor = async (text: string, v: VoiceSettings, n: number): Promise<VideoMedia> => {
    const { elKey: _a, fptKey: _b, googleKey: _c, elVoiceName: _d, ...how } = v;
    const key = JSON.stringify([how, text.trim()]);
    const had = productCache.current.voice.get(key);
    if (had && mediaRef.current[had]) return mediaRef.current[had];
    const blob = await speak(text, v);
    let k = 1;
    while (mediaRef.current[`voice-${k}`]) k++;
    const m = await loadAudio(new File([blob], `giong-doc-${n}.mp3`, { type: "audio/mpeg" }), `voice-${k}`);
    const next = { ...mediaRef.current, [m.id]: m };
    mediaRef.current = next;
    setMedia(next);
    productCache.current.voice.set(key, m.id);
    void keepInLibrary(LIB_FOLDERS.voice, `${slug(text)}.mp3`, blob);
    return m;
  };

  /**
   * Makes the voices for several lines ahead, in one go, when ElevenLabs goes through Claude
   * Code: one run for all the lines is much quicker than one per line. Lines already made are
   * skipped; `voiceFor` then finds them all made.
   */
  const prefetchVoices = async (texts: string[], v: VoiceSettings) => {
    if (!viaClaude(v)) return;
    const { elKey: _a, fptKey: _b, googleKey: _c, elVoiceName: _d, ...how } = v;
    const keyOf = (t: string) => JSON.stringify([how, t.trim()]);
    const todo = [...new Set(texts.map((t) => t.trim()).filter(Boolean))].filter((t) => {
      const had = productCache.current.voice.get(keyOf(t));
      return !(had && mediaRef.current[had]);
    });
    for (let start = 0; start < todo.length; start += 20) {
      const part = todo.slice(start, start + 20);
      setBusy(`Claude Code đang tạo ${todo.length} câu giọng đọc bằng ElevenLabs, chừng vài phút…`);
      const blobs = await speakViaClaude(part, v);
      for (let i = 0; i < part.length; i++) {
        let k = 1;
        while (mediaRef.current[`voice-${k}`]) k++;
        const m = await loadAudio(new File([blobs[i]], `giong-doc-${start + i + 1}.mp3`, { type: "audio/mpeg" }), `voice-${k}`);
        mediaRef.current = { ...mediaRef.current, [m.id]: m };
        productCache.current.voice.set(keyOf(part[i]), m.id);
        void keepInLibrary(LIB_FOLDERS.voice, `${slug(part[i])}.mp3`, blobs[i]);
      }
      setMedia(mediaRef.current);
    }
  };

  /** Reads a line aloud and puts it on the sound row at the playhead. */
  const speakAt = async (text: string, v: VoiceSettings) => {
    if (!doc || busy) return;
    setBusy("Đang tạo giọng đọc…");
    try {
      const at = Math.round(playerRef.current?.time ?? 0);
      const m = await voiceFor(text, v, 1);
      const [id] = freeAudioIds(1);
      if (run({ op: "add_audio", item: { id, asset: m.id, start_ms: at, in_ms: 0, out_ms: m.duration_ms } })) {
        setSelectedAudio(id);
        setNotice("Đã thêm giọng đọc ở vạch xem. Kéo để dời, Ctrl+Z để bỏ.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Reads every subtitle line aloud, each one starting with its line (one undo step). */
  const readCaptions = async (v: VoiceSettings) => {
    if (!doc || busy) return;
    const caps = (doc.captions ?? []).filter((c) => c.text.trim());
    if (!caps.length) return;
    try {
      await prefetchVoices(
        caps.map((c) => c.text.replace(/\n/g, " ")),
        v,
      );
      const ids = freeAudioIds(caps.length);
      const commands: Command[] = [];
      for (let i = 0; i < caps.length; i++) {
        setBusy(`Đang đọc phụ đề ${i + 1}/${caps.length}…`);
        const m = await voiceFor(caps[i].text.replace(/\n/g, " "), v, i + 1);
        // A line already read at that moment (a sales video's own voice) isn't read twice.
        if ((doc.audio ?? []).some((x) => x.asset === m.id && Math.abs(x.start_ms - caps[i].start_ms) < 100)) continue;
        commands.push({ op: "add_audio", item: { id: ids[i], asset: m.id, start_ms: caps[i].start_ms, in_ms: 0, out_ms: m.duration_ms } });
      }
      if (!commands.length) setNotice("Các dòng phụ đề đã có giọng đọc rồi.");
      else if (run({ op: "batch", label: "Đọc phụ đề", commands })) setNotice(`Đã đọc ${commands.length} dòng phụ đề thành giọng. Ctrl+Z để bỏ.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Free ids for new sounds on the sound row. */
  const freeAudioIds = (count: number) => {
    const used = new Set((doc?.audio ?? []).map((a) => a.id));
    const out: string[] = [];
    for (let n = 1; out.length < count; n++) if (!used.has(`giong-${n}`)) out.push(`giong-${n}`);
    return out;
  };

  const startRecording = async () => {
    if (recorder.current || !doc) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError("Không mở được micro. Kiểm tra quyền dùng micro của app trong cài đặt máy rồi thử lại.");
      return;
    }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const total = timelineMs(doc);
    let at = Math.round(playerRef.current?.time ?? 0);
    if (total && at >= total - 100) at = 0;
    const r = { rec, stream, at, chunks: [] as Blob[] };
    rec.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    rec.onstop = () => void finishRecording(r);
    recorder.current = r;
    rec.start(250);
    setRecording({ since: performance.now() });
    // The video plays along so the voice can follow it; headphones keep its sound out of the mic.
    if (total) {
      playerRef.current?.seek(at);
      playerRef.current?.play();
    }
  };
  const stopRecording = () => {
    const r = recorder.current;
    if (!r) return;
    playerRef.current?.pause();
    if (r.rec.state !== "inactive") r.rec.stop();
    for (const t of r.stream.getTracks()) t.stop();
  };
  const finishRecording = async (r: { rec: MediaRecorder; at: number; chunks: Blob[] }) => {
    recorder.current = null;
    setRecording(null);
    const type = r.rec.mimeType || "audio/webm";
    if (!r.chunks.length) return;
    setBusy("Đang lưu giọng đọc…");
    try {
      const have = new Set(Object.keys(mediaRef.current));
      let n = 1;
      while (have.has(`voice-${n}`)) n++;
      const ext = type.includes("mp4") ? "m4a" : "webm";
      const file = new File([new Blob(r.chunks, { type })], `giong-doc-${n}.${ext}`, { type });
      const m = await loadAudio(file, `voice-${n}`);
      const next = { ...mediaRef.current, [m.id]: m };
      mediaRef.current = next;
      setMedia(next);
      const id = freeIds("giong-doc", 1)[0];
      const len = Math.max(100, m.duration_ms);
      if (run({ op: "add_audio", item: { id, asset: m.id, start_ms: r.at, in_ms: 0, out_ms: len } })) {
        setSelectedAudio(id);
        setNotice(`Đã thêm giọng đọc ${formatTime(len)} trên dòng âm thanh. Ctrl+Z để bỏ.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const removeAudio = () => {
    if (!selectedAudio) return;
    if (run({ op: "remove_audio", id: selectedAudio })) setSelectedAudio(null);
  };

  const importSrt = async () => {
    const [file] = await pickFiles(".srt,text/plain");
    if (!file) return;
    const captions = JSON.parse(Studio.captionsFromSrt(await file.text())) as Caption[];
    if (!captions.length) {
      setError(`Không đọc được dòng phụ đề nào trong ${file.name}`);
      return;
    }
    // Keep the ids unique next to the layers and clips.
    const used = new Set([...doc.layers.map((l) => l.id), ...(doc.clips ?? []).map((c) => c.id), ...(doc.audio ?? []).map((a) => a.id)]);
    let n = 1;
    for (const c of captions) {
      while (used.has(`cap-${n}`)) n++;
      c.id = `cap-${n++}`;
    }
    if (run({ op: "set_captions", captions })) setNotice(`Đã nhập ${captions.length} dòng phụ đề từ ${file.name}`);
  };

  /** Listens to the clips on this computer and fills in the subtitles. */
  const runAutoCaptions = async (model: string, language: SpeechLanguage) => {
    playerRef.current?.pause();
    setAutoCaptions({ stage: "preparing", progress: 0, loaded: 0, total: 0 });
    setBusy("Đang lấy tiếng từ các đoạn video…");
    const d = doc;
    const s = studio;
    try {
      const audio = await speechAudio(d, (id) => mediaRef.current[id]);
      if (!audio) {
        setAutoCaptions(null);
        setNotice("Các đoạn video không có tiếng nói để chép thành phụ đề");
        return;
      }
      const worker = (asrWorker.current ??= new Worker(new URL("./asr.worker.ts", import.meta.url), { type: "module" }));
      const chunks = await new Promise<{ timestamp: [number, number | null]; text: string }[]>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<AsrMessage>) => {
          const m = e.data;
          if (m.type === "download") {
            // The model reports every few kilobytes; show whole megabytes so the text stays calm.
            const text = `Đang tải model nhận giọng (chỉ lần đầu): ${Math.round(m.loaded / 1e6)} / ${Math.round(m.total / 1e6) || "?"} MB`;
            setBusy((b) => (b === text ? b : text));
          } else if (m.type === "listening") {
            setAutoCaptions({ stage: "listening", progress: 0, loaded: 0, total: 0, language: m.language });
            setBusy(`Đang nghe và chép lời${m.language ? ` (${LANGUAGE_NAMES[m.language] ?? m.language})` : ""}…`);
          }
          else if (m.type === "done") resolve(m.chunks);
          else reject(new Error(m.message));
        };
        worker.onerror = (e) => reject(new Error(e.message || "Bộ nhận giọng gặp lỗi"));
        asrCancel.current = () => reject(new Error("cancelled"));
        worker.postMessage({ audio, model, language }, [audio.buffer]);
      });
      const used = new Set([...d.layers.map((l) => l.id), ...(d.clips ?? []).map((c) => c.id), ...(d.audio ?? []).map((a) => a.id)]);
      let n = 1;
      const captions = chunksToCaptions(chunks, timelineMs(d), () => {
        while (used.has(`cap-${n}`)) n++;
        return `cap-${n++}`;
      });
      if (!captions.length) {
        setNotice("Không nghe ra lời nói nào trong video");
      } else {
        s.apply(JSON.stringify({ op: "set_captions", captions }));
        setSelectedCaptions([]);
        setVersion((v) => v + 1);
        setNotice(`Đã tạo ${captions.length} dòng phụ đề. Xem lại và sửa chữ sai; Ctrl+Z để bỏ.`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "cancelled") {
        setNotice("Đã hủy tự tạo phụ đề");
        return;
      }
      setError(
        /fetch|network|Failed to load|404|ERR_/i.test(msg)
          ? `Không tải được model nhận giọng. Kiểm tra mạng rồi thử lại. (${msg})`
          : `Tự tạo phụ đề không chạy được: ${msg}`,
      );
    } finally {
      asrCancel.current = null;
      setAutoCaptions(null);
      setBusy(null);
    }
  };

  /** Changes a clip's speed; subtitles over it stretch with it and later ones move along. */
  const changeSpeed = (id: string, speed: number) => {
    const clips = doc.clips ?? [];
    const i = clips.findIndex((c) => c.id === id);
    if (i < 0) return;
    const start = clipStarts(clips)[i];
    const before = clipLen(clips[i]);
    const after = clipLen({ ...clips[i], speed });
    const map = (t: number) => (t <= start ? t : t >= start + before ? t + after - before : start + ((t - start) * after) / before);
    const captions = (doc.captions ?? []).map((c) => ({ ...c, start_ms: Math.round(map(c.start_ms)), end_ms: Math.round(map(c.end_ms)) }));
    const commands: Command[] = [{ op: "update_clip", id, speed }];
    if (captions.length) commands.push({ op: "set_captions", captions: captions.filter((c) => c.end_ms > c.start_ms) });
    run({ op: "batch", label: "Đổi tốc độ", commands });
  };

  /** Q and W: drops the part of the clip under the playhead before it, or after it. */
  const trimAtPlayhead = (side: "before" | "after") => {
    if (!doc) return;
    const t = Math.round(playerRef.current?.time ?? 0);
    const at = clipAt(doc, t);
    if (!at) return;
    const end = at.start + clipLen(doc.clips![at.index]);
    const range: [number, number] = side === "before" ? [at.start, t] : [t, end];
    if (range[1] - range[0] < 50) return;
    if (cutVideo([range], side === "before" ? "Bỏ phần trước vạch xem" : "Bỏ phần sau vạch xem") && side === "before") seekTo(at.start);
  };

  /** Ctrl+D: a copy of the clip right after it. */
  const duplicateClip = (id: string) => {
    const clips = doc?.clips ?? [];
    const i = clips.findIndex((c) => c.id === id);
    if (i < 0) return;
    const copy = { ...clips[i], id: freeIds("doan", 1)[0], transition: undefined };
    if (run({ op: "add_clip", clip: copy, index: i + 1 })) setSelectedClip(copy.id);
  };

  /**
   * Crops a clip to the video's shape and lets the crop follow the person (or main subject)
   * through the clip, found by the on-device cut-out model.
   */
  const followSubject = async (id: string) => {
    const clip = doc?.clips?.find((c) => c.id === id);
    const m = clip && mediaRef.current[clip.asset];
    if (!doc || !clip || !m || m.kind === "image") return;
    const look: ClipLook = { ...(clip.look ?? {}) };
    const crop = look.crop ?? cropFor(m.width, m.height, look, doc.width / doc.height, 0.5);
    if (!crop) {
      setNotice("Đoạn này đã vừa khung video, không cần đặt khung theo người");
      return;
    }
    playerRef.current?.pause();
    followCancel.current = false;
    setBusy("Đang tìm người trong hình…");
    try {
      const points = await findSubject(
        m,
        clip.in_ms,
        clip.out_ms,
        removeBackground,
        (done, total) => setBusy(`Đang tìm người trong hình: ${done}/${total} (Esc để dừng)`),
        () => followCancel.current,
      );
      if (!points.length) {
        setNotice("Không thấy người hay vật nào rõ trong đoạn này, khung giữ ở giữa");
        run({ op: "update_clip", id, look: { ...look, crop, follow: undefined } });
        return;
      }
      if (run({ op: "batch", label: "Đặt khung theo người", commands: [{ op: "update_clip", id, look: { ...look, crop, follow: points } }] })) {
        setNotice("Khung đã bám theo người trong đoạn này. Ctrl+Z để bỏ.");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg !== "cancelled") setError(msg);
    } finally {
      setBusy(null);
    }
  };

  /** Beats of one sound on the timeline (ms), from where it starts on the track. */
  const timelineBeats = (audioId: string) => {
    const a = doc?.audio?.find((x) => x.id === audioId);
    const beats = a ? (mediaRef.current[a.asset]?.beats ?? []) : [];
    return a ? beats.filter((b) => b >= a.in_ms && b < a.out_ms).map((b) => a.start_ms + b - a.in_ms) : [];
  };

  /** Text layers take turns, each showing for `every` beats, popping in on its beat. */
  const textOnBeats = (audioId: string, every: number) => {
    if (!doc) return;
    const beats = timelineBeats(audioId);
    const texts = doc.layers
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.type === "text")
      .sort((x, y) => (x.l.time?.start_ms ?? 0) - (y.l.time?.start_ms ?? 0) || y.i - x.i)
      .map(({ l }) => l);
    if (!texts.length) {
      setNotice("Thêm chữ trước (ngăn Chữ), rồi bấm lại để chữ hiện theo nhịp");
      return;
    }
    const t0 = playerRef.current?.time ?? 0;
    const from = Math.max(0, beats.findIndex((b) => b >= t0 - 1));
    const total = timelineMs(doc);
    const commands: Command[] = [];
    texts.forEach((l, k) => {
      const a = beats[from + k * every];
      if (a === undefined) return;
      const b = beats[from + (k + 1) * every] ?? Math.min(total, a + 2000);
      if (b - a < 100) return;
      commands.push({
        op: "update_layer",
        id: l.id,
        patch: { time: { start_ms: a, end_ms: b }, anim_in: l.anim_in ?? { kind: "pop", duration_ms: 200 } },
      });
    });
    if (!commands.length) {
      setNotice("Từ vạch xem tới hết bài không còn nhịp nào");
      return;
    }
    if (run({ op: "batch", label: "Chữ theo nhịp", commands })) {
      setNotice(`${commands.length} chữ hiện lần lượt theo nhịp, mỗi chữ ${every} nhịp. Ctrl+Z để bỏ.`);
    }
  };

  /** Each cut between clips moves to the nearest beat, by trimming the clip before it. */
  const cutsOnBeats = (audioId: string) => {
    if (!doc) return;
    const beats = timelineBeats(audioId);
    const clips = (doc.clips ?? []).map((c) => ({ ...c }));
    const commands: Command[] = [];
    let start = 0;
    for (let i = 0; i + 1 < clips.length; i++) {
      const c = clips[i];
      const sp = c.speed ?? 1;
      const end = start + clipLen(c);
      const target = beats.reduce((best, b) => (Math.abs(b - end) < Math.abs(best - end) ? b : best), Infinity);
      const max = mediaRef.current[c.asset]?.duration_ms ?? c.out_ms;
      // Only cuts where the song plays, moved by at most about a beat.
      if (Number.isFinite(target) && Math.abs(target - end) <= 600) {
        const out = Math.round(c.out_ms + (target - end) * sp);
        if (out <= max && out - c.in_ms >= 100 * Math.max(1, sp) && out !== c.out_ms) {
          c.out_ms = out;
          commands.push({ op: "update_clip", id: c.id, out_ms: out });
        }
      }
      start += clipLen(c);
    }
    if (!commands.length) {
      setNotice(clips.length < 2 ? "Cần ít nhất hai đoạn video để khớp chỗ nối" : "Các chỗ nối đã nằm trên nhịp");
      return;
    }
    if (run({ op: "batch", label: "Khớp chỗ nối với nhịp", commands })) {
      setNotice(`Đã dời ${commands.length} chỗ nối vào nhịp nhạc. Ctrl+Z để bỏ.`);
    }
  };

  /** Cuts these stretches of the timeline out, in one undo step. */
  const cutVideo = (ranges: [number, number][], label: string) => {
    const commands = cutCommands(ranges, timelineMs(doc));
    if (!commands.length) return false;
    const before = timelineMs(doc);
    if (!run({ op: "batch", label, commands })) return false;
    setSelectedClip(null);
    setSelectedCaptions([]);
    const after = timelineMs(JSON.parse(studio.documentJson()) as SgmDocument);
    setNotice(`Đã cắt, video ngắn đi ${((before - after) / 1000).toFixed(1).replace(".", ",")} giây. Ctrl+Z để bỏ.`);
    return true;
  };

  const cutQuiet = async () => {
    playerRef.current?.pause();
    setBusy("Đang tìm những chỗ im lặng…");
    try {
      const audio = await speechAudio(doc, (id) => mediaRef.current[id]);
      const quiet = audio ? quietStretches(audio, 16000) : [];
      if (!quiet.length || !cutVideo(quiet, "Cắt khoảng lặng")) setNotice("Không thấy chỗ im lặng nào dài quá 0,6 giây");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const cancelAutoCaptions = () => {
    // Stopping the worker is the only way to stop a model mid-way; the next run starts a new one.
    asrWorker.current?.terminate();
    asrWorker.current = null;
    asrCancel.current?.();
  };

  const exportSrt = async () => {
    try {
      const where = await saveBytes(new TextEncoder().encode(studio.captionsSrt()), "phu-de.srt", "srt");
      if (where) setNotice(`Đã lưu phụ đề: ${where}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const exportVideoFile = async () => {
    const empty = (doc?.clips ?? []).filter((c) => !mediaRef.current[c.asset] && isEmptyScene(c.asset)).length;
    if (empty) {
      setError(`Còn ${empty} cảnh trống trong mẫu. Thêm video hoặc ảnh vào, hoặc bỏ cảnh đó, rồi xuất lại.`);
      return;
    }
    // A sales video never shows or says a price: it goes to several marketplaces at different times.
    if (doc && (doc.clips ?? []).some((c) => c.id.startsWith("sp-canh-"))) {
      const money = videoWords(doc)
        .map((w) => [w, findMoney(w)] as const)
        .find(([, m]) => m);
      if (money) {
        setError(`Video bán hàng có "${money[1]}" trong chữ "${money[0]}". Bỏ giá và khuyến mãi khỏi video rồi xuất lại; giá để sàn hiện.`);
        return;
      }
    }
    playerRef.current?.pause();
    exportCancel.current = false;
    setVideoExport(0);
    const s = studio;
    // Without the music: only the voice stays on the sound track.
    const d = noMusic && doc ? { ...doc, audio: (doc.audio ?? []).filter((a) => a.asset.startsWith("voice-")) } : doc;
    let lastKey = "";
    let last: ImageData | null = null;
    let shown = 0;
    try {
      const res = await exportVideo({
        doc: d,
        media: (id) => mediaRef.current[id],
        overlay: (t) => {
          const key = s.overlayKey(t);
          if (!key) return null;
          if (key !== lastKey) {
            last = new ImageData(new Uint8ClampedArray(s.renderOverlayRgba(1, t, undefined)), d.width, d.height);
            lastKey = key;
          }
          return last;
        },
        onProgress: (p) => {
          if (p - shown >= 0.01 || p === 1) {
            shown = p;
            setVideoExport(p);
          }
        },
        cancelled: () => exportCancel.current,
      });
      const where = await saveBytes(res.bytes, "video.mp4", "mp4");
      if (where) void keepInLibrary(LIB_FOLDERS.video, `video-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.mp4`, res.bytes);
      if (where) {
        const extra = res.soundSkipped ? " Máy này chưa mã hóa được âm thanh nên video không có tiếng." : "";
        setNotice(`Đã xuất video: ${where}.${extra}`);
      }
    } catch (e) {
      if (exportCancel.current) setNotice("Đã hủy xuất video");
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setVideoExport(null);
    }
  };
  const center = (w: number, h: number): Frame => ({
    x: Math.round((doc.width - w) / 2),
    y: Math.round((doc.height - h) / 2),
    w,
    h,
  });

  /** Adds a text box; `style` is one of the preset text styles. */
  const addText = (kind: "heading" | "subheading" | "body", style?: (typeof TEXT_STYLES)[number]) => {
    const size = kind === "heading" ? 96 : kind === "subheading" ? 56 : 36;
    const label = kind === "heading" ? "Tiêu đề" : kind === "subheading" ? "Tiêu đề phụ" : "Đoạn chữ";
    const content: TextContent = {
      type: "text",
      text: style ? style.label : label,
      font_size: size,
      // Over video, plain text starts white so it shows on most footage.
      color: mode === "video" ? "#FFFFFF" : brand.dark,
      weight: kind === "body" ? "regular" : "extra_bold",
      align: "center",
      font: fontFor(brand, size),
      ...(style?.content ?? {}),
    };
    for (const k of ["stroke", "curve", "letter_spacing"] as const) if (content[k] === undefined) delete content[k];
    add({
      id: studio.nextId("text"),
      name: style ? style.label : label,
      frame: center(kind === "body" ? 600 : 820, Math.round(size * 1.4)),
      ...(style?.shadow
        ? { shadow: style.shadow }
        : mode === "video"
          ? { shadow: { color: "#00000099", x: 0, y: 4, blur: 10 } }
          : {}),
      ...content,
    });
  };
  const addShape = (shape: "rect" | "ellipse" | "rounded" | "line") =>
    add({
      id: studio.nextId(shape),
      name: { rect: "Hình chữ nhật", ellipse: "Hình tròn", rounded: "Hình bo góc", line: "Đường kẻ" }[shape],
      frame: shape === "line" ? center(600, 12) : center(300, 300),
      type: "shape",
      shape: shape === "ellipse" ? "ellipse" : "rect",
      fill: shape === "line" ? brand.dark : brand.primary,
      corner_radius: shape === "rounded" ? 48 : shape === "line" ? 6 : 0,
    });
  // The renderer reads PNG, so convert any image the browser can open, and store it.
  const importImage = async (file: File, taken: Set<string>) => {
    const bitmap = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext("2d")!.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((ok, fail) =>
      c.toBlob((b) => (b ? ok(b) : fail(new Error(`Không đọc được ảnh ${file.name}`))), "image/png"),
    );
    // Ids handed out in this batch aren't in the document yet, so skip them by hand.
    let id = studio.freeAssetId(studio.nextId("image"));
    for (let n = 2; taken.has(id); n++) id = studio.freeAssetId(`${studio.nextId("image")}-${n}`);
    taken.add(id);
    studio.addPngAsset(id, new Uint8Array(await blob.arrayBuffer()));
    const info = { url: URL.createObjectURL(blob), width: bitmap.width, height: bitmap.height };
    setAssets((a) => ({ ...a, [id]: info }));
    return { id, name: file.name, ...info };
  };

  const addImage = async (file: File) => {
    try {
      const img = await importImage(file, new Set());
      const s = Math.min(600 / img.width, 600 / img.height, 1);
      add({
        id: img.id,
        name: img.name,
        frame: center(Math.round(img.width * s), Math.round(img.height * s)),
        type: "image",
        asset: img.id,
        fit: "contain",
      });
    } catch (e) {
      setError(String(e));
    }
  };

  pastedImage.current = (f: File) => {
    if (productAdd.current) {
      productAdd.current(f);
      return setNotice("Ảnh vừa dán đã vào video sản phẩm.");
    }
    if (mode === "video") void loadPicked([f]).then(() => setNotice("Ảnh vừa dán đã vào ngăn Video, bấm vào để thêm vào video."));
    else void addImage(f).then(() => setNotice("Đã dán ảnh vào thiết kế."));
  };

  const collageCommands = (c: Collage, current: SgmDocument): Command[] => {
    const frames = collageFrames(c.layout, current.width, current.height, c.gap);
    return c.ids.flatMap((id, i): Command[] => {
      const l = current.layers.find((x) => x.id === id);
      if (l?.type !== "image") return [];
      const content: ImageContent = { ...(contentOf(l) as ImageContent), fit: "cover", corner_radius: c.radius };
      if (!c.radius) delete content.corner_radius;
      const visible = i < frames.length;
      return [{ op: "update_layer", id, patch: { frame: frames[i] ?? l.frame, content, visible } }];
    });
  };

  const makeCollage = async () => {
    const files = (await pickFiles("image/*", true)).slice(0, 9);
    if (files.length < 2) {
      if (files.length) setError("Chọn từ 2 đến 9 ảnh để ghép");
      return;
    }
    setBusy(`Đang đọc ${files.length} ảnh…`);
    try {
      const taken = new Set<string>();
      const imgs = [];
      for (const f of files) imgs.push(await importImage(f, taken));
      const layout = layoutFor(imgs.length, doc.width, doc.height);
      const c: Collage = { ids: imgs.map((i) => i.id), layout, gap: 16, radius: 0 };
      const frames = collageFrames(layout, doc.width, doc.height, c.gap);
      const ok = run({
        op: "batch",
        label: "Ghép ảnh",
        commands: imgs.map((img, i) => ({
          op: "add_layer",
          layer: {
            id: img.id,
            name: img.name,
            frame: frames[i] ?? frames[0],
            visible: i < frames.length,
            type: "image",
            asset: img.id,
            fit: "cover",
          },
        })),
      });
      if (ok) {
        setSelected(null);
        setCollage(c);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const changeCollage = (next: Collage, merge?: string) => {
    setCollage(next);
    const cmd: Command = { op: "batch", label: "Đổi bố cục ghép", commands: collageCommands(next, doc) };
    if (merge) runMerging(cmd, merge);
    else run(cmd);
  };

  const exportDesign = async (format: "png" | "jpg" | "pdf", scale: number, sizes: [number, number][]) => {
    setBusy(sizes.length ? `Đang xuất ${sizes.length} cỡ…` : "Đang xuất…");
    // Let the busy note paint before the export blocks the page.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const single = sizes.length ? null : new Uint8Array(studio.exportFile(format, scale));
      const where = single
        ? await saveBytes(single, `sgm-studio.${format}`, format)
        : await saveBytes(new Uint8Array(studio.exportSizes(JSON.stringify(sizes), format)), `sgm-studio-${format}.zip`, "zip");
      // A picture also goes into the library, so Video can use it straight away.
      if (where && single && format !== "pdf") {
        void keepInLibrary(LIB_FOLDERS.image, `thiet-ke-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.${format}`, single);
      }
      if (where) {
        setNotice(`Đã xuất: ${where}`);
        setExportOpen(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const hasAsset = (id: string) => studio.assetSize(id).length > 0;

  const applyTemplate = (templateId: string) => {
    const t = buildTemplate(templateId, brand, hasAsset("product"), !!brand.logo && hasAsset("brand-logo"));
    const ok = run({
      op: "batch",
      label: "Dùng mẫu",
      commands: [
        { op: "set_canvas", width: t.width, height: t.height, background: t.background },
        ...doc.layers.map((l) => ({ op: "remove_layer", id: l.id }) as Command),
        ...t.layers.map((l) => ({ op: "add_layer", layer: l }) as Command),
      ],
    });
    if (ok) {
      setSelected(null);
      setNotice("Đã dùng mẫu. Bấm vào chữ để sửa, chọn ảnh rồi bấm Thay ảnh để đổi ảnh. Ctrl+Z để quay lại.");
    }
  };

  const addLogo = () => {
    if (!hasAsset("brand-logo")) return setError("Chưa có logo trong bộ nhận diện");
    const [w, h] = studio.assetSize("brand-logo");
    const s = Math.min(240 / w, 240 / h);
    add({
      id: studio.nextId("logo"),
      name: "Logo",
      frame: { x: 40, y: 40, w: Math.round(w * s), h: Math.round(h * s) },
      type: "image",
      asset: "brand-logo",
      fit: "contain",
    });
  };

  /** Uses the brand fonts on every text: big text gets the heading font, the rest the body font. */
  const applyBrandFonts = () => {
    const texts = doc.layers.filter((l) => l.type === "text") as (Layer & TextContent)[];
    if (!texts.length) return setNotice("Thiết kế chưa có chữ nào");
    run({
      op: "batch",
      label: "Dùng phông của shop",
      commands: texts.map(
        (l) =>
          ({
            op: "update_layer",
            id: l.id,
            patch: { content: { ...(contentOf(l) as TextContent), font: fontFor(brand, l.font_size) } },
          }) as Command,
      ),
    });
  };

  const replaceImage = async () => {
    if (!imageLayer) return;
    const target = imageLayer;
    const [file] = await pickFiles("image/*");
    if (!file) return;
    try {
      const img = await importImage(file, new Set());
      run({
        op: "update_layer",
        id: target.id,
        patch: { content: { ...(contentOf(target) as ImageContent), asset: img.id, crop: undefined } },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const resizeCanvas = (w: number, h: number, fit: boolean) => {
    if (w === doc.width && h === doc.height) return;
    if (fit) run(studio.fitCommand(w, h));
    else run({ op: "set_canvas", width: w, height: h });
  };

  const saveProject = async () => {
    try {
      if (mode === "video") {
        // The video files go inside the project, so it opens on another computer too.
        const used = [
          ...new Set([
            ...(doc.clips ?? []).flatMap((c) => (c.float ? [c.asset, c.float.asset] : [c.asset])),
            ...(doc.audio ?? []).map((a) => a.asset),
          ]),
        ];
        const missing = used.filter((id) => !mediaRef.current[id]);
        if (missing.length) throw new Error("Thiếu tệp gốc của một đoạn video, hãy thêm lại video đó rồi lưu");
        if (used.length) setBusy("Đang gói video vào dự án…");
        for (const id of used) {
          const m = mediaRef.current[id];
          studio.stageMedia(id, m.name, new Uint8Array(await m.file.arrayBuffer()));
        }
      }
      const bytes = new Uint8Array(studio.saveProject());
      setBusy(null);
      const where = await saveBytes(bytes, mode === "video" ? "video.sgm" : "thiet-ke.sgm", "sgm");
      if (where) setNotice(`Đã lưu dự án: ${where}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** Puts an opened project in place, switching to Hình or Video as the project needs. */
  const showOpened = (next: Studio, m: Mode) => {
    playerRef.current?.pause();
    if (m !== mode) studios.current[mode] = studio;
    studios.current[m] = next;
    setSelection([]);
    setSelectedClip(null);
    setSelectedAudio(null);
    setCrop(null);
    setBrush(null);
    setCollage(null);
    setEditing(null);
    setExportOpen(false);
    if (m !== mode) {
      setTool(m === "video" ? "media" : "templates");
      setZoom(1);
    }
    overlayCache.current = null;
    setMode(m);
    setStudio(next);
    setVersion((v) => v + 1);
  };

  const openProject = async () => {
    const [file] = await pickFiles(".sgm,application/zip");
    if (!file) return;
    try {
      setBusy("Đang mở dự án…");
      const next = Studio.fromProject(new Uint8Array(await file.arrayBuffer()));
      const opened = JSON.parse(next.documentJson()) as SgmDocument;
      const isVideo = (opened.clips?.length ?? 0) > 0 || (opened.duration_ms ?? 0) > 0;
      const infos: Record<string, AssetInfo> = {};
      for (const id of next.assetIds()) {
        const png = next.assetPng(id);
        const [width, height] = next.assetSize(id);
        if (png) infos[id] = { url: pngUrl(png), width, height };
      }
      if (isVideo) {
        const loaded: Record<string, VideoMedia> = {};
        for (const id of next.openedMediaIds()) {
          const name = next.openedMediaName(id) ?? id;
          const bytes = next.takeOpenedMedia(id);
          if (!bytes) continue;
          const file = new File([bytes as Uint8Array<ArrayBuffer>], name, { type: videoType(name) });
          const isSound = (opened.audio ?? []).some((a) => a.asset === id) && !(opened.clips ?? []).some((c) => c.asset === id);
          loaded[id] = isSound
            ? await loadAudio(file, id)
            : videoType(name).startsWith("image/")
              ? await loadImage(file, id)
              : await loadVideo(file, id);
        }
        for (const old of Object.values(mediaRef.current)) URL.revokeObjectURL(old.url);
        mediaRef.current = loaded;
        setMedia(loaded);
        playerRef.current?.reset();
      }
      setSelected(null);
      setAssets((a) => ({ ...a, ...infos }));
      showOpened(next, isVideo ? "video" : "image");
      setNotice(`Đã mở ${file.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const moveBy = (delta: number) => {
    if (!layer) return;
    const i = doc.layers.findIndex((l) => l.id === layer.id) + delta;
    if (i >= 0 && i < doc.layers.length) run({ op: "move_layer", id: layer.id, index: i });
  };

  const nowMs = playerRef.current?.time ?? playTime;
  const showsNow = (l: Layer) => mode !== "video" || !l.time || (nowMs >= l.time.start_ms && nowMs < l.time.end_ms);
  const selBoxes = doc.layers
    .filter((l) => live.includes(l.id) && showsNow(l))
    .map((l) => {
      const moving = drag?.ids.includes(l.id);
      return {
        id: l.id,
        rotation: l.rotation ?? 0,
        primary: l.id === selected,
        x: l.frame.x + (moving ? drag!.dx : 0),
        y: l.frame.y + (moving ? drag!.dy : 0),
        w: l.frame.w,
        h: l.frame.h,
      };
    });

  const selLayers = doc.layers.filter((l) => live.includes(l.id));
  const canvasBox = { x: 0, y: 0, w: doc.width, h: doc.height };
  const setFrames = (label: string, frames: Frame[]) =>
    run({
      op: "batch",
      label,
      commands: selLayers.map((l, i) => ({ op: "update_layer", id: l.id, patch: { frame: frames[i] } }) as Command),
    });
  const alignSel = (mode: AlignMode) => setFrames("Căn chỉnh", alignFrames(selLayers.map((l) => l.frame), mode, canvasBox));
  const distributeSel = (axis: "x" | "y") => setFrames("Dàn đều", distribute(selLayers.map((l) => l.frame), axis));
  const patchAll = (label: string, p: (l: Layer) => LayerPatch) =>
    run({
      op: "batch",
      label,
      commands: selLayers.map((l) => ({ op: "update_layer", id: l.id, patch: p(l) }) as Command),
    });
  const groupSel = () => {
    const used = new Set(doc.layers.map((l) => l.group).filter(Boolean));
    let n = 1;
    while (used.has(`nhom-${n}`)) n++;
    patchAll("Gom nhóm", () => ({ group: `nhom-${n}` }));
  };
  const ungroupSel = () => patchAll("Bỏ nhóm", () => ({ group: "" }));

  const primaryBox = selBoxes.find((b) => b.primary) ?? null;
  const showHandles = !!primaryBox && live.length === 1 && !crop && !brush && !editing && !layer?.locked;
  const editLayer = editing ? (doc.layers.find((l) => l.id === editing.id) as (Layer & TextContent) | undefined) : undefined;
  // The right panel always shows (canvas settings when nothing is selected), so selecting never moves the canvas.
  const rightOpen = true;
  const photoAssets = Object.entries(assets).filter(([id]) => id !== "brand-logo" && !id.includes("-nobg"));
  const pickTool = (t: Tool) => setTool(tool === t ? null : t);

  return (
    <SwatchContext.Provider value={brandColors(brand)}>
      <div className={`app ${tool ? "drawer-open" : ""} ${rightOpen ? "right-open" : ""} ${mode === "video" ? "video-mode" : ""}`}>
        <header className="topbar">
          <div className="brand">
            <span className="logo">Σ</span>
            <span className="brand-name">SGM Studio</span>
          </div>
          <div className="modes">
            <button
              className={`mode ${mode === "image" ? "active" : ""}`}
              onClick={() => {
                // The sales video dialog belongs to Video; what's in it is kept for next time.
                setProductOpen(false);
                switchMode("image");
              }}
            >
              Hình
            </button>
            <button
              className={`mode ${mode === "video" ? "active" : ""}`}
              onClick={() => switchMode("video")}
            >
              Video
            </button>
          </div>
          <span className="spacer" />
          <button
            className={`size-chip ${!live.length && !exportOpen && !crop && !brush && !collage ? "active" : ""}`}
            title="Cỡ khung và màu nền"
            onClick={() => {
              commitEdit();
              setSelected(null);
              setExportOpen(false);
            }}
          >
            {doc.width} × {doc.height}
          </button>
          <span className="spacer" />
          <div className="icon-group">
            <button className="icon" onClick={undo} disabled={!studio.undoLabel()} title={`Hoàn tác ${studio.undoLabel() ?? ""} (Ctrl+Z)`}>
              <Undo2 size={18} />
            </button>
            <button className="icon" onClick={redo} disabled={!studio.redoLabel()} title={`Làm lại ${studio.redoLabel() ?? ""} (Ctrl+Shift+Z)`}>
              <Redo2 size={18} />
            </button>
          </div>
          <div className="theme-pick" style={{ position: "relative" }}>
            <button className={`ghost ${themeOpen ? "active" : ""}`} onClick={() => setThemeOpen((v) => !v)} title="Đổi giao diện">
              <Palette size={16} /> Giao diện
            </button>
            {themeOpen && (
              <div className="theme-menu">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    className={theme === t.id ? "active" : ""}
                    onClick={() => {
                      setTheme(t.id);
                      setThemeOpen(false);
                    }}
                  >
                    <span className="theme-swatch" style={{ background: t.swatch }} />
                    <span>
                      <b>{t.name}</b>
                      <small>{t.note}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            className="ghost"
            onClick={openProject}
          >
            <FolderOpen size={16} /> Mở
          </button>
          <button
            className="ghost"
            onClick={saveProject}
          >
            <Save size={16} /> Lưu
          </button>
          <button className="primary" onClick={() => setExportOpen(!exportOpen)}>
            <Download size={16} /> Xuất file
          </button>
        </header>

        <nav className="rail">
          {(mode === "video" ? VIDEO_TOOLS : TOOLS).map((t) => (
            <button key={t.id} className={tool === t.id ? "active" : ""} onClick={() => pickTool(t.id)}>
              <t.icon size={22} strokeWidth={1.75} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        {tool && (
          <aside className="drawer">
            <button className="drawer-close icon" title="Đóng" onClick={() => setTool(null)}>
              <X size={16} />
            </button>
            {tool === "media" && (
              <>
                <h3>Video</h3>
                <button className="pv-open wide" onClick={() => setProductOpen(true)} disabled={!!busy}>
                  <Sparkles size={18} />
                  <span>
                    <b>Ảnh sản phẩm thành video</b>
                    <small>Chọn vài ảnh, AI viết kịch bản, có giọng đọc và phụ đề</small>
                  </span>
                </button>
                <button className="primary wide" onClick={addVideos} disabled={!!busy}>
                  <Plus size={16} /> Thêm video hoặc ảnh
                </button>
                <p className="hint">
                  Video và ảnh nằm ngay trên máy, không gửi đi đâu. Chọn nhiều tệp một lần thì chúng nối vào nhau theo thứ tự chọn;
                  ảnh hiện 3 giây với zoom chậm, kéo mép để dài hơn. Bấm vào một tệp dưới đây để thêm lần nữa vào cuối.
                </p>
                <div className="photo-grid">
                  {Object.values(media)
                    // A product's cut-out that hovers over a scene is part of that scene, not a file to add.
                    .filter((m) => m.kind !== "audio" && !(doc.clips ?? []).some((c) => c.float?.asset === m.id))
                    .map((m) => (
                    <button
                      key={m.id}
                      className="photo video-thumb"
                      title={m.name}
                      onClick={() => {
                        // With an empty scene selected, the file goes into it; otherwise to the end.
                        const sel = (doc.clips ?? []).find((c) => c.id === selectedClip);
                        if (sel && isEmptyScene(sel.asset) && !media[sel.asset]) run(fillSceneCommand(sel, m));
                        else appendClips(fillScenes([m]));
                      }}
                    >
                      {m.thumb && <img src={m.thumb} alt="" />}
                      <span>{m.kind === "image" ? "Ảnh" : formatTime(m.duration_ms)}</span>
                    </button>
                    ))}
                </div>
                <h4 className="subhead">Mẫu video</h4>
                <p className="hint">Chọn một mẫu rồi thêm video hay ảnh của shop, chúng lần lượt vào các cảnh. Video đang làm sẽ được thay bằng mẫu (Ctrl+Z để lấy lại).</p>
                <div className="vtpl-list">
                  {VIDEO_TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      className="vtpl"
                      style={{ background: `linear-gradient(135deg, ${t.card[0]}, ${t.card[1]})` }}
                      onClick={() => applyVideoTemplate(t)}
                      disabled={!!busy}
                    >
                      <b>{t.name}</b>
                      <span>{t.note}</span>
                      <small>
                        {Math.round(templateMs(t) / 1000)} giây · {t.scenes.length} cảnh
                      </small>
                    </button>
                  ))}
                </div>
              </>
            )}
            {tool === "music" && (
              <MusicDrawer
                doc={doc}
                media={media}
                busy={!!busy}
                onAdd={addMusic}
                onReuse={(m) => placeMusic([m])}
                recording={!!recording}
                onRecord={() => (recording ? stopRecording() : void startRecording())}
                voice={
                  <VoiceOverPanel
                    busy={!!busy}
                    captions={(doc.captions ?? []).length}
                    onSpeak={(text, v) => void speakAt(text, v)}
                    onReadCaptions={(v) => void readCaptions(v)}
                  />
                }
                onMuteClips={(mute) =>
                  run({
                    op: "batch",
                    label: mute ? "Tắt tiếng gốc" : "Bật tiếng gốc",
                    commands: (doc.clips ?? []).map((c) => ({ op: "update_clip", id: c.id, volume: mute ? 0 : 1 }) as Command),
                  })
                }
              />
            )}
            {tool === "captions" && (
              <CaptionsDrawer
                doc={doc}
                time={playTime}
                newId={() => studio.nextId("cap")}
                run={run}
                runMerging={runMerging}
                endMerge={endMerge}
                onSeek={seekTo}
                onImport={importSrt}
                onExport={exportSrt}
                onNotice={setNotice}
                auto={autoCaptions}
                onAuto={runAutoCaptions}
                onCancelAuto={cancelAutoCaptions}
                selected={selectedCaptions}
                onSelect={setSelectedCaptions}
                onCutVideo={(doc.clips ?? []).length ? (ranges) => cutVideo(ranges, ranges.length > 1 ? "Cắt các câu" : "Cắt câu") : undefined}
              />
            )}
            {tool === "templates" && (
              <TemplatePanel
                brand={brand}
                product={productPng}
                onPick={applyTemplate}
                onClose={() => setTool(null)}
              />
            )}
            {tool === "text" && (
              <>
                <h3>Chữ</h3>
                <button className="add-text heading" onClick={() => addText("heading")}>
                  Thêm tiêu đề
                </button>
                <button className="add-text subheading" onClick={() => addText("subheading")}>
                  Thêm tiêu đề phụ
                </button>
                <button className="add-text body" onClick={() => addText("body")}>
                  Thêm đoạn chữ
                </button>
                <h3>Kiểu chữ có sẵn</h3>
                <div className="style-grid">
                  {TEXT_STYLES.filter((st) => st.label !== "Gốc").map((st) => (
                    <button key={st.label} className="style-card" style={stylePreview(st)} onClick={() => addText("heading", st)}>
                      {st.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {tool === "library" && (
              <LibraryDrawer mode={mode === "video" ? "video" : "design"} tick={libraryTick} busy={!!busy} onUse={(e) => void applyLibraryEntry(e)} />
            )}
            {tool === "photos" && (
              <>
                <h3>Ảnh</h3>
                <button
                  className="primary wide"
                  onClick={async () => {
                    for (const f of await pickFiles("image/*", true)) await addImage(f);
                  }}
                >
                  <Plus size={16} /> Tải ảnh lên
                </button>
                <p className="hint">Ảnh nằm ngay trên máy, không gửi đi đâu. Bấm vào ảnh bên dưới để thêm lại vào thiết kế.</p>
                <GeminiImagePanel
                  onAdd={addImage}
                  width={doc.width}
                  height={doc.height}
                  colors={[brand.primary, brand.accent, brand.light].filter(Boolean)}
                  selectedImage={
                    imageLayer
                      ? async () => {
                          const png = studio.assetPng(imageLayer.asset);
                          return png ? new File([new Uint8Array(png)], `${imageLayer.name || "anh"}.png`, { type: "image/png" }) : null;
                        }
                      : undefined
                  }
                  onNotice={setNotice}
                  onError={setError}
                />
                <div className="photo-grid">
                  {photoAssets.map(([id, a]) => (
                    <button
                      key={id}
                      className="photo"
                      title="Thêm vào thiết kế"
                      onClick={() => {
                        const k = Math.min(600 / a.width, 600 / a.height, 1);
                        add({
                          id: studio.nextId("image"),
                          name: "Ảnh",
                          frame: center(Math.round(a.width * k), Math.round(a.height * k)),
                          type: "image",
                          asset: id,
                          fit: "contain",
                        });
                      }}
                    >
                      <img src={a.url} alt="" />
                    </button>
                  ))}
                </div>
              </>
            )}
            {tool === "stickers" && <StickerPanel onPick={addSticker} onClose={() => setTool(null)} />}
            {tool === "shapes" && (
              <>
                <h3>Hình</h3>
                <div className="shape-grid">
                  <button onClick={() => addShape("rect")} title="Hình chữ nhật">
                    <span className="shape-demo rect" />
                  </button>
                  <button onClick={() => addShape("rounded")} title="Hình bo góc">
                    <span className="shape-demo rounded" />
                  </button>
                  <button onClick={() => addShape("ellipse")} title="Hình tròn">
                    <span className="shape-demo ellipse" />
                  </button>
                  <button onClick={() => addShape("line")} title="Đường kẻ">
                    <span className="shape-demo line" />
                  </button>
                </div>
                <p className="hint">Muốn hình ngôi sao, trái tim, mũi tên… thì xem ở Sticker.</p>
              </>
            )}
            {tool === "collage" && (
              <>
                <h3>Ghép ảnh</h3>
                <p className="hint">Chọn 2 đến 9 ảnh cùng lúc. App tự xếp vào khung, rồi anh chọn bố cục, khoảng cách, bo góc ở cột bên phải.</p>
                <button className="primary wide" onClick={makeCollage} disabled={!!busy}>
                  <LayoutGrid size={16} /> Chọn ảnh để ghép
                </button>
              </>
            )}
            {tool === "brand" && (
              <BrandPanel
                brand={brand}
                onChange={updateBrand}
                onAddLogo={addLogo}
                onApplyFonts={applyBrandFonts}
                onError={setError}
                onNotice={setNotice}
                onClose={() => setTool(null)}
              />
            )}
            {tool === "layers" && (
              <LayerPanel
                layers={doc.layers}
                selected={live}
                onSelect={(id, add) => (add ? toggleSelected(id) : setSelected(id))}
                onToggle={(id, field) => {
                  const l = doc.layers.find((x) => x.id === id)!;
                  run({
                    op: "update_layer",
                    id,
                    patch: field === "visible" ? { visible: l.visible === false } : { locked: !l.locked },
                  });
                }}
                onMove={(id, index) => run({ op: "move_layer", id, index })}
              />
            )}
            {tool === "ai" && (
              <>
                <h3>Lệnh AI</h3>
                <p className="hint">
                  AI sửa thiết kế bằng đúng các lệnh này, nên mọi thứ AI làm đều xem lại và hoàn tác được. Thử dán lệnh rồi bấm Áp dụng.
                </p>
                <textarea className="commands" value={commandText} spellCheck={false} onChange={(e) => setCommandText(e.target.value)} />
                <button className="primary wide" onClick={() => run(commandText)}>
                  Áp dụng
                </button>
              </>
            )}
          </aside>
        )}

        <main
          className="stage"
          ref={stageRef}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(LIB_DRAG)) e.preventDefault();
          }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(LIB_DRAG);
            if (!raw) return;
            e.preventDefault();
            void applyLibraryEntry(JSON.parse(raw) as LibEntry);
          }}
          onPointerDown={(e) => {
            // A click on the empty stage clears the selection.
            if (e.target === e.currentTarget && !crop && !brush) {
              commitEdit();
              setSelected(null);
            }
          }}
        >
          <div
            className="canvas-wrap"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={onDoubleClick}
            onPointerLeave={() => setCursor(null)}
            style={brush ? { cursor: "none" } : undefined}
          >
            <canvas ref={canvasRef} />
            {crop &&
              assets[
                doc.layers.find((l) => l.id === crop.layerId)?.type === "image"
                  ? (doc.layers.find((l) => l.id === crop.layerId) as Layer & ImageContent).asset
                  : ""
              ] && (
                <CropOverlay
                  crop={crop}
                  url={assets[(doc.layers.find((l) => l.id === crop.layerId) as Layer & ImageContent).asset].url}
                  scale={viewScale}
                  onHandleDown={onCropPointerDown}
                  onMove={onCropPointerMove}
                  onUp={() => setCropDrag(null)}
                />
              )}
            {brush && (
              <svg className="brush-layer" width={doc.width * viewScale} height={doc.height * viewScale}>
                {strokePts && (
                  <polyline
                    points={strokePts.map((v) => v * viewScale).join(" ")}
                    fill="none"
                    stroke={brush.mode === "erase" ? "rgb(239 68 68 / 0.45)" : "rgb(34 197 94 / 0.45)"}
                    strokeWidth={brush.size * viewScale}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {cursor && (
                  <circle
                    cx={cursor.x * viewScale}
                    cy={cursor.y * viewScale}
                    r={(brush.size / 2) * viewScale}
                    fill="none"
                    stroke="#111827"
                    strokeDasharray="4 3"
                  />
                )}
              </svg>
            )}
            {!crop &&
              !brush &&
              !editing &&
              selBoxes.map((b) => (
                <div
                  key={b.id}
                  className={b.primary ? "selection" : "selection secondary"}
                  style={{
                    left: b.x * viewScale,
                    top: b.y * viewScale,
                    width: b.w * viewScale,
                    height: b.h * viewScale,
                    transform: `rotate(${b.rotation}deg)`,
                  }}
                >
                  {b.primary && showHandles && (
                    <>
                      {Object.keys(HANDLE_SIGNS)
                        .filter((h) => !(layer?.type === "text" && (h === "n" || h === "s")))
                        .map((h) => (
                          <span key={h} className={`handle ${h}`} onPointerDown={onHandleDown(h)} />
                        ))}
                      <span className="rotate-handle" title="Kéo để xoay, giữ Shift để xoay từng 15°" onPointerDown={onHandleDown("rot")} />
                    </>
                  )}
                </div>
              ))}
            {editing && editLayer && (
              <textarea
                className="inline-edit"
                autoFocus
                ref={(el) => {
                  // Grow with the text, so nothing gets cut off while typing.
                  if (!el) return;
                  el.style.height = "auto";
                  el.style.height = `${el.scrollHeight}px`;
                }}
                value={editing.text}
                spellCheck={false}
                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                onBlur={commitEdit}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditing(null);
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commitEdit();
                }}
                style={{
                  left: editLayer.frame.x * viewScale,
                  top: editLayer.frame.y * viewScale,
                  // Browser fonts measure a little wider than the renderer, so give a little room.
                  width: editLayer.frame.w * viewScale * 1.04,
                  minHeight: editLayer.frame.h * viewScale,
                  fontSize: editLayer.font_size * viewScale,
                  lineHeight: editLayer.line_height ?? 1.25,
                  color: editLayer.color.slice(0, 7),
                  fontFamily: `"${editLayer.font || "Be Vietnam Pro"}", sans-serif`,
                  fontWeight: editLayer.weight === "extra_bold" ? 800 : editLayer.weight === "bold" ? 700 : 400,
                  textAlign: editLayer.align ?? "left",
                  letterSpacing: `${editLayer.letter_spacing ?? 0}em`,
                  transform: `rotate(${editLayer.rotation ?? 0}deg)`,
                }}
              />
            )}
            {primaryBox && !crop && !brush && !editing && !drag && !xform && (
              <div
                className="context-bar"
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  left: (primaryBox.x + primaryBox.w / 2) * viewScale,
                  top: primaryBox.y * viewScale > 20 ? primaryBox.y * viewScale - 60 : (primaryBox.y + primaryBox.h) * viewScale + 52,
                }}
              >
                {layer?.type === "text" && (
                  <>
                    <button className="icon" title="Sửa chữ" onClick={() => setEditing({ id: layer.id, text: layer.text })}>
                      <Type size={16} />
                    </button>
                    <span className="sep" />
                  </>
                )}
                {imageLayer && (
                  <>
                    <button className="icon" title="Cắt ảnh" onClick={() => beginCrop()}>
                      <Crop size={16} />
                    </button>
                    <button className="icon" title="Tách nền" onClick={cutOutBackground} disabled={!!busy}>
                      <WandSparkles size={16} />
                    </button>
                    <span className="sep" />
                  </>
                )}
                <button className="icon" title="Nhân đôi (Ctrl+D)" onClick={duplicateSel}>
                  <Copy size={16} />
                </button>
                <button className="icon" title="Đưa lên trên" onClick={() => moveBy(1)} disabled={live.length > 1}>
                  <ArrowUp size={16} />
                </button>
                <button className="icon" title="Đưa xuống dưới" onClick={() => moveBy(-1)} disabled={live.length > 1}>
                  <ArrowDown size={16} />
                </button>
                <button
                  className="icon"
                  title={layer?.locked ? "Mở khóa" : "Khóa, không kéo nhầm"}
                  onClick={() => patchAll(layer?.locked ? "Mở khóa" : "Khóa", () => ({ locked: !layer?.locked }))}
                >
                  {layer?.locked ? <Lock size={16} /> : <LockOpen size={16} />}
                </button>
                <button className="icon danger" title="Xóa (Delete)" onClick={removeSel}>
                  <Trash size={16} />
                </button>
              </div>
            )}
            {drag?.guidesX.map((x) => (
              <div key={`gx${x}`} className="guide v" style={{ left: x * viewScale }} />
            ))}
            {drag?.guidesY.map((y) => (
              <div key={`gy${y}`} className="guide h" style={{ top: y * viewScale }} />
            ))}
          </div>
        </main>

        <div className="zoom-bar">
          <button className="icon" title="Thu nhỏ (Ctrl −)" onClick={() => setZoom((z) => Math.max(0.1, z / 1.25))}>
            <Minus size={16} />
          </button>
          <button className="zoom-value" title="Vừa khung (Ctrl 0)" onClick={() => setZoom(1)}>
            {Math.round(viewScale * 100)}%
          </button>
          <button className="icon" title="Phóng to (Ctrl +)" onClick={() => setZoom((z) => Math.min(8, z * 1.25))}>
            <Plus size={16} />
          </button>
          <button className="icon" title="Vừa khung" onClick={() => setZoom(1)}>
            <Maximize size={16} />
          </button>
        </div>

        {mode === "video" && (
          <Timeline
            doc={doc}
            media={media}
            time={playTime}
            getTime={getPlayerTime}
            playing={playing}
            selectedClip={selectedClip}
            selectedAudio={selectedAudio}
            selectedLayers={live}
            onSeek={seekTo}
            onPlayPause={togglePlay}
            onSelectClip={(id) => {
              setSelectedClip(id);
              setSelectedAudio(null);
              setSelection([]);
            }}
            onSelectAudio={(id) => {
              setSelectedAudio(id);
              setSelectedClip(null);
              setSelection([]);
            }}
            onSelectCaption={() => {
              setTool("captions");
            }}
            selectedCaptions={selectedCaptions}
            onSelectCaptions={(ids) => {
              setSelectedCaptions(ids);
              if (ids.length) {
                setTool("captions");
                setSelectedClip(null);
                setSelectedAudio(null);
                setSelection([]);
              }
            }}
            onSelectLayer={(id) => {
              setSelectedClip(null);
              setSelectedAudio(null);
              setSelected(id);
            }}
            onAddVideo={addVideos}
            onSplit={splitAtPlayhead}
            onCutQuiet={cutQuiet}
            onTrim={trimAtPlayhead}
            shortcutsOpen={shortcutsOpen}
            onToggleShortcuts={() => setShortcutsOpen((v) => !v)}
            busy={!!busy}
            onDelete={removeClip}
            run={run}
            runMerging={runMerging}
            endMerge={endMerge}
          />
        )}

        {rightOpen && (
          <aside className="panel right">
            {crop ? (
              <>
                <h3>Cắt ảnh</h3>
                <p className="hint">Kéo các góc hoặc cạnh, kéo bên trong để dời. Enter để xong, Esc để hủy.</p>
                <div className="row">
                  {RATIOS.map((r) => (
                    <button key={r.label} className={crop.ratio === r.value ? "active" : ""} onClick={() => setCrop(applyRatio(crop, r.value))}>
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="row">
                  <button onClick={resetCrop}>Bỏ cắt</button>
                  <button onClick={() => setCrop(null)}>Hủy</button>
                  <button className="primary" onClick={applyCrop}>
                    Xong
                  </button>
                </div>
              </>
            ) : brush ? (
              <BrushPanel
                brush={brush}
                canRestore={studio.canRestore(
                  (doc.layers.find((l) => l.id === brush.layerId) as (Layer & ImageContent) | undefined)?.asset ?? "",
                )}
                onChange={setBrush}
                onDone={() => setBrush(null)}
              />
            ) : exportOpen && mode === "video" ? (
              <VideoExportPanel
                width={doc.width}
                height={doc.height}
                durationMs={timelineMs(doc)}
                progress={videoExport}
                hasMusic={(doc.audio ?? []).some((a) => !a.asset.startsWith("voice-"))}
                noMusic={noMusic}
                onNoMusic={setNoMusic}
                onExport={exportVideoFile}
                onCancel={() => (exportCancel.current = true)}
                onClose={() => setExportOpen(false)}
              />
            ) : exportOpen ? (
              <ExportPanel width={doc.width} height={doc.height} busy={!!busy} onExport={exportDesign} onClose={() => setExportOpen(false)} />
            ) : collage ? (
              <CollagePanel collage={collage} onChange={changeCollage} onEnd={endMerge} onDone={() => setCollage(null)} />
            ) : live.length > 1 ? (
              <ArrangePanel
                count={live.length}
                grouped={selLayers.some((l) => l.group)}
                onAlign={alignSel}
                onDistribute={distributeSel}
                onGroup={groupSel}
                onUngroup={ungroupSel}
                onFlip={(axis) => patchAll("Lật", (l) => (axis === "x" ? { flip_x: !l.flip_x } : { flip_y: !l.flip_y }))}
              />
            ) : layer ? (
              <>
              {mode === "video" && (
                <AnimPanel
                  key={`anim-${layer.id}`}
                  layer={layer}
                  onChange={patch}
                  onChangeMerging={(p, key) => runMerging({ op: "update_layer", id: layer.id, patch: p }, key)}
                  onEnd={endMerge}
                />
              )}
              <Properties
                key={layer.id}
                layer={layer}
                patch={patch}
                patchContent={patchContent}
                remove={removeSel}
                moveBy={moveBy}
                onCrop={() => beginCrop()}
                onRemoveBackground={cutOutBackground}
                onBrush={beginBrush}
                onReplace={replaceImage}
                onAlign={alignSel}
                onUngroup={layer.group ? ungroupSel : undefined}
                busy={!!busy}
                patchMerging={(p, key) => runMerging({ op: "update_layer", id: layer.id, patch: p }, key)}
                endMerge={endMerge}
              />
              </>
            ) : (
              mode === "video" && selectedAudio && (doc.audio ?? []).some((a) => a.id === selectedAudio) ? (
                <MusicPanel
                  item={(doc.audio ?? []).find((a) => a.id === selectedAudio)!}
                  media={media}
                  onChange={(p, key) => runMerging({ op: "update_audio", id: selectedAudio, ...p }, key)}
                  onEnd={endMerge}
                  onRemove={removeAudio}
                  onTextOnBeats={(n) => textOnBeats(selectedAudio, n)}
                  onCutsOnBeats={() => cutsOnBeats(selectedAudio)}
                />
              ) : mode === "video" ? (
                <VideoPanel
                  doc={doc}
                  clip={(doc.clips ?? []).find((c) => c.id === selectedClip) ?? null}
                  media={media}
                  onVolume={(v) => selectedClip && runMerging({ op: "update_clip", id: selectedClip, volume: v }, `volume:${selectedClip}`)}
                  onFit={(fit) => selectedClip && run({ op: "update_clip", id: selectedClip, fit })}
                  onSpeed={(speed) => selectedClip && changeSpeed(selectedClip, speed)}
                  onZoom={(zoom) => selectedClip && run({ op: "update_clip", id: selectedClip, zoom })}
                  onFollow={() => selectedClip && void followSubject(selectedClip)}
                  onFillScene={() => void fillSelectedScene()}
                  onLook={(look, key) =>
                    selectedClip &&
                    (key ? runMerging({ op: "update_clip", id: selectedClip, look }, key) : run({ op: "update_clip", id: selectedClip, look }))
                  }
                  onTransition={(tr, merge) =>
                    selectedClip &&
                    (merge
                      ? runMerging({ op: "update_clip", id: selectedClip, transition: tr }, `transition:${selectedClip}`)
                      : run({ op: "update_clip", id: selectedClip, transition: tr }))
                  }
                  onEnd={endMerge}
                  onRemove={removeClip}
                  onSplit={splitAtPlayhead}
                  onBackground={(c) => run({ op: "set_canvas", background: c })}
                  onSize={(w, h) => resizeCanvas(w, h, true)}
                />
              ) : (
              <>
                <h3>Khung</h3>
                <p className="hint">Chưa chọn layer nào. Bấm vào một thứ trên khung để sửa nó.</p>
                <ColorField label="Màu nền" value={doc.background} onChange={(c) => run({ op: "set_canvas", background: c })} />
                <CanvasSize key={`${doc.width}x${doc.height}`} width={doc.width} height={doc.height} onResize={resizeCanvas} />
              </>
              )
            )}
          </aside>
        )}

        {busy && (
          <div className="busy">
            <span className="spinner" /> {busy}
          </div>
        )}
        {recording && (
          <div className="busy recording-pill">
            <span className="rec-dot" /> Đang thu giọng đọc <RecordClock since={recording.since} />
            <button className="danger" onClick={stopRecording}>
              Dừng <kbd>Space</kbd>
            </button>
          </div>
        )}
        {productOpen && (
          <ProductVideoDialog
            draft={productDraft.current ?? emptyDraft()}
            onDraft={keepDraft}
            busy={busy}
            onClose={() => setProductOpen(false)}
            onMake={makeProductVideo}
            pickFiles={() => pickFiles("image/*", true)}
            bindAddPhoto={bindProductAdd}
            onNotice={setNotice}
          />
        )}
        {notice && (
          <div className="notice" onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}
        {error && (
          <div className="error" onClick={() => setError(null)}>
            {error}
          </div>
        )}
      </div>
    </SwatchContext.Provider>
  );
}

/** CSS that previews a text style on its card in the Chữ drawer. */
function stylePreview(st: (typeof TEXT_STYLES)[number]): React.CSSProperties {
  const c = st.content;
  const color = c.color?.slice(0, 7) ?? "#18181B";
  // A light colour with no stroke needs a dark card to show.
  const light = !c.stroke && /^#F/i.test(color);
  return {
    color,
    background: light ? "#27272A" : "#FAFAFA",
    fontFamily: c.font ? `"${c.font}", sans-serif` : undefined,
    letterSpacing: c.letter_spacing ? `${c.letter_spacing}em` : undefined,
    // An outline drawn with eight small shadows reads cleaner on a small card than text-stroke.
    textShadow: [
      ...(c.stroke
        ? [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(
            ([x, y]) => `${x * 1.5}px ${y * 1.5}px 0 ${c.stroke!.color.slice(0, 7)}`,
          )
        : []),
      ...(st.shadow ? [`${st.shadow.x / 3}px ${st.shadow.y / 3}px ${st.shadow.blur / 2}px ${st.shadow.color}`] : []),
    ].join(", ") || undefined,
  };
}

/** Right panel in video mode when no layer is selected: the clip, or the frame. */
const TRANSITIONS: { kind: TransitionKind | null; label: string }[] = [
  { kind: null, label: "Không" },
  { kind: "fade", label: "Mờ dần" },
  { kind: "dip", label: "Qua màu nền" },
  { kind: "slide", label: "Đẩy sang" },
  { kind: "wipe", label: "Quét" },
  { kind: "zoom", label: "Phóng to" },
];

const ANIMS_IN: { kind: AnimKind | null; label: string; textOnly?: boolean }[] = [
  { kind: null, label: "Không" },
  { kind: "fade", label: "Hiện dần" },
  { kind: "rise", label: "Bay lên" },
  { kind: "slide", label: "Trượt vào" },
  { kind: "pop", label: "Nảy ra" },
  { kind: "zoom", label: "Thu về" },
  { kind: "type", label: "Gõ chữ", textOnly: true },
];

const ANIMS_OUT: { kind: AnimKind | null; label: string; textOnly?: boolean }[] = [
  { kind: null, label: "Không" },
  { kind: "fade", label: "Mờ dần" },
  { kind: "rise", label: "Chìm xuống" },
  { kind: "slide", label: "Trượt ra" },
  { kind: "pop", label: "Thu nhỏ" },
  { kind: "zoom", label: "Phóng ra" },
  { kind: "type", label: "Xóa chữ", textOnly: true },
];

/** In video mode, how the selected layer comes in and goes out. */
function AnimPanel({
  layer,
  onChange,
  onChangeMerging,
  onEnd,
}: {
  layer: Layer;
  onChange: (p: LayerPatch) => void;
  onChangeMerging: (p: LayerPatch, key: string) => void;
  onEnd: () => void;
}) {
  const isText = layer.type === "text";
  const side = (which: "anim_in" | "anim_out", title: string, list: typeof ANIMS_IN, fallback: number) => {
    const cur = layer[which];
    return (
      <>
        <label className="field-label">{title}</label>
        <div className="row">
          {list
            .filter((a) => isText || !a.textOnly)
            .map((a) => (
              <button
                key={a.label}
                className={(cur?.kind ?? null) === a.kind ? "active" : ""}
                onClick={() =>
                  onChange({ [which]: a.kind ? { kind: a.kind, duration_ms: cur?.duration_ms ?? (a.kind === "type" ? 1200 : fallback) } : null })
                }
              >
                {a.label}
              </button>
            ))}
        </div>
        {cur && (
          <Slider
            label="Dài"
            value={cur.duration_ms}
            min={100}
            max={3000}
            unit=" ms"
            onChange={(v) => onChangeMerging({ [which]: { ...cur, duration_ms: v } }, `${which}:${layer.id}`)}
            onEnd={onEnd}
          />
        )}
      </>
    );
  };
  return (
    <div className="anim-panel">
      <h3>Hiện và tắt</h3>
      {side("anim_in", "Lúc hiện", ANIMS_IN, 500)}
      {side("anim_out", "Lúc tắt", ANIMS_OUT, 400)}
    </div>
  );
}

type ThemeId = "co-ban" | "dem" | "kem" | "pop";
/** The app's looks, shown in the Giao diện menu. */
/** A cut-out (straight RGBA) as a bitmap trimmed to its visible pixels. */
async function trimmedBitmap(rgba: Uint8Array, w: number, h: number): Promise<ImageBitmap> {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const data = new ImageData(new Uint8ClampedArray(rgba), w, h);
  // Nothing left after the cut: keep the whole picture rather than an empty one.
  if (x1 < 0) return createImageBitmap(data);
  return createImageBitmap(data, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

const THEMES: { id: ThemeId; name: string; note: string; swatch: string }[] = [
  { id: "dem", name: "Đêm", note: "Tối như phòng dựng phim, thiết kế nổi bật ở giữa", swatch: "linear-gradient(135deg, #0b0c10 45%, #7c3aed 70%, #f97316)" },
  { id: "kem", name: "Kem", note: "Sáng ấm như giấy, chữ kiểu tạp chí, nhẹ mắt", swatch: "linear-gradient(135deg, #f4eee5 55%, #d9482b)" },
  { id: "pop", name: "Pop", note: "Màu rực, viền đậm, bóng cứng, trẻ trung", swatch: "linear-gradient(135deg, #c6ff3d 45%, #ff3d8b 46%, #7b5cff)" },
  { id: "co-ban", name: "Như cũ", note: "Giao diện đang dùng", swatch: "linear-gradient(135deg, #eeeef3 55%, #f43f5e 56%, #8b5cf6)" },
];

/** Seconds since `since`, ticking while it shows. */
function RecordClock({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  return <b>{formatTime(performance.now() - since)}</b>;
}

/** Output shapes a clip can be cropped to, width over height; null keeps the whole picture. */
const CROP_RATIOS: { label: string; r: number | null }[] = [
  { label: "Gốc", r: null },
  { label: "9:16", r: 9 / 16 },
  { label: "1:1", r: 1 },
  { label: "4:5", r: 4 / 5 },
  { label: "16:9", r: 16 / 9 },
];

/** The crop of a w×h source that gives output shape `r` (after turning), slid to `pan` (0 to 1). */
function cropFor(w: number, h: number, look: ClipLook, r: number, pan: number): CropRect | undefined {
  const turned = look.rotate === 90 || look.rotate === 270;
  const [ow, oh] = turned ? [h, w] : [w, h];
  const wide = ow / oh > r;
  const f = wide ? (oh * r) / ow : ow / r / oh; // fraction of the output side that stays
  if (f > 0.999) return undefined;
  const rot = look.rotate ?? 0;
  // Which source side the cut output side lies along, and whether it runs backwards.
  const alongY = wide === turned;
  const reversed = wide ? (rot === 90 || rot === 180) !== !!look.flip : rot === 180 || rot === 270;
  const at = (1 - f) * (reversed ? 1 - pan : pan);
  return alongY ? { x: 0, y: at, w: 1, h: f } : { x: at, y: 0, w: f, h: 1 };
}

/** Which ratio and pan a crop amounts to, for showing the controls. */
function cropState(w: number, h: number, look: ClipLook): { r: number | null; pan: number } {
  const c = look.crop;
  if (!c) return { r: null, pan: 0.5 };
  const turned = look.rotate === 90 || look.rotate === 270;
  const cw = c.w * w;
  const ch = c.h * h;
  const r = turned ? ch / cw : cw / ch;
  const match = CROP_RATIOS.find((x) => x.r && Math.abs(x.r - r) < 0.02)?.r ?? r;
  let best = { pan: 0.5, err: Infinity };
  for (let i = 0; i <= 100; i++) {
    const t = cropFor(w, h, look, match, i / 100);
    const err = t ? Math.abs(t.x - c.x) + Math.abs(t.y - c.y) : Infinity;
    if (err < best.err) best = { pan: i / 100, err };
  }
  return { r: match, pan: best.pan };
}

/** Colour, crop, turning and mirroring of one clip or photo. */
function ClipLookControls({
  clip,
  media,
  onLook,
  onFollow,
  onEnd,
}: {
  clip: Clip;
  media?: VideoMedia;
  onLook: (look: ClipLook, mergeKey?: string) => void;
  /** Videos only: crop to the frame's shape and follow the person in it. */
  onFollow?: () => void;
  onEnd: () => void;
}) {
  const look = clip.look ?? {};
  const set = (l: ClipLook, key?: string) => {
    const out: ClipLook = {};
    const adj = cleanAdjust(l.adjust);
    if (Object.keys(adj).length) out.adjust = adj;
    if (l.crop) out.crop = l.crop;
    if (l.crop && l.follow?.length) out.follow = l.follow;
    if (l.rotate) out.rotate = l.rotate;
    if (l.flip) out.flip = true;
    onLook(out, key);
  };
  const w = media?.width || 16;
  const h = media?.height || 9;
  const crop = cropState(w, h, look);
  return (
    <>
      <label className="field-label">Màu</label>
      <div className="row">
        {FILTERS.map((flt) => (
          <button key={flt.label} className={sameAdjust(look.adjust, flt.adjust) ? "active" : ""} onClick={() => set({ ...look, adjust: flt.adjust })}>
            {flt.label}
          </button>
        ))}
      </div>
      {ADJUSTMENTS.map(({ key, label }) => (
        <Slider
          key={key}
          label={label}
          value={Math.round((look.adjust?.[key] ?? 0) * 100)}
          min={-100}
          max={100}
          onChange={(v) => set({ ...look, adjust: { ...look.adjust, [key]: v / 100 } }, `look:${clip.id}:${key}`)}
          onEnd={onEnd}
        />
      ))}
      <label className="field-label">Xoay và lật</label>
      <div className="row">
        <button
          title="Xoay 90 độ theo chiều kim đồng hồ"
          onClick={() => set({ ...look, crop: undefined, follow: undefined, rotate: (((look.rotate ?? 0) + 90) % 360) as ClipLook["rotate"] })}
        >
          <RotateCw size={14} /> Xoay 90°
        </button>
        <button className={look.flip ? "active" : ""} onClick={() => set({ ...look, crop: undefined, follow: undefined, flip: !look.flip })}>
          <FlipHorizontal size={14} /> Lật ngang
        </button>
      </div>
      <label className="field-label">Cắt khung</label>
      <div className="row">
        {CROP_RATIOS.map((x) => (
          <button
            key={x.label}
            className={crop.r === x.r || (x.r && crop.r && Math.abs(crop.r - x.r) < 0.02) ? "active" : ""}
            onClick={() => set({ ...look, follow: undefined, crop: x.r ? cropFor(w, h, look, x.r, 0.5) : undefined })}
          >
            {x.label}
          </button>
        ))}
      </div>
      {onFollow && (
        <div className="row">
          {look.follow?.length ? (
            <>
              <span className="hint">Khung đang bám theo người trong hình.</span>
              <button onClick={() => set({ ...look, follow: undefined })}>Bỏ bám theo</button>
            </>
          ) : (
            <button title="Cắt theo khung của video và để khung đi theo người trong hình" onClick={onFollow}>
              <ScanFace size={14} /> Theo người trong hình
            </button>
          )}
        </div>
      )}
      {look.crop && crop.r && !look.follow?.length && (
        <Slider
          label="Giữ phần nào"
          value={Math.round(crop.pan * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => set({ ...look, follow: undefined, crop: cropFor(w, h, look, crop.r!, v / 100) }, `look:${clip.id}:pan`)}
          onEnd={onEnd}
        />
      )}
    </>
  );
}

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 3, 4];
const ZOOMS: { label: string; zoom: ClipZoom | null }[] = [
  { label: "Không", zoom: null },
  { label: "Tiến vào", zoom: "in" },
  { label: "Lùi ra", zoom: "out" },
  { label: "Lia trái", zoom: "pan_left" },
  { label: "Lia phải", zoom: "pan_right" },
  { label: "Lia lên", zoom: "pan_up" },
  { label: "Lia xuống", zoom: "pan_down" },
];

function VideoPanel({
  doc,
  clip,
  media,
  onVolume,
  onFit,
  onSpeed,
  onZoom,
  onLook,
  onFollow,
  onFillScene,
  onTransition,
  onEnd,
  onRemove,
  onSplit,
  onBackground,
  onSize,
}: {
  doc: SgmDocument;
  clip: Clip | null;
  media: Record<string, VideoMedia>;
  onVolume: (v: number) => void;
  onTransition: (tr: Transition | null, merge?: boolean) => void;
  onFit: (fit: ClipFit) => void;
  onSpeed: (speed: number) => void;
  onZoom: (zoom: ClipZoom | null) => void;
  onLook: (look: ClipLook, mergeKey?: string) => void;
  onFollow: () => void;
  onFillScene: () => void;
  onEnd: () => void;
  onRemove: () => void;
  onSplit: () => void;
  onBackground: (c: string) => void;
  onSize: (w: number, h: number) => void;
}) {
  if (clip && !media[clip.asset] && isEmptyScene(clip.asset)) {
    const index = (doc.clips ?? []).findIndex((c) => c.id === clip.id);
    return (
      <>
        <h3>Cảnh {index + 1} đang trống</h3>
        <p className="hint">Cảnh này dài {formatTime(clipLen(clip))}. Video dài hơn sẽ được cắt cho vừa; ảnh thì hiện đủ thời gian đó.</p>
        <button className="primary wide" onClick={onFillScene}>
          <Plus size={16} /> Chọn video hoặc ảnh cho cảnh này
        </button>
        <p className="hint">Hoặc bấm một tệp đã thêm trong ngăn Video bên trái.</p>
        <div className="row">
          <button className="danger" onClick={onRemove}>
            <Trash size={14} /> Bỏ cảnh này
          </button>
        </div>
      </>
    );
  }
  if (clip && media[clip.asset]?.kind === "image") {
    return (
      <>
        <h3>Ảnh</h3>
        <p className="hint">
          {media[clip.asset].name}. Hiện {formatTime(clipLen(clip))}; kéo mép đoạn trên dòng thời gian để hiện lâu hơn, tối đa 1 phút.
        </p>
        <label className="field-label">Cách đặt hình</label>
        <div className="row">
          <button className={(clip.fit ?? "contain") === "contain" ? "active" : ""} onClick={() => onFit("contain")}>
            Vừa khung
          </button>
          <button className={clip.fit === "cover" ? "active" : ""} onClick={() => onFit("cover")}>
            Kín khung
          </button>
        </div>
        <label className="field-label">Zoom chậm</label>
        <div className="row">
          {ZOOMS.map((z) => (
            <button key={z.label} className={(clip.zoom ?? null) === z.zoom ? "active" : ""} onClick={() => onZoom(z.zoom)}>
              {z.label}
            </button>
          ))}
        </div>
        <ClipLookControls clip={clip} media={media[clip.asset]} onLook={onLook} onEnd={onEnd} />
        {(doc.clips ?? []).findIndex((c) => c.id === clip.id) > 0 && (
          <>
            <label className="field-label">Chuyển cảnh từ đoạn trước</label>
            <div className="row">
              {TRANSITIONS.map((t) => (
                <button
                  key={t.label}
                  className={(clip.transition?.kind ?? null) === t.kind ? "active" : ""}
                  onClick={() => onTransition(t.kind ? { kind: t.kind, duration_ms: clip.transition?.duration_ms ?? 600 } : null)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="row">
          <button className="danger" onClick={onRemove}>
            <Trash size={14} /> Xóa ảnh
          </button>
        </div>
      </>
    );
  }
  if (clip) {
    const m = media[clip.asset];
    return (
      <>
        <h3>Đoạn video</h3>
        <p className="hint">
          {m?.name ?? "Thiếu tệp gốc, hãy thêm lại video này"}. Dài {formatTime(clipLen(clip))}, lấy từ{" "}
          {formatTime(clip.in_ms)} đến {formatTime(clip.out_ms)} của tệp gốc.
        </p>
        <Slider
          label="Âm lượng"
          value={Math.round((clip.volume ?? 1) * 100)}
          min={0}
          max={200}
          unit="%"
          onChange={(v) => onVolume(v / 100)}
          onEnd={onEnd}
        />
        <label className="field-label">Cách đặt hình</label>
        <div className="row">
          <button className={(clip.fit ?? "contain") === "contain" ? "active" : ""} onClick={() => onFit("contain")}>
            Vừa khung
          </button>
          <button className={clip.fit === "cover" ? "active" : ""} onClick={() => onFit("cover")}>
            Kín khung
          </button>
        </div>
        <label className="field-label">Tốc độ</label>
        <div className="row">
          {SPEEDS.map((v) => (
            <button key={v} className={(clip.speed ?? 1) === v ? "active" : ""} onClick={() => onSpeed(v)}>
              {String(v).replace(".", ",")}×
            </button>
          ))}
        </div>
        <label className="field-label">Zoom chậm</label>
        <div className="row">
          {ZOOMS.map((z) => (
            <button key={z.label} className={(clip.zoom ?? null) === z.zoom ? "active" : ""} onClick={() => onZoom(z.zoom)}>
              {z.label}
            </button>
          ))}
        </div>
        <ClipLookControls clip={clip} media={m} onLook={onLook} onFollow={onFollow} onEnd={onEnd} />
        {(doc.clips ?? []).findIndex((c) => c.id === clip.id) > 0 ? (
          <>
            <label className="field-label">Chuyển cảnh từ đoạn trước</label>
            <div className="row">
              {TRANSITIONS.map((t) => (
                <button
                  key={t.label}
                  className={(clip.transition?.kind ?? null) === t.kind ? "active" : ""}
                  onClick={() => onTransition(t.kind ? { kind: t.kind, duration_ms: clip.transition?.duration_ms ?? 600 } : null)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {clip.transition && (
              <Slider
                label="Dài"
                value={clip.transition.duration_ms}
                min={100}
                max={2000}
                unit=" ms"
                onChange={(v) => onTransition({ ...clip.transition!, duration_ms: v }, true)}
                onEnd={onEnd}
              />
            )}
          </>
        ) : (
          <p className="hint">Đây là đoạn đầu tiên. Chuyển cảnh đặt ở các đoạn phía sau.</p>
        )}
        <div className="row">
          <button onClick={onSplit}>
            <Scissors size={14} /> Tách tại vạch xem
          </button>
          <button className="danger" onClick={onRemove}>
            <Trash size={14} /> Xóa đoạn
          </button>
        </div>
        <p className="hint">Kéo hai mép đoạn trên dòng thời gian để cắt đầu, cắt đuôi. Kéo cả đoạn để đổi thứ tự.</p>
      </>
    );
  }
  return (
    <>
      <h3>Khung video</h3>
      <p className="hint">Bấm một đoạn trên dòng thời gian để chỉnh đoạn đó, hoặc bấm vào chữ, sticker trên khung để sửa.</p>
      <div className="preset-list">
        {VIDEO_SIZES.map((p) => (
          <button key={p.label} className={doc.width === p.w && doc.height === p.h ? "active" : ""} onClick={() => onSize(p.w, p.h)}>
            <b>{p.label}</b> {p.w}×{p.h}
            <small>{p.note}</small>
          </button>
        ))}
      </div>
      <ColorField label="Màu nền (hiện ở hai bên khi video không vừa khung)" value={doc.background} onChange={onBackground} />
      <p className="hint">Dài {formatTime(timelineMs(doc))}.</p>
    </>
  );
}

/** Right panel when exporting a video. */
function VideoExportPanel({
  width,
  height,
  durationMs,
  progress,
  hasMusic,
  noMusic,
  onNoMusic,
  onExport,
  onCancel,
  onClose,
}: {
  width: number;
  height: number;
  durationMs: number;
  progress: number | null;
  hasMusic: boolean;
  noMusic: boolean;
  onNoMusic: (v: boolean) => void;
  onExport: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="panel-head">
        <h3>Xuất video</h3>
        <button className="icon" title="Đóng" onClick={onClose} disabled={progress !== null}>
          <X size={16} />
        </button>
      </div>
      <p className="hint">
        MP4, {width}×{height}, 30 hình mỗi giây, dài {formatTime(durationMs)}. Máy tự xử lý, không gửi video đi đâu.
      </p>
      {hasMusic && progress === null && (
        <label className="export-check" title="Shopee ưu tiên nhạc trong kho của sàn: xuất không nhạc rồi gắn nhạc khi đăng">
          <input type="checkbox" checked={noMusic} onChange={(e) => onNoMusic(e.target.checked)} />
          Bỏ nhạc nền, giữ giọng đọc (gắn nhạc của sàn khi đăng)
        </label>
      )}
      {progress === null ? (
        <button className="primary wide" onClick={onExport} disabled={!durationMs}>
          <Download size={16} /> Xuất video MP4
        </button>
      ) : (
        <>
          <div className="progress">
            <div style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className="hint">Đang xuất {Math.round(progress * 100)}%. Video dài thì chờ lâu hơn một chút.</p>
          <button onClick={onCancel}>Hủy</button>
        </>
      )}
    </>
  );
}
