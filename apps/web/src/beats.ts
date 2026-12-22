// Finds the beats of a song, so text and cuts can land on them. Runs on the device, on the
// decoded sound: an onset curve (how suddenly the sound gets louder), the tempo that repeats
// best in it, then the beat grid lined up with the strongest onsets.

/** Onset strength every `hop` samples of a mono sound. */
function onsets(mono: Float32Array, rate: number, hop: number): Float32Array {
  const frames = Math.floor(mono.length / hop);
  const env = new Float32Array(frames);
  let prev = 0;
  // A first difference brings out drums and plucks over held notes.
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const end = (f + 1) * hop;
    for (let i = f * hop + 1; i < end; i++) {
      const d = mono[i] - mono[i - 1];
      e += d * d;
    }
    const level = Math.log1p(1000 * Math.sqrt(e / hop));
    env[f] = Math.max(0, level - prev);
    prev = level;
  }
  // Take away the slow trend so loud passages don't win just for being loud.
  const out = new Float32Array(frames);
  const w = Math.max(1, Math.round((0.5 * rate) / hop));
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += env[f];
    if (f > 2 * w) sum -= env[f - 2 * w - 1];
    const mean = sum / Math.min(f + 1, 2 * w + 1);
    out[Math.max(0, f - w)] = Math.max(0, env[Math.max(0, f - w)] - mean);
  }
  return out;
}

/**
 * Beat times in ms from the start of the sound, and the tempo in beats per minute.
 * Returns no beats for a sound without a steady pulse (speech, ambience).
 */
export function findBeats(channels: Float32Array[], rate: number): { beats: number[]; bpm: number } {
  const n = channels[0]?.length ?? 0;
  if (!n || n < rate * 2) return { beats: [], bpm: 0 };
  const mono = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) mono[i] += c[i] / channels.length;
  const hop = Math.round(rate / 100); // 10 ms
  const env = onsets(mono, rate, hop);
  const fps = rate / hop;
  // The tempo: the lag between 60 and 180 beats a minute where the curve best matches itself,
  // leaning gently towards about 120, where most songs sit.
  const minLag = Math.round((60 / 180) * fps);
  const maxLag = Math.round((60 / 60) * fps);
  let bestLag = 0;
  let bestScore = 0;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= env.length;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag];
    s /= env.length - lag;
    const bpm = (60 * fps) / lag;
    const weight = Math.exp(-0.5 * Math.log2(bpm / 120) ** 2 / 0.6 ** 2);
    const score = s * weight;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (!bestLag || bestScore < mean * mean * 1.3) return { beats: [], bpm: 0 };
  // The phase: where a grid at that tempo collects the most onset.
  let bestPhase = 0;
  let phaseScore = -1;
  for (let p = 0; p < bestLag; p++) {
    let s = 0;
    for (let i = p; i < env.length; i += bestLag) s += env[i];
    if (s > phaseScore) {
      phaseScore = s;
      bestPhase = p;
    }
  }
  // Each beat may move a little towards the onset right next to it, so slight drift is followed.
  const beats: number[] = [];
  const slack = Math.max(1, Math.round(0.04 * fps));
  let at = bestPhase;
  while (at < env.length) {
    let best = at;
    for (let i = Math.max(0, at - slack); i <= Math.min(env.length - 1, at + slack); i++) if (env[i] > env[best]) best = i;
    beats.push(Math.round((best / fps) * 1000));
    at = best + bestLag;
  }
  return { beats, bpm: Math.round((60 * fps) / bestLag) };
}

/** The beat nearest `t` that is within `within` ms, or `t` itself when none is. */
export function snapToBeat(t: number, beats: number[], within: number): number {
  let best = t;
  let d = within;
  for (const b of beats) {
    const x = Math.abs(b - t);
    if (x <= d) {
      d = x;
      best = b;
    }
  }
  return best;
}
