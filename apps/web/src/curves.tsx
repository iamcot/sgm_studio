// Tone curve editor. The renderer draws the real result; this only edits the points and
// shows the curve, worked out the same way as `curve_lut` in sgm-core (monotone cubic).
import { useRef, useState } from "react";
import type { Curves } from "./types";
import { CHANNELS, LINE, cleanCurves, curveAt, type Channel, type Point } from "./toneCurves.ts";

export { CURVE_PRESETS, cleanCurves, sameCurves } from "./toneCurves.ts";

const SIZE = 236;
const PAD = 8;

/**
 * Drag a point to bend the curve, click the line to add a point, double-click a point to
 * take it out. The two end points move up and down only.
 */
export function CurvesEditor({
  curves,
  onChange,
  onEnd,
}: {
  curves: Curves | undefined;
  /** `key` stays the same for one drag, so the whole drag is one undo step. */
  onChange: (c: Curves | undefined, key: string) => void;
  onEnd: () => void;
}) {
  const [channel, setChannel] = useState<Channel>("rgb");
  const [drag, setDrag] = useState<{ index: number; key: string } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const points: Point[] = curves?.[channel]?.length ? (curves[channel] as Point[]) : LINE;
  const color = CHANNELS.find((c) => c.id === channel)!.color;
  const toPx = ([x, y]: Point) => [PAD + x * SIZE, PAD + (1 - y) * SIZE];
  const fromEvent = (e: React.PointerEvent): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    const k = (SIZE + 2 * PAD) / r.width;
    const x = ((e.clientX - r.left) * k - PAD) / SIZE;
    const y = 1 - ((e.clientY - r.top) * k - PAD) / SIZE;
    return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
  };
  const set = (pts: Point[], key: string) => onChange(cleanCurves({ ...curves, [channel]: pts }), key);

  const path = Array.from({ length: 65 }, (_, i) => {
    const x = i / 64;
    const [px, py] = toPx([x, curveAt(points, x)]);
    return `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`;
  }).join("");

  const onDown = (e: React.PointerEvent) => {
    const p = fromEvent(e);
    // Grab the nearest point if the press is close to it, else add a point on the curve here.
    const near = points.findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 0.05);
    let index = near;
    let pts = points;
    if (near < 0) {
      if (points.length >= 16) return;
      index = points.findIndex(([x]) => x > p[0]);
      if (index <= 0) return;
      pts = [...points.slice(0, index), [p[0], p[1]], ...points.slice(index)];
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    const key = `curves:${channel}:${Date.now()}`;
    setDrag({ index, key });
    if (pts !== points) set(pts, key);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = fromEvent(e);
    const pts = points.map((q) => [...q] as Point);
    const i = drag.index;
    const last = pts.length - 1;
    // End points keep their place on the left and right edges; others stay between neighbours.
    const x = i === 0 ? pts[0][0] : i === last ? pts[last][0] : Math.min(pts[i + 1][0] - 0.01, Math.max(pts[i - 1][0] + 0.01, p[0]));
    pts[i] = [x, p[1]];
    set(pts, drag.key);
  };
  const onUp = () => {
    if (!drag) return;
    setDrag(null);
    onEnd();
  };
  const onDouble = (e: React.MouseEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const k = (SIZE + 2 * PAD) / r.width;
    const x = ((e.clientX - r.left) * k - PAD) / SIZE;
    const i = points.findIndex(([px]) => Math.abs(px - x) < 0.04);
    if (i > 0 && i < points.length - 1) set(points.filter((_, j) => j !== i), `curves:${channel}:del:${Date.now()}`);
  };

  return (
    <div className="curves">
      <div className="curve-tabs">
        {CHANNELS.map((c) => (
          <button key={c.id} className={channel === c.id ? "active" : ""} onClick={() => setChannel(c.id)}>
            <span className="dot" style={{ background: c.color }} />
            {c.label}
          </button>
        ))}
      </div>
      <svg
        ref={svgRef}
        className="curve-box"
        viewBox={`0 0 ${SIZE + 2 * PAD} ${SIZE + 2 * PAD}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDouble}
      >
        <defs>
          <linearGradient id="curve-x" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
        </defs>
        <rect x={PAD} y={PAD} width={SIZE} height={SIZE} className="curve-bg" />
        {[0.25, 0.5, 0.75].map((g) => (
          <g key={g} className="curve-grid">
            <line x1={PAD + g * SIZE} y1={PAD} x2={PAD + g * SIZE} y2={PAD + SIZE} />
            <line x1={PAD} y1={PAD + g * SIZE} x2={PAD + SIZE} y2={PAD + g * SIZE} />
          </g>
        ))}
        <line x1={PAD} y1={PAD + SIZE} x2={PAD + SIZE} y2={PAD} className="curve-diagonal" />
        <rect x={PAD} y={PAD + SIZE + 2} width={SIZE} height={5} rx={2} fill="url(#curve-x)" />
        <path d={path} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
        {points.map((p, i) => {
          const [px, py] = toPx(p);
          return <circle key={i} cx={px} cy={py} r={drag?.index === i ? 7 : 5.5} className="curve-point" stroke={color} />;
        })}
      </svg>
      <p className="hint">Kéo điểm để uốn đường cong. Bấm lên đường để thêm điểm, nhấp đúp vào điểm để bỏ.</p>
    </div>
  );
}
