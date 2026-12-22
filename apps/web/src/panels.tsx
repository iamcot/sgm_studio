// Side panels and small controls used by the editor (apps/web/src/App.tsx).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Studio } from "./wasm/sgm_wasm.js";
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
import { colorsFromLogo } from "./logoColors";
import { pickFiles, saveBytes } from "./files";
import { ADJUSTMENTS, FILTERS, cleanAdjust, sameAdjust } from "./filters";
import { CURVE_PRESETS, CurvesEditor, cleanCurves, sameCurves } from "./curves";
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
import { Eye, EyeOff, GripVertical, Lock, LockOpen } from "lucide-react";



/** Brand colours, offered as swatches next to colour pickers. */
export const SwatchContext = createContext<string[]>([]);

export type Collage = { ids: string[]; layout: CollageLayout; gap: number; radius: number };
export type Brush = { layerId: string; mode: "erase" | "restore"; size: number; hardness: number };

export const MASKS: { id: ImageMask; label: string }[] = [
  { id: "rect", label: "Vuông" },
  { id: "ellipse", label: "Tròn" },
  { id: "heart", label: "Tim" },
  { id: "star", label: "Sao" },
  { id: "hexagon", label: "Lục giác" },
];

/** A colour picker with the brand colours as one-tap swatches. */
export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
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

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Properties({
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

export function ImageProperties({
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
    if (!next.curves) delete next.curves;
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

      <h3>Đường cong màu</h3>
      <div className="row">
        {CURVE_PRESETS.map((cp) => (
          <button
            key={cp.label}
            className={sameCurves(content.curves, cp.curves) ? "active" : ""}
            onClick={() => patch({ content: withContent({ curves: cleanCurves(cp.curves) }) })}
          >
            {cp.label}
          </button>
        ))}
      </div>
      <CurvesEditor
        curves={content.curves}
        onChange={(c, key) => patchMerging({ content: withContent({ curves: c }) }, `${key}:${layer.id}`)}
        onEnd={endMerge}
      />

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

export const TEXT_STYLES: { label: string; content: Partial<TextContent>; shadow: Shadow | null }[] = [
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

export function TextEffects({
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

export function ShadowControls({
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

export function ArrangePanel({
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

export function TemplatePanel({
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

export function BrandPanel({
  brand,
  onChange,
  onAddLogo,
  onApplyFonts,
  onError,
  onNotice,
  onClose,
}: {
  brand: Brand;
  onChange: (b: Brand) => void;
  onAddLogo: () => void;
  onApplyFonts: () => void;
  onError: (e: string) => void;
  onNotice: (s: string) => void;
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
      <p className="hint">Lưu một lần trên máy này. Mẫu, chữ mới và ô chọn màu sẽ dùng các màu, phông và logo này. Chọn logo là app tự lấy màu từ logo.</p>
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
              const logo = await logoDataUrl(f);
              const found = await colorsFromLogo(logo).catch(() => null);
              onChange({ ...brand, logo, ...(found ?? {}) });
              if (found) onNotice("Đã lấy 4 màu từ logo. Anh sửa lại từng màu ở trên nếu chưa ưng.");
            } catch (e) {
              onError(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          {brand.logo ? "Đổi logo" : "Chọn logo"}
        </button>
        {brand.logo && <button onClick={onAddLogo}>Thêm logo vào thiết kế</button>}
        {brand.logo && (
          <button
            onClick={async () => {
              const found = await colorsFromLogo(brand.logo!).catch(() => null);
              if (!found) return onError("Logo không có màu nào dùng được");
              onChange({ ...brand, ...found });
              onNotice("Đã lấy lại màu từ logo");
            }}
          >
            Lấy màu từ logo
          </button>
        )}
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

export function CanvasSize({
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

export function ExportPanel({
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

export function BrushPanel({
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

export function StickerPanel({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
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

export function StickerPreview({ content }: { content: VectorContent }) {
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

export function CollagePanel({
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
export function Slider({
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

export function TextBox({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Field label="Nội dung">
      <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onCommit(text)} />
    </Field>
  );
}

export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function CropOverlay({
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

const KIND_LABEL: Record<Layer["type"], string> = { text: "Chữ", shape: "Hình", image: "Ảnh", vector: "Sticker" };

/** The layer list, top layer first. Drag a row to change the order. */
export function LayerPanel({
  layers,
  selected,
  onSelect,
  onToggle,
  onMove,
}: {
  layers: Layer[];
  selected: string[];
  onSelect: (id: string, add: boolean) => void;
  onToggle: (id: string, field: "visible" | "locked") => void;
  onMove: (id: string, index: number) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <>
      <h3>Layer</h3>
      <p className="hint">Trên cùng danh sách là layer nằm trên cùng. Kéo để đổi thứ tự, giữ Shift để chọn nhiều.</p>
      <ul className="layer-list">
        {[...layers].reverse().map((l) => (
          <li
            key={l.id}
            draggable
            className={`${selected.includes(l.id) ? "active" : ""} ${over === l.id && dragId !== l.id ? "drop" : ""}`}
            onClick={(e) => onSelect(l.id, e.shiftKey)}
            onDragStart={(e) => {
              setDragId(l.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(l.id);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== l.id) onMove(dragId, layers.findIndex((x) => x.id === l.id));
              setDragId(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOver(null);
            }}
          >
            <GripVertical size={14} className="grip" />
            <span className={`kind kind-${l.type}`}>{KIND_LABEL[l.type]}</span>
            <span className="name">{l.name || (l.type === "text" ? l.text.split("\n")[0] : l.id)}</span>
            <button
              className="icon small"
              title={l.locked ? "Mở khóa" : "Khóa"}
              onClick={(e) => {
                e.stopPropagation();
                onToggle(l.id, "locked");
              }}
            >
              {l.locked ? <Lock size={14} /> : <LockOpen size={14} className="faint" />}
            </button>
            <button
              className="icon small"
              title={l.visible === false ? "Hiện" : "Ẩn"}
              onClick={(e) => {
                e.stopPropagation();
                onToggle(l.id, "visible");
              }}
            >
              {l.visible === false ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
