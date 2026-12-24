// The owner checks what Claude thinks is not the product before Gemini paints it out: a real
// accessory taken for clutter would make a wrong product, which is the one thing a sales picture
// must never show.
import { useState } from "react";
import { Plus, Sparkles, X } from "lucide-react";

/** Things Gemini will remove from the photos, editable: X keeps an item, the box adds one. */
export function LeaveOutCheck(props: {
  items: string[];
  onChange: (items: string[]) => void;
  /** Shown on the go-ahead button, as in "Vẽ" or "Làm cảnh động". */
  go?: string;
  onGo?: () => void;
  onCancel?: () => void;
  busy?: boolean;
}) {
  const [add, setAdd] = useState("");
  const push = () => {
    const t = add.trim();
    if (t && !props.items.includes(t)) props.onChange([...props.items, t]);
    setAdd("");
  };
  return (
    <div className="gem-check">
      <b>Gemini sẽ bỏ khỏi ảnh (không phải sản phẩm)</b>
      <div className="gem-chips">
        {props.items.map((x) => (
          <span key={x} className="gem-chip">
            {x}
            <button className="icon" title="Đây là một phần sản phẩm, giữ lại" onClick={() => props.onChange(props.items.filter((y) => y !== x))}>
              <X size={10} />
            </button>
          </span>
        ))}
        {!props.items.length && <small>Không bỏ gì.</small>}
      </div>
      <div className="row">
        <input value={add} placeholder="Thêm món cần bỏ, ví dụ: cable" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && push()} />
        <button className="icon" title="Thêm" onClick={push} disabled={!add.trim()}>
          <Plus size={12} />
        </button>
      </div>
      <small>Món nào là phụ kiện thật đi kèm sản phẩm thì bấm X để giữ lại. Bỏ nhầm phụ kiện cũng là sai sản phẩm.</small>
      {props.onGo && (
        <div className="row">
          <button className="primary" disabled={props.busy} onClick={props.onGo}>
            <Sparkles size={13} /> {props.go ?? "Vẽ"}
          </button>
          {props.onCancel && <button onClick={props.onCancel}>Huỷ</button>}
        </div>
      )}
    </div>
  );
}
