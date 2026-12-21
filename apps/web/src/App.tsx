import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import init, { Studio } from "./wasm/sgm_wasm.js";
import sampleDoc from "../../../examples/banner-sale.json?raw";
import sampleAiEdit from "../../../examples/ai-edit.json?raw";
import productCarUrl from "../../../examples/product-car.png?url";
import type {
  Adjust,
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
  VectorContent,
} from "./types";
import { contentOf } from "./types";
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

/** Brand colours, offered as swatches next to colour pickers. */
const SwatchContext = createContext<string[]>([]);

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
type Collage = { ids: string[]; layout: CollageLayout; gap: number; radius: number };
type Brush = { layerId: string; mode: "erase" | "restore"; size: number; hardness: number };

const TYPE_LABEL: Record<Layer["type"], string> = { text: "chữ", shape: "hình", image: "ảnh", vector: "sticker" };

const MASKS: { id: ImageMask; label: string }[] = [
  { id: "rect", label: "Vuông" },
  { id: "ellipse", label: "Tròn" },
  { id: "heart", label: "Tim" },
  { id: "star", label: "Sao" },
  { id: "hexagon", label: "Lục giác" },
];

export default function App() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [version, setVersion] = useState(0);
  // Selected layer ids; the last one is the one the properties panel shows.
  const [selection, setSelection] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [commandText, setCommandText] = useState(sampleAiEdit.trim());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [viewScale, setViewScale] = useState(0.5);
  const [assets, setAssets] = useState<Record<string, AssetInfo>>({});
  const [crop, setCrop] = useState<CropState | null>(null);
  const [cropDrag, setCropDrag] = useState<{ handle: Handle; x: number; y: number; start: Frame } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [collage, setCollage] = useState<Collage | null>(null);
  const [brush, setBrush] = useState<Brush | null>(null);
  const [strokePts, setStrokePts] = useState<number[] | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [brand, setBrand] = useState<Brand>(() => loadBrand());
  const [brandOpen, setBrandOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Load the WebAssembly core and the sample banner.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await init();
      const s = new Studio(sampleDoc);
      const png = new Uint8Array(await (await fetch(productCarUrl)).arrayBuffer());
      s.addPngAsset("product", png);
      const [w, h] = s.assetSize("product");
      if (!cancelled) {
        setAssets({ product: { url: productCarUrl, width: w, height: h } });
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
      setViewScale(Math.min((r.width - 48) / doc.width, (r.height - 48) / doc.height, 1));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [doc?.width, doc?.height]);

  // Render with the Rust renderer: the same pixels the PNG export produces.
  useEffect(() => {
    if (!studio || !canvasRef.current) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = viewScale * dpr;
    try {
      // While cropping, the layer is drawn by the crop view instead.
      const rgba = studio.renderRgba(scale, crop?.layerId);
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
  }, [studio, version, viewScale, crop?.layerId]);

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
      if (collage && e.key === "Escape") return setCollage(null);
      if (stickersOpen && e.key === "Escape") return setStickersOpen(false);
      if (exportOpen && e.key === "Escape") return setExportOpen(false);
      if (brandOpen && e.key === "Escape") return setBrandOpen(false);
      if (templatesOpen && e.key === "Escape") return setTemplatesOpen(false);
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
      const mod = e.ctrlKey || e.metaKey;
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

  if (!studio || !doc) {
    return <div className="loading">{error ?? "Đang tải SGM Studio…"}</div>;
  }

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
    const id = studio.hitTest(p.x, p.y) ?? null;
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
  };
  const onPointerUp = () => {
    if (brush) {
      if (strokePts) paintStroke(strokePts);
      setStrokePts(null);
      return;
    }
    if (drag && (Math.abs(drag.dx) > 1 || Math.abs(drag.dy) > 1)) {
      run({
        op: "batch",
        label: "Di chuyển",
        commands: drag.ids.map((id) => {
          const f = drag.frames[id];
          return {
            op: "update_layer",
            id,
            patch: { frame: { ...f, x: Math.round(f.x + drag.dx), y: Math.round(f.y + drag.dy) } },
          } as Command;
        }),
      });
    }
    setDrag(null);
  };

  const imageLayer = layer?.type === "image" ? (layer as Layer & ImageContent) : null;

  const beginCrop = () => {
    if (!imageLayer) return;
    let info = assets[imageLayer.asset];
    if (!info) {
      // Images made by the brush get their preview URL only when needed.
      const png = studio.assetPng(imageLayer.asset);
      const [width, height] = studio.assetSize(imageLayer.asset);
      if (!png) return setError("Chưa có ảnh gốc để cắt");
      info = { url: pngUrl(png), width, height };
      setAssets((a) => ({ ...a, [imageLayer.asset]: info! }));
    }
    if (imageLayer.rotation) return setError("Đưa góc xoay về 0 rồi hãy cắt ảnh");
    setCrop(startCrop(imageLayer.id, imageLayer.frame, imageLayer, info.width, info.height));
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
    setStickersOpen(false);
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
    if (run({ op: "add_layer", layer: l })) setSelected(l.id);
  };
  const center = (w: number, h: number): Frame => ({
    x: Math.round((doc.width - w) / 2),
    y: Math.round((doc.height - h) / 2),
    w,
    h,
  });

  const addText = () =>
    add({
      id: studio.nextId("text"),
      name: "Chữ",
      frame: center(600, 120),
      type: "text",
      text: "Chữ mới",
      font_size: 72,
      color: brand.dark,
      weight: "bold",
      align: "center",
      font: fontFor(brand, 72),
    });
  const addShape = (shape: "rect" | "ellipse") =>
    add({
      id: studio.nextId(shape),
      name: shape === "rect" ? "Hình chữ nhật" : "Hình tròn",
      frame: center(300, 300),
      type: "shape",
      shape,
      fill: "#3B82F6",
      corner_radius: shape === "rect" ? 24 : 0,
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
      const where = sizes.length
        ? await saveBytes(new Uint8Array(studio.exportSizes(JSON.stringify(sizes), format)), `sgm-studio-${format}.zip`, "zip")
        : await saveBytes(new Uint8Array(studio.exportFile(format, scale)), `sgm-studio.${format}`, format);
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
      setTemplatesOpen(false);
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
    setBrandOpen(false);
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
      const where = await saveBytes(new Uint8Array(studio.saveProject()), "thiet-ke.sgm", "sgm");
      if (where) setNotice(`Đã lưu dự án: ${where}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const openProject = async () => {
    const [file] = await pickFiles(".sgm,application/zip");
    if (!file) return;
    try {
      const next = Studio.fromProject(new Uint8Array(await file.arrayBuffer()));
      const infos: Record<string, AssetInfo> = {};
      for (const id of next.assetIds()) {
        const png = next.assetPng(id);
        const [width, height] = next.assetSize(id);
        if (png) infos[id] = { url: pngUrl(png), width, height };
      }
      setCrop(null);
      setCollage(null);
      setSelected(null);
      setAssets(infos);
      setStudio(next);
      setVersion((v) => v + 1);
      setNotice(`Đã mở ${file.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const moveBy = (delta: number) => {
    if (!layer) return;
    const i = doc.layers.findIndex((l) => l.id === layer.id) + delta;
    if (i >= 0 && i < doc.layers.length) run({ op: "move_layer", id: layer.id, index: i });
  };

  const selBoxes = doc.layers
    .filter((l) => live.includes(l.id))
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

  return (
    <SwatchContext.Provider value={brandColors(brand)}>
    <div className="app">
      <header className="toolbar">
        <div className="brand">
          <span className="logo">Σ</span> SGM Studio <span className="mode">Cọ</span>
        </div>
        <button onClick={addText}>Thêm chữ</button>
        <button onClick={() => addShape("rect")}>Hình chữ nhật</button>
        <button onClick={() => addShape("ellipse")}>Hình tròn</button>
        <label className="button">
          Thêm ảnh
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) addImage(f);
              e.target.value = "";
            }}
          />
        </label>
        <button onClick={makeCollage} disabled={!!busy}>
          Ghép ảnh
        </button>
        <button className={stickersOpen ? "active" : ""} onClick={() => setStickersOpen(!stickersOpen)}>
          Sticker
        </button>
        <button className={templatesOpen ? "active" : ""} onClick={() => setTemplatesOpen(!templatesOpen)}>
          Mẫu
        </button>
        <button className={brandOpen ? "active" : ""} onClick={() => setBrandOpen(!brandOpen)}>
          Bộ nhận diện
        </button>
        <span className="spacer" />
        <button onClick={openProject}>Mở</button>
        <button onClick={saveProject}>Lưu</button>
        <button onClick={undo} disabled={!studio.undoLabel()} title={studio.undoLabel() ?? ""}>
          Hoàn tác
        </button>
        <button onClick={redo} disabled={!studio.redoLabel()} title={studio.redoLabel() ?? ""}>
          Làm lại
        </button>
        <button className="primary" onClick={() => setExportOpen(!exportOpen)}>
          Xuất file
        </button>
      </header>

      <aside className="panel left">
        <h3>Layer</h3>
        <ul className="layers">
          {[...doc.layers].reverse().map((l) => (
            <li
              key={l.id}
              className={live.includes(l.id) ? "active" : ""}
              onClick={(e) => (e.shiftKey ? toggleSelected(l.id) : setSelected(l.id))}
            >
              <button
                className="eye"
                title={l.visible === false ? "Hiện" : "Ẩn"}
                onClick={(e) => {
                  e.stopPropagation();
                  run({ op: "update_layer", id: l.id, patch: { visible: l.visible === false } });
                }}
              >
                {l.visible === false ? "○" : "●"}
              </button>
              <span>{l.name || l.id}</span>
              <small>{TYPE_LABEL[l.type]}</small>
            </li>
          ))}
        </ul>
      </aside>

      <main className="stage" ref={stageRef}>
        <div
          className="canvas-wrap"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={() => imageLayer && !crop && !brush && beginCrop()}
          onPointerLeave={() => setCursor(null)}
          style={brush ? { cursor: "none" } : undefined}
        >
          <canvas ref={canvasRef} />
          {crop && assets[doc.layers.find((l) => l.id === crop.layerId)?.type === "image"
            ? (doc.layers.find((l) => l.id === crop.layerId) as Layer & ImageContent).asset
            : ""] && (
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
              />
            ))}
          {drag?.guidesX.map((x) => (
            <div key={`gx${x}`} className="guide v" style={{ left: x * viewScale }} />
          ))}
          {drag?.guidesY.map((y) => (
            <div key={`gy${y}`} className="guide h" style={{ top: y * viewScale }} />
          ))}
        </div>
      </main>

      <aside className="panel right">
        {crop ? (
          <>
            <h3>Cắt ảnh</h3>
            <p className="hint">Kéo các góc hoặc cạnh, kéo bên trong để dời. Enter để xong, Esc để hủy.</p>
            <div className="row">
              {RATIOS.map((r) => (
                <button
                  key={r.label}
                  className={crop.ratio === r.value ? "active" : ""}
                  onClick={() => setCrop(applyRatio(crop, r.value))}
                >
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
        ) : templatesOpen ? (
          <TemplatePanel
            brand={brand}
            product={hasAsset("product") ? studio.assetPng("product") ?? null : null}
            onPick={applyTemplate}
            onClose={() => setTemplatesOpen(false)}
          />
        ) : brandOpen ? (
          <BrandPanel
            brand={brand}
            onChange={updateBrand}
            onAddLogo={addLogo}
            onApplyFonts={applyBrandFonts}
            onError={setError}
            onClose={() => setBrandOpen(false)}
          />
        ) : exportOpen ? (
          <ExportPanel
            width={doc.width}
            height={doc.height}
            busy={!!busy}
            onExport={exportDesign}
            onClose={() => setExportOpen(false)}
          />
        ) : stickersOpen ? (
          <StickerPanel onPick={addSticker} onClose={() => setStickersOpen(false)} />
        ) : collage ? (
          <CollagePanel
            collage={collage}
            onChange={changeCollage}
            onEnd={endMerge}
            onDone={() => setCollage(null)}
          />
        ) : live.length > 1 ? (
          <ArrangePanel
            count={live.length}
            grouped={selLayers.some((l) => l.group)}
            onAlign={alignSel}
            onDistribute={distributeSel}
            onGroup={groupSel}
            onUngroup={ungroupSel}
            onFlip={(axis) =>
              patchAll("Lật", (l) => (axis === "x" ? { flip_x: !l.flip_x } : { flip_y: !l.flip_y }))
            }
          />
        ) : layer ? (
          <Properties
            key={layer.id}
            layer={layer}
            patch={patch}
            patchContent={patchContent}
            remove={() => run({ op: "remove_layer", id: layer.id }) && setSelected(null)}
            moveBy={moveBy}
            onCrop={beginCrop}
            onRemoveBackground={cutOutBackground}
            onBrush={beginBrush}
            onReplace={replaceImage}
            onAlign={alignSel}
            onUngroup={layer.group ? ungroupSel : undefined}
            busy={!!busy}
            patchMerging={(p, key) => runMerging({ op: "update_layer", id: layer.id, patch: p }, key)}
            endMerge={endMerge}
          />
        ) : (
          <>
            <h3>Khung</h3>
            <p className="hint">
              {doc.width} × {doc.height} px. Bấm vào một layer trên khung để sửa.
            </p>
            <ColorField label="Màu nền" value={doc.background} onChange={(c) => run({ op: "set_canvas", background: c })} />
            <CanvasSize key={`${doc.width}x${doc.height}`} width={doc.width} height={doc.height} onResize={resizeCanvas} />
          </>
        )}

        <h3>Lệnh</h3>
        <p className="hint">
          AI sửa thiết kế bằng đúng các lệnh này, nên mọi thứ AI làm đều undo được. Thử dán lệnh rồi bấm Áp dụng.
        </p>
        <textarea
          className="commands"
          value={commandText}
          spellCheck={false}
          onChange={(e) => setCommandText(e.target.value)}
        />
        <button className="primary" onClick={() => run(commandText)}>
          Áp dụng
        </button>
      </aside>

      {busy && (
        <div className="busy">
          <span className="spinner" /> {busy}
        </div>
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

/** A colour picker with the brand colours as one-tap swatches. */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const swatches = useContext(SwatchContext);
  return (
    <div className="field">
      <span>{label}</span>
      <div className="color-row">
        <input type="color" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        {swatches.map((c, i) => (
          <button
            key={i}
            className="swatch"
            title={`Màu của shop ${c}`}
            style={{ background: c }}
            onClick={() => onChange(c.toUpperCase())}
          />
        ))}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Properties({
  layer,
  patch,
  patchContent,
  remove,
  moveBy,
  onCrop,
  onRemoveBackground,
  onBrush,
  onReplace,
  onAlign,
  onUngroup,
  busy,
  patchMerging,
  endMerge,
}: {
  layer: Layer;
  patch: (p: LayerPatch) => unknown;
  patchContent: (c: Partial<TextContent> | Partial<ShapeContent>) => unknown;
  remove: () => unknown;
  moveBy: (d: number) => void;
  onCrop: () => void;
  onRemoveBackground: () => void;
  onBrush: () => void;
  onReplace: () => void;
  onAlign: (m: AlignMode) => void;
  onUngroup?: () => void;
  busy: boolean;
  patchMerging: (p: LayerPatch, key: string) => void;
  endMerge: () => void;
}) {
  const num = (v: string, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const f = layer.frame;

  return (
    <>
      <h3>{layer.name || layer.id}</h3>
      {layer.type === "text" && (
        <>
          <TextBox key={layer.text} value={layer.text} onCommit={(text) => patch({ text })} />
          <Field label="Cỡ chữ">
            <input
              key={layer.font_size}
              type="number"
              defaultValue={layer.font_size}
              onBlur={(e) => patchContent({ font_size: num(e.target.value, layer.font_size) })}
            />
          </Field>
          <ColorField label="Màu chữ" value={layer.color} onChange={(c) => patch({ color: c })} />
          <Field label="Phông chữ">
            <select
              value={layer.font || "Be Vietnam Pro"}
              onChange={(e) => patchContent({ font: e.target.value })}
            >
              {FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Độ đậm">
            <select
              value={layer.weight ?? "regular"}
              onChange={(e) => patchContent({ weight: e.target.value as TextContent["weight"] })}
            >
              <option value="regular">Thường</option>
              <option value="bold">Đậm</option>
              <option value="extra_bold">Rất đậm</option>
            </select>
          </Field>
          <Field label="Căn lề">
            <select
              value={layer.align ?? "left"}
              onChange={(e) => patchContent({ align: e.target.value as TextContent["align"] })}
            >
              <option value="left">Trái</option>
              <option value="center">Giữa</option>
              <option value="right">Phải</option>
            </select>
          </Field>
          <TextEffects layer={layer as Layer & TextContent} patch={patch} patchMerging={patchMerging} endMerge={endMerge} />
        </>
      )}
      {layer.type === "image" && (
        <ImageProperties
          layer={layer as Layer & ImageContent}
          patch={patch}
          patchMerging={patchMerging}
          endMerge={endMerge}
          onCrop={onCrop}
          onRemoveBackground={onRemoveBackground}
          onBrush={onBrush}
          onReplace={onReplace}
          busy={busy}
        />
      )}
      {layer.type === "vector" && (
        <>
          <Field label="Tô một màu">
            <input
              type="color"
              value={(layer.paths.find((x) => x.fill)?.fill ?? "#000000").slice(0, 7)}
              onChange={(e) => patch({ color: e.target.value.toUpperCase() })}
            />
          </Field>
          <p className="hint">Đổi màu sẽ tô mọi phần có màu nền. Hoàn tác để lấy lại màu gốc.</p>
        </>
      )}
      {layer.type === "shape" && (
        <>
          <ColorField label="Màu nền" value={layer.fill} onChange={(c) => patch({ color: c })} />
          {layer.shape === "rect" && (
            <Field label="Bo góc">
              <input
                key={layer.corner_radius ?? 0}
                type="number"
                min={0}
                defaultValue={layer.corner_radius ?? 0}
                onBlur={(e) => patchContent({ corner_radius: Math.max(0, num(e.target.value, 0)) })}
              />
            </Field>
          )}
        </>
      )}
      <div className="grid2">
        {(["x", "y", "w", "h"] as const).map((k) => (
          <Field key={k} label={k.toUpperCase()}>
            <input
              key={f[k]}
              type="number"
              defaultValue={Math.round(f[k])}
              onBlur={(e) => {
                const v = num(e.target.value, f[k]);
                if (v !== f[k]) patch({ frame: { ...f, [k]: k === "w" || k === "h" ? Math.max(0, v) : v } });
              }}
            />
          </Field>
        ))}
      </div>
      <Field label="Xoay (độ)">
        <input
          key={layer.rotation ?? 0}
          type="number"
          defaultValue={layer.rotation ?? 0}
          onBlur={(e) => patch({ rotation: num(e.target.value, layer.rotation ?? 0) })}
        />
      </Field>
      <h3>Sắp xếp</h3>
      <div className="row">
        <button title="Căn giữa khung theo chiều ngang" onClick={() => onAlign("hcenter")}>
          Giữa ngang
        </button>
        <button title="Căn giữa khung theo chiều dọc" onClick={() => onAlign("vcenter")}>
          Giữa dọc
        </button>
        <button className={layer.flip_x ? "active" : ""} onClick={() => patch({ flip_x: !layer.flip_x })}>
          Lật ngang
        </button>
        <button className={layer.flip_y ? "active" : ""} onClick={() => patch({ flip_y: !layer.flip_y })}>
          Lật dọc
        </button>
        {onUngroup && <button onClick={onUngroup}>Bỏ nhóm</button>}
      </div>
      <ShadowControls layer={layer} patch={patch} patchMerging={patchMerging} endMerge={endMerge} />
      <Slider
        label="Độ mờ"
        value={Math.round((layer.opacity ?? 1) * 100)}
        min={0}
        max={100}
        unit="%"
        onChange={(v) => patchMerging({ opacity: v / 100 }, `opacity:${layer.id}`)}
        onEnd={endMerge}
      />
      <div className="row">
        <button onClick={() => moveBy(1)}>Đưa lên</button>
        <button onClick={() => moveBy(-1)}>Đưa xuống</button>
        <button className="danger" onClick={remove}>
          Xóa
        </button>
      </div>
    </>
  );
}

function ImageProperties({
  layer,
  patch,
  patchMerging,
  endMerge,
  onCrop,
  onRemoveBackground,
  onBrush,
  onReplace,
  busy,
}: {
  layer: Layer & ImageContent;
  patch: (p: LayerPatch) => unknown;
  patchMerging: (p: LayerPatch, key: string) => void;
  endMerge: () => void;
  onCrop: () => void;
  onRemoveBackground: () => void;
  onBrush: () => void;
  onReplace: () => void;
  busy: boolean;
}) {
  const content = contentOf(layer) as ImageContent;
  const withContent = (c: Partial<ImageContent>): ImageContent => {
    const next: ImageContent = { ...content, ...c };
    if (next.adjust && !Object.keys(cleanAdjust(next.adjust)).length) delete next.adjust;
    if (!next.corner_radius) delete next.corner_radius;
    if (next.mask === "rect") delete next.mask;
    if (!next.border) delete next.border;
    if (!next.outline) delete next.outline;
    return next;
  };
  const setAdjust = (key: keyof Adjust, v: number) =>
    patchMerging(
      { content: withContent({ adjust: cleanAdjust({ ...content.adjust, [key]: v / 100 }) }) },
      `adjust:${layer.id}:${key}`,
    );
  const mask = content.mask ?? "rect";
  const border = content.border;

  return (
    <>
      <div className="row">
        <button onClick={onCrop}>Cắt ảnh</button>
        <button onClick={onRemoveBackground} disabled={busy}>
          Tách nền
        </button>
        <button onClick={onBrush}>Sửa mép</button>
        <button onClick={onReplace}>Thay ảnh</button>
      </div>
      <p className="hint">
        Nhấp đúp vào ảnh để cắt. Tách nền chạy ngay trên máy. Sửa mép để tẩy chỗ còn sót hoặc vẽ lại chỗ bị mất.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={!!content.outline}
          onChange={(e) =>
            patch({ content: withContent({ outline: e.target.checked ? { color: "#FFFFFF", width: 12 } : undefined }) })
          }
        />
        Làm sticker (viền theo hình)
      </label>
      {content.outline && (
        <>
          <Field label="Màu viền sticker">
            <input
              type="color"
              value={content.outline.color.slice(0, 7)}
              onChange={(e) =>
                patch({ content: withContent({ outline: { ...content.outline!, color: e.target.value.toUpperCase() } }) })
              }
            />
          </Field>
          <Slider
            label="Độ dày viền sticker"
            value={Math.round(content.outline.width)}
            min={2}
            max={60}
            unit=" px"
            onChange={(v) => patchMerging({ content: withContent({ outline: { ...content.outline!, width: v } }) }, `outline:${layer.id}`)}
            onEnd={endMerge}
          />
        </>
      )}

      <h3>Bộ lọc</h3>
      <div className="row">
        {FILTERS.map((flt) => (
          <button
            key={flt.label}
            className={sameAdjust(content.adjust, flt.adjust) ? "active" : ""}
            onClick={() => patch({ content: withContent({ adjust: cleanAdjust(flt.adjust) }) })}
          >
            {flt.label}
          </button>
        ))}
      </div>
      {ADJUSTMENTS.map(({ key, label }) => (
        <Slider
          key={key}
          label={label}
          value={Math.round((content.adjust?.[key] ?? 0) * 100)}
          min={-100}
          max={100}
          onChange={(v) => setAdjust(key, v)}
          onEnd={endMerge}
        />
      ))}

      <h3>Khung</h3>
      <div className="row">
        {MASKS.map((m) => (
          <button
            key={m.id}
            className={mask === m.id ? "active" : ""}
            onClick={() => patch({ content: withContent({ mask: m.id }) })}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mask === "rect" && (
        <Slider
          label="Bo góc"
          value={Math.round(content.corner_radius ?? 0)}
          min={0}
          max={Math.round(Math.min(layer.frame.w, layer.frame.h) / 2)}
          unit=" px"
          onChange={(v) => patchMerging({ content: withContent({ corner_radius: v }) }, `radius:${layer.id}`)}
          onEnd={endMerge}
        />
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={!!border}
          onChange={(e) =>
            patch({ content: withContent({ border: e.target.checked ? { color: "#FFFFFF", width: 8 } : undefined }) })
          }
        />
        Viền
      </label>
      {border && (
        <>
          <Field label="Màu viền">
            <input
              type="color"
              value={border.color.slice(0, 7)}
              onChange={(e) => patch({ content: withContent({ border: { ...border, color: e.target.value.toUpperCase() } }) })}
            />
          </Field>
          <Slider
            label="Độ dày viền"
            value={Math.round(border.width)}
            min={1}
            max={60}
            unit=" px"
            onChange={(v) => patchMerging({ content: withContent({ border: { ...border, width: v } }) }, `border:${layer.id}`)}
            onEnd={endMerge}
          />
        </>
      )}
    </>
  );
}

const TEXT_STYLES: { label: string; content: Partial<TextContent>; shadow: Shadow | null }[] = [
  { label: "Gốc", content: { stroke: undefined, curve: undefined, letter_spacing: undefined }, shadow: null },
  {
    label: "Giá sốc",
    content: { color: "#FFFFFF", weight: "extra_bold", stroke: { color: "#DC2626", width: 6 }, curve: undefined },
    shadow: { color: "#00000055", x: 0, y: 6, blur: 4 },
  },
  {
    label: "Khuyến mãi",
    content: { color: "#FDE047", weight: "extra_bold", stroke: { color: "#1F2937", width: 5 }, curve: undefined },
    shadow: null,
  },
  {
    label: "Chữ nổi",
    content: { color: "#FFFFFF", weight: "bold", stroke: undefined },
    shadow: { color: "#00000088", x: 0, y: 4, blur: 8 },
  },
  { label: "Tiêu đề cong", content: { weight: "extra_bold", curve: 0.4 }, shadow: null },
  { label: "Chữ giãn", content: { weight: "regular", letter_spacing: 0.2, stroke: undefined }, shadow: null },
];

function TextEffects({
  layer,
  patch,
  patchMerging,
  endMerge,
}: {
  layer: Layer & TextContent;
  patch: (p: LayerPatch) => unknown;
  patchMerging: (p: LayerPatch, key: string) => void;
  endMerge: () => void;
}) {
  const content = contentOf(layer) as TextContent;
  const withContent = (c: Partial<TextContent>): TextContent => {
    const next: TextContent = { ...content, ...c };
    if (!next.stroke) delete next.stroke;
    if (!next.curve) delete next.curve;
    if (!next.letter_spacing) delete next.letter_spacing;
    return next;
  };
  const stroke = content.stroke;
  return (
    <>
      <h3>Kiểu chữ</h3>
      <div className="row">
        {TEXT_STYLES.map((st) => (
          <button key={st.label} onClick={() => patch({ content: withContent(st.content), shadow: st.shadow })}>
            {st.label}
          </button>
        ))}
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={!!stroke}
          onChange={(e) =>
            patch({ content: withContent({ stroke: e.target.checked ? { color: "#FFFFFF", width: 4 } : undefined }) })
          }
        />
        Viền chữ
      </label>
      {stroke && (
        <div className="grid2">
          <Field label="Màu viền">
            <input
              type="color"
              value={stroke.color.slice(0, 7)}
              onChange={(e) => patch({ content: withContent({ stroke: { ...stroke, color: e.target.value.toUpperCase() } }) })}
            />
          </Field>
          <Slider
            label="Dày"
            value={Math.round(stroke.width)}
            min={1}
            max={30}
            unit=" px"
            onChange={(v) => patchMerging({ content: withContent({ stroke: { ...stroke, width: v } }) }, `tstroke:${layer.id}`)}
            onEnd={endMerge}
          />
        </div>
      )}
      <Slider
        label="Chữ cong"
        value={Math.round((content.curve ?? 0) * 100)}
        min={-100}
        max={100}
        onChange={(v) => patchMerging({ content: withContent({ curve: v / 100 }) }, `curve:${layer.id}`)}
        onEnd={endMerge}
      />
      <Slider
        label="Giãn chữ"
        value={Math.round((content.letter_spacing ?? 0) * 100)}
        min={-20}
        max={100}
        onChange={(v) => patchMerging({ content: withContent({ letter_spacing: v / 100 }) }, `spacing:${layer.id}`)}
        onEnd={endMerge}
      />
    </>
  );
}

function ShadowControls({
  layer,
  patch,
  patchMerging,
  endMerge,
}: {
  layer: Layer;
  patch: (p: LayerPatch) => unknown;
  patchMerging: (p: LayerPatch, key: string) => void;
  endMerge: () => void;
}) {
  const sh = layer.shadow;
  const set = (field: "x" | "y" | "blur") => (v: number) =>
    sh && patchMerging({ shadow: { ...sh, [field]: v } }, `shadow:${layer.id}:${field}`);
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={!!sh}
          onChange={(e) => patch({ shadow: e.target.checked ? { color: "#00000066", x: 0, y: 8, blur: 10 } : null })}
        />
        Bóng đổ
      </label>
      {sh && (
        <>
          <Field label="Màu bóng">
            <input
              type="color"
              value={sh.color.slice(0, 7)}
              onChange={(e) => patch({ shadow: { ...sh, color: e.target.value.toUpperCase() + sh.color.slice(7) } })}
            />
          </Field>
          <div className="grid2">
            <Slider label="Lệch ngang" value={Math.round(sh.x)} min={-60} max={60} onChange={set("x")} onEnd={endMerge} />
            <Slider label="Lệch dọc" value={Math.round(sh.y)} min={-60} max={60} onChange={set("y")} onEnd={endMerge} />
          </div>
          <Slider label="Độ nhòe" value={Math.round(sh.blur)} min={0} max={60} unit=" px" onChange={set("blur")} onEnd={endMerge} />
        </>
      )}
    </>
  );
}

function ArrangePanel({
  count,
  grouped,
  onAlign,
  onDistribute,
  onGroup,
  onUngroup,
  onFlip,
}: {
  count: number;
  grouped: boolean;
  onAlign: (m: AlignMode) => void;
  onDistribute: (axis: "x" | "y") => void;
  onGroup: () => void;
  onUngroup: () => void;
  onFlip: (axis: "x" | "y") => void;
}) {
  const ALIGN: { m: AlignMode; label: string }[] = [
    { m: "left", label: "Trái" },
    { m: "hcenter", label: "Giữa ngang" },
    { m: "right", label: "Phải" },
    { m: "top", label: "Trên" },
    { m: "vcenter", label: "Giữa dọc" },
    { m: "bottom", label: "Dưới" },
  ];
  return (
    <>
      <h3>Đang chọn {count} layer</h3>
      <p className="hint">Giữ Shift khi bấm để chọn thêm hoặc bỏ bớt. Kéo để dời cả nhóm, giữ Alt để tắt bắt dính.</p>
      <h3>Căn</h3>
      <div className="row">
        {ALIGN.map((a) => (
          <button key={a.m} onClick={() => onAlign(a.m)}>
            {a.label}
          </button>
        ))}
      </div>
      <div className="row">
        <button disabled={count < 3} onClick={() => onDistribute("x")}>
          Dàn đều ngang
        </button>
        <button disabled={count < 3} onClick={() => onDistribute("y")}>
          Dàn đều dọc
        </button>
      </div>
      <div className="row">
        <button onClick={onGroup}>Gom nhóm</button>
        {grouped && <button onClick={onUngroup}>Bỏ nhóm</button>}
        <button onClick={() => onFlip("x")}>Lật ngang</button>
        <button onClick={() => onFlip("y")}>Lật dọc</button>
      </div>
    </>
  );
}

function TemplatePanel({
  brand,
  product,
  onPick,
  onClose,
}: {
  brand: Brand;
  product: Uint8Array | null;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  // Draw each template small with the real renderer, in the shop's colours.
  useEffect(() => {
    const urls: string[] = [];
    const out: Record<string, string> = {};
    for (const t of TEMPLATES) {
      try {
        const d = buildTemplate(t.id, brand, !!product, !!brand.logo);
        const s = new Studio(JSON.stringify(d));
        if (product) s.addPngAsset("product", product);
        if (brand.logo) s.addPngAsset("brand-logo", dataUrlBytes(brand.logo));
        const url = pngUrl(s.renderPng(220 / Math.max(d.width, d.height)));
        s.free();
        urls.push(url);
        out[t.id] = url;
      } catch {
        // A thumbnail that fails just stays blank.
      }
    }
    setThumbs(out);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [brand, product]);
  return (
    <>
      <h3>Mẫu</h3>
      <p className="hint">
        Mẫu dùng màu, phông và logo trong Bộ nhận diện. Dùng mẫu sẽ thay thiết kế đang mở, bấm Ctrl+Z để lấy lại.
      </p>
      <div className="template-grid">
        {TEMPLATES.map((t) => (
          <button key={t.id} className="template" onClick={() => onPick(t.id)} title={t.note}>
            {thumbs[t.id] ? <img src={thumbs[t.id]} alt="" /> : <div className="thumb-empty" />}
            <b>{t.name}</b>
            <small>{t.note}</small>
          </button>
        ))}
      </div>
      <button onClick={onClose}>Đóng</button>
    </>
  );
}

function BrandPanel({
  brand,
  onChange,
  onAddLogo,
  onApplyFonts,
  onError,
  onClose,
}: {
  brand: Brand;
  onChange: (b: Brand) => void;
  onAddLogo: () => void;
  onApplyFonts: () => void;
  onError: (e: string) => void;
  onClose: () => void;
}) {
  const COLORS = [
    { key: "primary", label: "Màu chính" },
    { key: "accent", label: "Màu nhấn" },
    { key: "dark", label: "Màu chữ" },
    { key: "light", label: "Màu nền sáng" },
  ] as const;
  return (
    <>
      <h3>Bộ nhận diện</h3>
      <p className="hint">Lưu một lần trên máy này. Mẫu, chữ mới và ô chọn màu sẽ dùng các màu, phông và logo này.</p>
      <Field label="Tên shop">
        <input value={brand.name} onChange={(e) => onChange({ ...brand, name: e.target.value })} placeholder="Ví dụ: Đồ chơi Bé Vui" />
      </Field>
      <div className="grid2">
        {COLORS.map((c) => (
          <Field key={c.key} label={c.label}>
            <input
              type="color"
              value={brand[c.key]}
              onChange={(e) => onChange({ ...brand, [c.key]: e.target.value.toUpperCase() })}
            />
          </Field>
        ))}
      </div>
      <div className="grid2">
        {(["heading", "body"] as const).map((k) => (
          <Field key={k} label={k === "heading" ? "Phông tiêu đề" : "Phông nội dung"}>
            <select value={brand[k]} onChange={(e) => onChange({ ...brand, [k]: e.target.value as Brand["heading"] })}>
              {FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </Field>
        ))}
      </div>
      <h3>Logo</h3>
      {brand.logo ? <img className="brand-logo" src={brand.logo} alt="Logo của shop" /> : <p className="hint">Chưa có logo.</p>}
      <div className="row">
        <button
          onClick={async () => {
            const [f] = await pickFiles("image/*");
            if (!f) return;
            try {
              onChange({ ...brand, logo: await logoDataUrl(f) });
            } catch (e) {
              onError(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          {brand.logo ? "Đổi logo" : "Chọn logo"}
        </button>
        {brand.logo && <button onClick={onAddLogo}>Thêm logo vào thiết kế</button>}
        {brand.logo && (
          <button className="danger" onClick={() => onChange({ ...brand, logo: undefined })}>
            Bỏ logo
          </button>
        )}
      </div>
      <div className="row">
        <button onClick={onApplyFonts}>Dùng phông của shop cho thiết kế này</button>
        <button onClick={() => onChange({ ...DEFAULT_BRAND, name: brand.name, logo: brand.logo })}>Về màu mặc định</button>
      </div>
      <button onClick={onClose}>Đóng</button>
    </>
  );
}

function CanvasSize({
  width,
  height,
  onResize,
}: {
  width: number;
  height: number;
  onResize: (w: number, h: number, fit: boolean) => void;
}) {
  const [w, setW] = useState(width);
  const [h, setH] = useState(height);
  const [fit, setFit] = useState(true);
  const ok = (v: number) => Number.isInteger(v) && v >= 16 && v <= 8000;
  return (
    <>
      <h3>Cỡ khung</h3>
      <div className="preset-list">
        {CANVAS_PRESETS.map((p) => (
          <button
            key={p.id}
            className={p.w === width && p.h === height ? "active" : ""}
            title={p.note}
            onClick={() => onResize(p.w, p.h, fit)}
          >
            <b>{p.label}</b> {p.w}×{p.h}
            <small>{p.note}</small>
          </button>
        ))}
      </div>
      <div className="grid2">
        <Field label="Rộng (px)">
          <input type="number" value={w} min={16} max={8000} onChange={(e) => setW(Math.round(Number(e.target.value)))} />
        </Field>
        <Field label="Cao (px)">
          <input type="number" value={h} min={16} max={8000} onChange={(e) => setH(Math.round(Number(e.target.value)))} />
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} />
        Co giãn nội dung cho vừa khung mới
      </label>
      <button disabled={!ok(w) || !ok(h)} onClick={() => onResize(w, h, fit)}>
        Đổi cỡ
      </button>
    </>
  );
}

function ExportPanel({
  width,
  height,
  busy,
  onExport,
  onClose,
}: {
  width: number;
  height: number;
  busy: boolean;
  onExport: (format: "png" | "jpg" | "pdf", scale: number, sizes: [number, number][]) => void;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<"png" | "jpg" | "pdf">("png");
  const [scale, setScale] = useState(1);
  const [many, setMany] = useState<string[]>([]);
  const sizes = CANVAS_PRESETS.filter((p) => many.includes(p.id)).map((p) => [p.w, p.h] as [number, number]);
  const FORMATS = [
    { id: "png", label: "PNG", note: "Nét nhất, giữ nền trong suốt" },
    { id: "jpg", label: "JPG", note: "Nhẹ, hợp để đăng lên sàn và mạng xã hội" },
    { id: "pdf", label: "PDF", note: "Để in, ảnh vẽ gấp đôi độ nét" },
  ] as const;
  return (
    <>
      <h3>Xuất file</h3>
      <div className="row">
        {FORMATS.map((f) => (
          <button key={f.id} className={format === f.id ? "active" : ""} title={f.note} onClick={() => setFormat(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <p className="hint">{FORMATS.find((f) => f.id === format)!.note}</p>
      {format !== "pdf" && (
        <div className="row">
          {[1, 2].map((s) => (
            <button key={s} className={scale === s ? "active" : ""} onClick={() => setScale(s)}>
              {s === 1 ? `Gốc ${width}×${height}` : `Gấp đôi ${width * 2}×${height * 2}`}
            </button>
          ))}
        </div>
      )}
      <h3>Xuất nhiều cỡ một lần</h3>
      <p className="hint">Tích các cỡ cần có: mỗi cỡ là một file trong một tệp ZIP, nội dung co giãn cho vừa.</p>
      {CANVAS_PRESETS.map((p) => (
        <label key={p.id} className="check">
          <input
            type="checkbox"
            checked={many.includes(p.id)}
            onChange={(e) => setMany(e.target.checked ? [...many, p.id] : many.filter((x) => x !== p.id))}
          />
          {p.label} {p.w}×{p.h}
        </label>
      ))}
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => onExport(format, format === "pdf" ? 2 : scale, sizes)}>
          {sizes.length ? `Xuất ${sizes.length} cỡ (ZIP)` : `Xuất ${format.toUpperCase()}`}
        </button>
        <button onClick={onClose}>Đóng</button>
      </div>
    </>
  );
}

function BrushPanel({
  brush,
  canRestore,
  onChange,
  onDone,
}: {
  brush: Brush;
  canRestore: boolean;
  onChange: (b: Brush) => void;
  onDone: () => void;
}) {
  return (
    <>
      <h3>Sửa mép</h3>
      <p className="hint">
        Tô lên ảnh: <b>Tẩy</b> làm trong suốt chỗ nền còn sót, <b>Khôi phục</b> vẽ lại chỗ bị tách mất từ ảnh gốc. Mỗi
        nét là một bước hoàn tác. Phím [ và ] đổi cỡ cọ.
      </p>
      <div className="row">
        <button className={brush.mode === "erase" ? "active" : ""} onClick={() => onChange({ ...brush, mode: "erase" })}>
          Tẩy
        </button>
        <button
          className={brush.mode === "restore" ? "active" : ""}
          disabled={!canRestore}
          title={canRestore ? "" : "Chỉ dùng được với ảnh đã tách nền"}
          onClick={() => onChange({ ...brush, mode: "restore" })}
        >
          Khôi phục
        </button>
      </div>
      <Slider
        label="Cỡ cọ"
        value={brush.size}
        min={4}
        max={300}
        unit=" px"
        onChange={(size) => onChange({ ...brush, size })}
        onEnd={() => {}}
      />
      <Slider
        label="Độ cứng mép cọ"
        value={Math.round(brush.hardness * 100)}
        min={0}
        max={100}
        unit="%"
        onChange={(v) => onChange({ ...brush, hardness: v / 100 })}
        onEnd={() => {}}
      />
      <button className="primary" onClick={onDone}>
        Xong
      </button>
    </>
  );
}

function StickerPanel({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  return (
    <>
      <h3>Sticker</h3>
      <p className="hint">Bấm để thêm vào giữa khung. Đổi màu, cỡ, xoay như layer thường.</p>
      <div className="sticker-grid">
        {STICKERS.map((st) => (
          <button key={st.id} className="sticker" title={st.name} onClick={() => onPick(st.id)}>
            <StickerPreview content={st.content} />
            <span>{st.name}</span>
          </button>
        ))}
      </div>
      <button onClick={onClose}>Đóng</button>
    </>
  );
}

function StickerPreview({ content }: { content: VectorContent }) {
  const [w, h] = content.view_box;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={48} height={48} aria-hidden="true">
      {content.paths.map((pth, i) => (
        <path
          key={i}
          d={pth.d}
          fill={pth.fill ?? "none"}
          stroke={pth.stroke?.color}
          strokeWidth={pth.stroke?.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

function CollagePanel({
  collage,
  onChange,
  onEnd,
  onDone,
}: {
  collage: Collage;
  onChange: (c: Collage, merge?: string) => void;
  onEnd: () => void;
  onDone: () => void;
}) {
  return (
    <>
      <h3>Ghép ảnh</h3>
      <p className="hint">
        {collage.ids.length} ảnh. Chọn bố cục, khoảng cách và bo góc. Ảnh thừa so với bố cục sẽ được ẩn, bật lại ở bảng
        Layer.
      </p>
      <div className="row">
        {LAYOUTS.map((l) => (
          <button
            key={l.id}
            className={collage.layout === l.id ? "active" : ""}
            onClick={() => onChange({ ...collage, layout: l.id })}
          >
            {l.label}
          </button>
        ))}
      </div>
      <Slider
        label="Khoảng cách"
        value={collage.gap}
        min={0}
        max={80}
        unit=" px"
        onChange={(gap) => onChange({ ...collage, gap }, "collage:gap")}
        onEnd={onEnd}
      />
      <Slider
        label="Bo góc"
        value={collage.radius}
        min={0}
        max={120}
        unit=" px"
        onChange={(radius) => onChange({ ...collage, radius }, "collage:radius")}
        onEnd={onEnd}
      />
      <p className="hint">Muốn đổi màu khe hở thì đổi màu nền khung. Bấm vào từng ảnh sau khi xong để thêm bộ lọc.</p>
      <button className="primary" onClick={onDone}>
        Xong
      </button>
    </>
  );
}

/** A range slider that sends at most one change per frame and reports when the drag ends. */
function Slider({
  label,
  value,
  min,
  max,
  unit = "",
  onChange,
  onEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (v: number) => void;
  onEnd: () => void;
}) {
  const [local, setLocal] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);
  const shown = local ?? value;
  const send = (v: number) => {
    setLocal(v);
    pending.current = v;
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (pending.current !== null) onChange(pending.current);
        pending.current = null;
      });
  };
  const end = () => {
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      if (pending.current !== null) onChange(pending.current);
      pending.current = null;
    }
    setLocal(null);
    onEnd();
  };
  return (
    <label className="field">
      <span>
        {label} <b>{shown > 0 && min < 0 ? `+${shown}` : shown}{unit}</b>
      </span>
      <input
        type="range"
        min={min}
        max={Math.max(min + 1, max)}
        value={shown}
        onChange={(e) => send(Number(e.target.value))}
        onPointerUp={end}
        onKeyUp={end}
        onBlur={() => local !== null && end()}
        onDoubleClick={() => {
          const reset = min < 0 ? 0 : value;
          onChange(reset);
          onEnd();
        }}
      />
    </label>
  );
}

function TextBox({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Field label="Nội dung">
      <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onCommit(text)} />
    </Field>
  );
}

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

function CropOverlay({
  crop,
  url,
  scale,
  onHandleDown,
  onMove,
  onUp,
}: {
  crop: CropState;
  url: string;
  scale: number;
  onHandleDown: (h: Handle) => (e: React.PointerEvent) => void;
  onMove: (e: React.PointerEvent) => void;
  onUp: () => void;
}) {
  const { full, box } = crop;
  const px = (f: Frame) => ({ left: f.x * scale, top: f.y * scale, width: f.w * scale, height: f.h * scale });
  const img = { left: (full.x - box.x) * scale, top: (full.y - box.y) * scale, width: full.w * scale, height: full.h * scale };
  const handles = crop.ratio ? HANDLES.filter((h) => h.length === 2) : HANDLES;
  return (
    <div className="crop-layer" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <img className="crop-full" src={url} style={px(full)} alt="" draggable={false} />
      <div className="crop-box" style={px(box)} onPointerDown={onHandleDown("move")}>
        <div className="crop-clip">
          <img src={url} style={img} alt="" draggable={false} />
        </div>
        <div className="crop-grid" />
        {handles.map((h) => (
          <span key={h} className={`crop-handle ${h}`} onPointerDown={onHandleDown(h)} />
        ))}
      </div>
    </div>
  );
}
