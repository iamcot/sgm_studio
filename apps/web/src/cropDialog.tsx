// Cropping a product photo before it goes to Claude and Gemini: drag a box over the part to keep
// (the product), and only that part is sent. Phone shots often catch a hand, a cable or the room
// around the product; cutting them off here is safer than asking Gemini to paint them out.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Crop, X } from "lucide-react";

type Box = { x: number; y: number; w: number; h: number };

/** Cuts `box` (0 to 1 of the picture) out of `file` at full size, as a new file. */
export async function cropFile(file: File, box: Box): Promise<File> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const sx = Math.round(box.x * bmp.width);
  const sy = Math.round(box.y * bmp.height);
  const sw = Math.max(1, Math.round(box.w * bmp.width));
  const sh = Math.max(1, Math.round(box.h * bmp.height));
  const c = document.createElement("canvas");
  c.width = sw;
  c.height = sh;
  c.getContext("2d")!.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  const png = file.type === "image/png" || file.type === "image/webp";
  const type = png ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Không cắt được ảnh"))), type, 0.92));
  const base = file.name.replace(/\.[^.]+$/, "").replace(/-cat$/, "");
  return new File([blob], `${base}-cat.${png ? "png" : "jpg"}`, { type });
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** A full-screen dialog to crop one photo. Gives back the cropped file, or null when cancelled. */
export function CropDialog(props: { file: File; onDone: (f: File | null) => void }) {
  const [url] = useState(() => URL.createObjectURL(props.file));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; move?: Box } | null>(null);

  const at = (e: React.PointerEvent) => {
    const r = imgRef.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const inside = (p: { x: number; y: number }) => box && p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = at(e);
    // Inside the box moves it; anywhere else starts a new one.
    drag.current = inside(p) ? { ...p, move: box! } : p;
    if (!drag.current.move) setBox({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    if (d.move) {
      const m = d.move;
      setBox({ ...m, x: clamp(Math.min(1 - m.w, m.x + p.x - d.x)), y: clamp(Math.min(1 - m.h, m.y + p.y - d.y)) });
    } else {
      setBox({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) });
    }
  };
  const up = () => {
    drag.current = null;
    setBox((b) => (b && (b.w < 0.03 || b.h < 0.03) ? null : b));
  };

  const done = async () => {
    if (!box) return props.onDone(null);
    setBusy(true);
    try {
      props.onDone(await cropFile(props.file, box));
    } finally {
      setBusy(false);
    }
  };

  // On top of everything, whatever panel or dialog opened it.
  return createPortal(
    <div className="crop-back" onClick={() => props.onDone(null)}>
      <div className="crop-dialog" onClick={(e) => e.stopPropagation()}>
        <header>
          <b>
            <Crop size={14} /> Cắt ảnh gốc
          </b>
          <button className="icon" title="Đóng" onClick={() => props.onDone(null)}>
            <X size={14} />
          </button>
        </header>
        <p className="hint">Kéo khung quanh sản phẩm để bỏ tay, dây, hộp hay đồ xung quanh. Kéo trong khung để dời khung. Chỉ phần trong khung được gửi đi, ảnh gốc vẫn giữ.</p>
        <div className="crop-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <img ref={imgRef} src={url} alt="" draggable={false} />
          {box && (
            <div
              className="crop-box"
              style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
            />
          )}
        </div>
        <footer>
          <button onClick={() => setBox(null)} disabled={!box}>
            Bỏ khung
          </button>
          <button className="primary" disabled={!box || busy} onClick={() => void done()}>
            <Crop size={13} /> {busy ? "Đang cắt…" : "Cắt"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
