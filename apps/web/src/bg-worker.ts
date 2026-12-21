// Runs background removal off the main thread so the editor stays responsive.
// The AI module and the model are fetched only when this worker first runs.
import init, { BackgroundRemover } from "./wasm-ai/sgm_ai_wasm.js";

type Request = { id: number; modelUrl: string; width: number; height: number; rgba: Uint8Array };

let remover: Promise<BackgroundRemover> | null = null;

function load(modelUrl: string): Promise<BackgroundRemover> {
  remover ??= (async () => {
    await init();
    const res = await fetch(modelUrl);
    if (!res.ok) throw new Error(`Không tải được model tách nền (${res.status})`);
    return new BackgroundRemover(new Uint8Array(await res.arrayBuffer()));
  })();
  remover.catch(() => (remover = null));
  return remover;
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, modelUrl, width, height, rgba } = e.data;
  try {
    const r = await load(modelUrl);
    const out = r.remove(width, height, rgba);
    (self as unknown as Worker).postMessage({ id, rgba: out }, [out.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
