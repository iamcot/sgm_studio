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

/** `auto` listens first to find out which language is spoken. */
export type AsrRequest = { audio: Float32Array; model: string; language: "auto" | "vi" | "en" };
export type AsrMessage =
  | { type: "download"; progress: number; loaded: number; total: number }
  | { type: "listening"; device: string; language: string }
  | { type: "done"; chunks: { timestamp: [number, number | null]; text: string }[] }
  | { type: "error"; message: string };

type Ids = { tolist(): (number | bigint)[][] };
type Recognizer = ((
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>) & {
  processor: (audio: Float32Array) => Promise<{ input_features: unknown }>;
  model: {
    generate(opts: Record<string, unknown>): Promise<Ids>;
    generation_config: { decoder_start_token_id: number };
  };
  tokenizer: { decode(ids: number[], opts?: Record<string, unknown>): string };
};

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

/** The 30 seconds with the most sound, where speech is most likely. */
function loudestWindow(audio: Float32Array, rate = 16000, seconds = 30): Float32Array {
  const win = rate * seconds;
  if (audio.length <= win) return audio;
  const per = rate; // one value per second
  const energy: number[] = [];
  for (let i = 0; i < audio.length; i += per) {
    let e = 0;
    for (let j = i; j < Math.min(audio.length, i + per); j += 8) e += audio[j] * audio[j];
    energy.push(e);
  }
  let best = 0;
  let bestSum = -1;
  for (let s = 0; s + seconds <= energy.length; s++) {
    let sum = 0;
    for (let k = s; k < s + seconds; k++) sum += energy[k];
    if (sum > bestSum) {
      bestSum = sum;
      best = s;
    }
  }
  return audio.subarray(best * per, best * per + win);
}

/**
 * Which language is spoken. Whisper's first word after the start token is the language, so we ask
 * for just that one token. The library otherwise assumes English, and forcing the wrong language
 * makes Whisper translate instead of transcribe.
 */
async function detectLanguage(asr: Recognizer, audio: Float32Array): Promise<string | null> {
  const { input_features } = await asr.processor(loudestWindow(audio));
  const start = asr.model.generation_config.decoder_start_token_id;
  const out = await asr.model.generate({ inputs: input_features, decoder_input_ids: [[start]], max_new_tokens: 1 });
  const ids = out.tolist()[0].map(Number);
  const token = asr.tokenizer.decode([ids[ids.length - 1]], { skip_special_tokens: false });
  const m = /^<\|([a-z]{2,3}(?:-[A-Za-z]+)?)\|>$/.exec(token.trim());
  return m ? m[1] : null;
}

self.onmessage = async (e: MessageEvent<AsrRequest>) => {
  try {
    const asr = await load(e.data.model);
    let language: string = e.data.language;
    if (language === "auto") language = (await detectLanguage(asr, e.data.audio).catch(() => null)) ?? "vi";
    post({ type: "listening", device, language });
    const out = await asr(e.data.audio, {
      language,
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
