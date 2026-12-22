// Speech to text for automatic subtitles, on the user's own computer. Runs in a worker so the
// editor stays responsive. The model (OpenAI Whisper, MIT licence, converted to ONNX) downloads
// from Hugging Face the first time and is then kept in the browser's cache; the sound itself
// never leaves the computer.
import { env, pipeline } from "@huggingface/transformers";

// The ONNX runtime files ship with the app instead of coming from a CDN.
env.allowLocalModels = false;
env.backends.onnx.wasm!.wasmPaths = {
  mjs: new URL("../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs", import.meta.url).href,
  wasm: new URL("../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm", import.meta.url).href,
};

export type AsrRequest = { audio: Float32Array; model: string };
export type AsrMessage =
  | { type: "download"; progress: number; loaded: number; total: number }
  | { type: "listening"; device: string }
  | { type: "done"; chunks: { timestamp: [number, number | null]; text: string }[] }
  | { type: "error"; message: string };

type Recognizer = (
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;

let recognizer: Recognizer | null = null;
let loaded = "";
let device = "wasm";

const post = (m: AsrMessage) => (self as unknown as Worker).postMessage(m);

async function load(model: string) {
  if (recognizer && loaded === model) return recognizer;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  device = gpu && (await gpu.requestAdapter().catch(() => null)) ? "webgpu" : "wasm";
  const make = pipeline as unknown as (task: string, model: string, opts: Record<string, unknown>) => Promise<Recognizer>;
  recognizer = await make("automatic-speech-recognition", model, {
    device,
    // On the graphics card the encoder keeps half precision; on the processor everything is 8-bit.
    dtype: device === "webgpu" ? { encoder_model: "fp16", decoder_model_merged: "q4" } : "q8",
    progress_callback: (p: { status: string; progress?: number; loaded?: number; total?: number }) => {
      if (p.status === "progress_total") {
        post({ type: "download", progress: p.progress ?? 0, loaded: p.loaded ?? 0, total: p.total ?? 0 });
      }
    },
  });
  loaded = model;
  return recognizer;
}

self.onmessage = async (e: MessageEvent<AsrRequest>) => {
  try {
    const asr = await load(e.data.model);
    post({ type: "listening", device });
    const out = await asr(e.data.audio, {
      language: "vietnamese",
      task: "transcribe",
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    post({ type: "done", chunks: out.chunks ?? [{ timestamp: [0, null], text: out.text }] });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
