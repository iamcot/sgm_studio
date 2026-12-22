// Read-aloud voices for sales videos. Free voices that run on the device don't allow selling
// with them, so the voice comes from a service the user has an account with: ElevenLabs
// (first choice), FPT.AI or Google Cloud. The user pastes their own key; it stays on this
// computer (localStorage) and goes only to that service. In the desktop app ElevenLabs can also
// go through the user's own Claude Code, with ElevenLabs connected there: no key at all.
import { isDesktop } from "./files";

export type VoiceService = "none" | "elevenlabs" | "fpt" | "google";

export type VoiceSettings = {
  service: VoiceService;
  elKey: string;
  /** A voice id from the user's ElevenLabs account. */
  elVoice: string;
  elVoiceName: string;
  elModel: string;
  /** "claude": through the user's Claude Code and its ElevenLabs connection (desktop only). */
  elVia: "key" | "claude";
  /** 0.7 to 1.2. */
  elSpeed: number;
  fptKey: string;
  fptVoice: string;
  /** -3 (slow) to 3 (fast). */
  fptSpeed: number;
  googleKey: string;
  googleVoice: string;
  /** 0.75 to 1.5. */
  googleRate: number;
};

/** ElevenLabs models that speak Vietnamese. */
export const EL_MODELS: { id: string; name: string }[] = [
  { id: "eleven_v4", name: "Eleven v4 (hay nhất)" },
  { id: "eleven_v3", name: "Eleven v3" },
  { id: "eleven_flash_v2_5", name: "Flash v2.5 (nhanh, rẻ)" },
];

export const FPT_VOICES: { id: string; name: string }[] = [
  { id: "linhsan", name: "Linh San (nữ, miền Nam)" },
  { id: "lannhi", name: "Lan Nhi (nữ, miền Nam)" },
  { id: "banmai", name: "Ban Mai (nữ, miền Bắc)" },
  { id: "thuminh", name: "Thu Minh (nữ, miền Bắc)" },
  { id: "leminh", name: "Lê Minh (nam, miền Bắc)" },
  { id: "myan", name: "Mỹ An (nữ, miền Trung)" },
  { id: "giahuy", name: "Gia Huy (nam, miền Trung)" },
];

/** A few of Google's Chirp 3 HD voices; they all speak Vietnamese. */
export const GOOGLE_VOICES: { id: string; name: string }[] = [
  { id: "vi-VN-Chirp3-HD-Aoede", name: "Aoede (nữ)" },
  { id: "vi-VN-Chirp3-HD-Kore", name: "Kore (nữ)" },
  { id: "vi-VN-Chirp3-HD-Leda", name: "Leda (nữ)" },
  { id: "vi-VN-Chirp3-HD-Zephyr", name: "Zephyr (nữ)" },
  { id: "vi-VN-Chirp3-HD-Puck", name: "Puck (nam)" },
  { id: "vi-VN-Chirp3-HD-Charon", name: "Charon (nam)" },
  { id: "vi-VN-Chirp3-HD-Fenrir", name: "Fenrir (nam)" },
  { id: "vi-VN-Chirp3-HD-Orus", name: "Orus (nam)" },
];

const KEY = "sgm-voice";

export const DEFAULT_VOICE: VoiceSettings = {
  service: "none",
  elKey: "",
  elVoice: "",
  elVoiceName: "",
  elModel: "eleven_v4",
  elVia: "claude",
  elSpeed: 1,
  fptKey: "",
  fptVoice: "linhsan",
  fptSpeed: 0,
  googleKey: "",
  googleVoice: "vi-VN-Chirp3-HD-Aoede",
  googleRate: 1,
};

export function loadVoiceSettings(): VoiceSettings {
  try {
    return { ...DEFAULT_VOICE, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULT_VOICE };
  }
}

export function saveVoiceSettings(s: VoiceSettings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

/** Whether a voice can be made with these settings. */
export const voiceReady = (s: VoiceSettings) =>
  (s.service === "elevenlabs" && (viaClaude(s) || s.elKey.trim().length > 0) && s.elVoice.length > 0) ||
  (s.service === "fpt" && s.fptKey.trim().length > 0) || (s.service === "google" && s.googleKey.trim().length > 0);

/** Whether ElevenLabs goes through Claude Code (only the desktop app can run it). */
export const viaClaude = (s: VoiceSettings) => s.service === "elevenlabs" && s.elVia === "claude" && isDesktop();

/**
 * Reads several lines aloud with ElevenLabs through Claude Code, in one run: Claude makes each
 * line with the ElevenLabs tools and the desktop app downloads the sounds.
 */
export async function speakViaClaude(lines: string[], s: VoiceSettings): Promise<Blob[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  const b64 = await invoke<string[]>("eleven_claude_speak", { lines: lines.map((l) => l.trim()), voiceId: s.elVoice, modelId: s.elModel });
  return b64.map((x) => {
    const bin = atob(x);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: "audio/mpeg" });
  });
}

/** The Vietnamese voices of the user's ElevenLabs account, asked through Claude Code. */
export async function elevenVoicesViaClaude(): Promise<{ id: string; name: string; note: string }[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  const answer = await invoke<string>("eleven_claude_voices");
  const a = answer.indexOf("[");
  const b = answer.lastIndexOf("]");
  if (a < 0 || b <= a) throw new Error("Claude Code không trả về danh sách giọng");
  const list = JSON.parse(answer.slice(a, b + 1)) as { id?: unknown; name?: unknown; note?: unknown }[];
  return list
    .filter((v) => typeof v.id === "string" && /^[A-Za-z0-9_-]+$/.test(v.id))
    .map((v) => ({ id: String(v.id), name: String(v.name ?? v.id), note: String(v.note ?? "") }));
}

/** Hosts a voice request may go to. The desktop app refuses any other. */
export const VOICE_HOSTS = ["api.elevenlabs.io", "api.fpt.ai", "texttospeech.googleapis.com"];

type Reply = { status: number; body: Uint8Array<ArrayBuffer> };

/**
 * One HTTP request. The desktop app sends it from Rust, because a webview may not call these
 * services directly (CORS); a browser uses fetch.
 */
export type HttpRequest = { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: string };
export type HttpSender = (r: HttpRequest) => Promise<Reply>;

const browserSend: HttpSender = async (r) => {
  let res: Response;
  try {
    res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body });
  } catch {
    throw new Error("Trình duyệt chặn gọi dịch vụ giọng đọc. Thử bằng app SGM Studio trên máy (Windows, macOS).");
  }
  return { status: res.status, body: new Uint8Array(await res.arrayBuffer()) };
};

const desktopSend: HttpSender = async (r) => {
  const { invoke } = await import("@tauri-apps/api/core");
  // The reply's first 2 bytes are the status code, the rest is the body.
  const out = new Uint8Array(await invoke<ArrayBuffer>("voice_request", r));
  return { status: (out[0] << 8) | out[1], body: out.slice(2) };
};

export const defaultSender = (): HttpSender => (isDesktop() ? desktopSend : browserSend);

const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** A short reason from a service's error reply, for the user. */
function why(service: string, r: Reply): string {
  let detail = text(r.body).slice(0, 200);
  try {
    const j = JSON.parse(text(r.body));
    const d = j?.detail;
    detail = j?.error?.message ?? (typeof d === "string" ? d : d?.message ?? (Array.isArray(d) ? d.map((x: { msg?: string }) => x.msg).join("; ") : undefined)) ?? j?.message ?? detail;
  } catch {
    /* not JSON */
  }
  if (r.status === 401 || r.status === 403) return `${service} không nhận khóa API (${r.status}). Kiểm tra lại khóa trong Cài đặt giọng đọc. ${detail}`;
  if (r.status === 429) return `${service} báo đã dùng hết lượt cho lúc này (429). Đợi một chút rồi thử lại. ${detail}`;
  return `${service} trả lỗi ${r.status}: ${detail}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Speaks one line; returns the sound file (mp3). */
export async function speak(line: string, s: VoiceSettings, send: HttpSender = defaultSender()): Promise<Blob> {
  const t = line.trim();
  if (!t) throw new Error("Câu đọc đang trống");
  if (viaClaude(s)) return (await speakViaClaude([t], s))[0];
  if (s.service === "elevenlabs") {
    const r = await send({
      url: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(s.elVoice)}?output_format=mp3_44100_128`,
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": s.elKey.trim() },
      body: JSON.stringify({
        text: t,
        model_id: s.elModel,
        language_code: "vi",
        voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: s.elSpeed },
      }),
    });
    if (r.status !== 200) throw new Error(why("ElevenLabs", r));
    return new Blob([r.body], { type: "audio/mpeg" });
  }
  if (s.service === "google") {
    const r = await send({
      url: "https://texttospeech.googleapis.com/v1/text:synthesize",
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": s.googleKey.trim() },
      body: JSON.stringify({
        input: { text: t },
        voice: { languageCode: "vi-VN", name: s.googleVoice },
        audioConfig: { audioEncoding: "MP3", speakingRate: s.googleRate },
      }),
    });
    if (r.status !== 200) throw new Error(why("Google", r));
    const b64 = JSON.parse(text(r.body)).audioContent as string;
    if (!b64) throw new Error("Google không trả về tiếng");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: "audio/mpeg" });
  }
  if (s.service === "fpt") {
    // FPT needs at least 3 characters.
    const body = t.length < 3 ? `${t}…` : t;
    const r = await send({
      url: "https://api.fpt.ai/hmi/tts/v5",
      method: "POST",
      headers: { api_key: s.fptKey.trim(), voice: s.fptVoice, speed: String(s.fptSpeed), format: "mp3", "content-type": "text/plain; charset=utf-8" },
      body,
    });
    if (r.status !== 200) throw new Error(why("FPT.AI", r));
    const j = JSON.parse(text(r.body));
    if (j.error !== 0 || typeof j.async !== "string") throw new Error(`FPT.AI: ${j.message ?? "không tạo được tiếng"}`);
    // The sound shows up at the link a few seconds later.
    const deadline = Date.now() + 120_000;
    let wait = 1500;
    while (Date.now() < deadline) {
      await sleep(wait);
      const got = await send({ url: j.async, method: "GET", headers: {} });
      if (got.status === 200 && got.body.length > 1000) return new Blob([got.body], { type: "audio/mpeg" });
      if (got.status !== 403 && got.status !== 404 && got.status !== 200) throw new Error(why("FPT.AI", got));
      wait = Math.min(4000, wait + 500);
    }
    throw new Error("FPT.AI chưa trả tiếng sau 2 phút. Thử lại sau nhé.");
  }
  throw new Error("Chưa chọn dịch vụ giọng đọc");
}

/** The voices in the user's ElevenLabs account, their own and the ready-made ones. */
export async function elevenVoices(key: string, send: HttpSender = defaultSender()): Promise<{ id: string; name: string; note: string }[]> {
  const out: { id: string; name: string; note: string }[] = [];
  let token = "";
  for (let page = 0; page < 5; page++) {
    const q = `page_size=100&include_total_count=false${token ? `&next_page_token=${encodeURIComponent(token)}` : ""}`;
    const r = await send({ url: `https://api.elevenlabs.io/v2/voices?${q}`, method: "GET", headers: { "xi-api-key": key.trim() } });
    if (r.status !== 200) throw new Error(why("ElevenLabs", r));
    const j = JSON.parse(text(r.body));
    for (const v of j.voices ?? []) {
      const labels = Object.values(v.labels ?? {}).filter((x) => typeof x === "string").slice(0, 3).join(", ");
      out.push({ id: v.voice_id, name: v.name, note: [v.category === "premade" ? "có sẵn" : "của anh", labels].filter(Boolean).join(" · ") });
    }
    if (!j.has_more || !j.next_page_token) break;
    token = j.next_page_token;
  }
  return out;
}
