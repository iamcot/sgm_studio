import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import init, { Studio } from "./wasm/sgm_wasm.js";
import sampleDoc from "../../../examples/banner-sale.json?raw";
import sampleAiEdit from "../../../examples/ai-edit.json?raw";
import productCarUrl from "../../../examples/product-car.png?url";
import type { Command, Frame, Layer, LayerPatch, SgmDocument, ShapeContent, TextContent } from "./types";
import { contentOf } from "./types";

type Drag = { id: string; startX: number; startY: number; frame: Frame; dx: number; dy: number };

export default function App() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [commandText, setCommandText] = useState(sampleAiEdit.trim());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [viewScale, setViewScale] = useState(0.5);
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
      if (!cancelled) setStudio(s);
    })().catch((e) => setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const doc: SgmDocument | null = useMemo(
    () => (studio ? (JSON.parse(studio.documentJson()) as SgmDocument) : null),
    [studio, version],
  );
  const layer = doc?.layers.find((l) => l.id === selected) ?? null;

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
      const rgba = studio.renderRgba(scale);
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
  }, [studio, version, viewScale]);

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
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        if (run({ op: "remove_layer", id: selected })) setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, run, selected]);

  if (!studio || !doc) {
    return <div className="loading">{error ?? "Đang tải SGM Studio…"}</div>;
  }

  const toDoc = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / viewScale, y: (e.clientY - r.top) / viewScale };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const p = toDoc(e);
    const id = studio.hitTest(p.x, p.y) ?? null;
    setSelected(id);
    const hit = doc.layers.find((l) => l.id === id);
    if (hit && !hit.locked) {
      (e.target as Element).setPointerCapture(e.pointerId);
      setDrag({ id: hit.id, startX: p.x, startY: p.y, frame: hit.frame, dx: 0, dy: 0 });
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toDoc(e);
    setDrag({ ...drag, dx: p.x - drag.startX, dy: p.y - drag.startY });
  };
  const onPointerUp = () => {
    if (drag && (Math.abs(drag.dx) > 1 || Math.abs(drag.dy) > 1)) {
      const f = drag.frame;
      run({
        op: "update_layer",
        id: drag.id,
        patch: { frame: { ...f, x: Math.round(f.x + drag.dx), y: Math.round(f.y + drag.dy) } },
      });
    }
    setDrag(null);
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
      color: "#1F2937",
      weight: "bold",
      align: "center",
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
  const addImage = async (file: File) => {
    try {
      // The renderer reads PNG, so convert any image the browser can open.
      const bitmap = await createImageBitmap(file);
      const c = document.createElement("canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      c.getContext("2d")!.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob>((ok, fail) =>
        c.toBlob((b) => (b ? ok(b) : fail(new Error("Không đọc được ảnh"))), "image/png"),
      );
      const id = studio.nextId("image");
      studio.addPngAsset(id, new Uint8Array(await blob.arrayBuffer()));
      const s = Math.min(600 / bitmap.width, 600 / bitmap.height, 1);
      add({
        id,
        name: file.name,
        frame: center(Math.round(bitmap.width * s), Math.round(bitmap.height * s)),
        type: "image",
        asset: id,
        fit: "contain",
      });
    } catch (e) {
      setError(String(e));
    }
  };

  const exportPng = () => {
    const png = studio.renderPng(1);
    const url = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "sgm-studio.png";
    a.click();
    URL.revokeObjectURL(url);
  };

  const moveBy = (delta: number) => {
    if (!layer) return;
    const i = doc.layers.findIndex((l) => l.id === layer.id) + delta;
    if (i >= 0 && i < doc.layers.length) run({ op: "move_layer", id: layer.id, index: i });
  };

  const sel = layer
    ? {
        ...layer.frame,
        x: layer.frame.x + (drag?.id === layer.id ? drag.dx : 0),
        y: layer.frame.y + (drag?.id === layer.id ? drag.dy : 0),
      }
    : null;

  return (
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
        <span className="spacer" />
        <button onClick={undo} disabled={!studio.undoLabel()} title={studio.undoLabel() ?? ""}>
          Hoàn tác
        </button>
        <button onClick={redo} disabled={!studio.redoLabel()} title={studio.redoLabel() ?? ""}>
          Làm lại
        </button>
        <button className="primary" onClick={exportPng}>
          Xuất PNG
        </button>
      </header>

      <aside className="panel left">
        <h3>Layer</h3>
        <ul className="layers">
          {[...doc.layers].reverse().map((l) => (
            <li key={l.id} className={l.id === selected ? "active" : ""} onClick={() => setSelected(l.id)}>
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
              <small>{l.type}</small>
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
        >
          <canvas ref={canvasRef} />
          {sel && (
            <div
              className="selection"
              style={{
                left: sel.x * viewScale,
                top: sel.y * viewScale,
                width: sel.w * viewScale,
                height: sel.h * viewScale,
                transform: `rotate(${layer?.rotation ?? 0}deg)`,
              }}
            />
          )}
        </div>
      </main>

      <aside className="panel right">
        {layer ? (
          <Properties
            key={layer.id + version}
            layer={layer}
            patch={patch}
            patchContent={patchContent}
            remove={() => run({ op: "remove_layer", id: layer.id }) && setSelected(null)}
            moveBy={moveBy}
          />
        ) : (
          <>
            <h3>Khung</h3>
            <p className="hint">
              {doc.width} × {doc.height} px. Bấm vào một layer trên khung để sửa.
            </p>
            <Field label="Màu nền">
              <input
                type="color"
                value={doc.background.slice(0, 7)}
                onChange={(e) => run({ op: "set_canvas", background: e.target.value.toUpperCase() })}
              />
            </Field>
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

      {error && (
        <div className="error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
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
}: {
  layer: Layer;
  patch: (p: LayerPatch) => unknown;
  patchContent: (c: Partial<TextContent> | Partial<ShapeContent>) => unknown;
  remove: () => unknown;
  moveBy: (d: number) => void;
}) {
  const [text, setText] = useState(layer.type === "text" ? layer.text : "");
  const num = (v: string, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const f = layer.frame;

  return (
    <>
      <h3>{layer.name || layer.id}</h3>
      {layer.type === "text" && (
        <>
          <Field label="Nội dung">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => text !== layer.text && patch({ text })}
            />
          </Field>
          <Field label="Cỡ chữ">
            <input
              type="number"
              defaultValue={layer.font_size}
              onBlur={(e) => patchContent({ font_size: num(e.target.value, layer.font_size) })}
            />
          </Field>
          <Field label="Màu chữ">
            <input type="color" value={layer.color.slice(0, 7)} onChange={(e) => patch({ color: e.target.value.toUpperCase() })} />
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
        </>
      )}
      {layer.type === "shape" && (
        <>
          <Field label="Màu nền">
            <input type="color" value={layer.fill.slice(0, 7)} onChange={(e) => patch({ color: e.target.value.toUpperCase() })} />
          </Field>
          {layer.shape === "rect" && (
            <Field label="Bo góc">
              <input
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
          type="number"
          defaultValue={layer.rotation ?? 0}
          onBlur={(e) => patch({ rotation: num(e.target.value, layer.rotation ?? 0) })}
        />
      </Field>
      <Field label={`Độ mờ ${Math.round((layer.opacity ?? 1) * 100)}%`}>
        <input
          type="range"
          min={0}
          max={100}
          defaultValue={Math.round((layer.opacity ?? 1) * 100)}
          onPointerUp={(e) => patch({ opacity: Number((e.target as HTMLInputElement).value) / 100 })}
          onKeyUp={(e) => patch({ opacity: Number((e.target as HTMLInputElement).value) / 100 })}
        />
      </Field>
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
