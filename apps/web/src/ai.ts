import modelUrl from "../../../assets/models/u2netp.onnx?url";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { ok: (v: Uint8Array) => void; fail: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./bg-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; rgba?: Uint8Array; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.rgba) p.ok(e.data.rgba);
      else p.fail(new Error(e.data.error ?? "Tách nền thất bại"));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.fail(new Error(e.message || "Tách nền thất bại"));
      pending.clear();
      worker = null;
    };
  }
  return worker;
}

/** Straight RGBA in, same pixels with a transparent background out. Runs on the device. */
export function removeBackground(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
  const id = nextId++;
  const absolute = new URL(modelUrl, location.href).href;
  return new Promise((ok, fail) => {
    pending.set(id, { ok, fail });
    getWorker().postMessage({ id, modelUrl: absolute, width, height, rgba }, [rgba.buffer]);
  });
}
