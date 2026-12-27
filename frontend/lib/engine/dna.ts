/**
 * A song's sonic fingerprint: one CLAP audio embedding per layer (laion/clap-htsat-unfused, Apache 2.0).
 * Judging layers apart is the point: two songs can share a drum sound and nothing else, and the match says so.
 */
import { RealFFT } from "./fft.ts";
import { STEMS, type Model, type Stem } from "./types.ts";

export const DNA_SIZE = 512;
const SECONDS = 10, RATE = 48000, FFT = 1024, HOP = 480, FRAMES = 1001, MELS = 64;
export type Dna = Record<Stem, Float32Array | null>;

const UP = 160, DOWN = 147, REACH = 16;
let taps: Float32Array | null = null;
/** 44.1 to 48 kHz with a windowed-sinc filter, 160 phases of 32 taps. */
export function to48k(x: Float32Array): Float32Array {
  if (!taps) {
    taps = new Float32Array(UP * 2 * REACH);
    for (let p = 0; p < UP; p++) {
      let sum = 0;
      for (let k = 0; k < 2 * REACH; k++) {
        const d = k - REACH + 1 - p / UP, a = Math.PI * d * 0.97;
        const v = (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (REACH + 1)));
        taps[p * 2 * REACH + k] = v;
        sum += v;
      }
      for (let k = 0; k < 2 * REACH; k++) taps[p * 2 * REACH + k] /= sum;
    }
  }
  const out = new Float32Array(Math.floor((x.length * UP) / DOWN));
  for (let i = 0; i < out.length; i++) {
    const at = i * DOWN, base = Math.floor(at / UP) - REACH + 1, t = (at % UP) * 2 * REACH;
    let s = 0;
    for (let k = 0; k < 2 * REACH; k++) s += (x[base + k] ?? 0) * taps[t + k];
    out[i] = s;
  }
  return out;
}

const mel = (f: number) => (f < 1000 ? (3 * f) / 200 : 15 + (Math.log(f / 1000) * 27) / Math.log(6.4));
const hz = (m: number) => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp((Math.log(6.4) * (m - 15)) / 27));
let bank: { from: number; w: Float32Array }[] | null = null;
/** Slaney mel filters, 50 Hz to 14 kHz, each with unit area. */
function filters() {
  if (bank) return bank;
  const lo = mel(50), hi = mel(14000), edge = Array.from({ length: MELS + 2 }, (_, i) => hz(lo + ((hi - lo) * i) / (MELS + 1)));
  return (bank = Array.from({ length: MELS }, (_, m) => {
    const [a, b, c] = edge.slice(m, m + 3), from = Math.ceil((a * FFT) / RATE), to = Math.floor((c * FFT) / RATE);
    return { from, w: Float32Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => {
      const f = ((from + i) * RATE) / FFT;
      return (Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * 2) / (c - a);
    }) };
  }));
}

/** Log-mel picture of up to ten seconds at 48 kHz; shorter sounds repeat to fill the window, as the model was trained. */
export function clapInput(x: Float32Array): Float32Array {
  const n = SECONDS * RATE, y = new Float32Array(n), times = Math.max(1, Math.floor(n / Math.max(1, x.length)));
  for (let k = 0; k < times; k++) y.set(x.subarray(0, Math.min(x.length, n - k * x.length)), k * x.length);
  const fft = new RealFFT(FFT), win = Float32Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));
  const frame = new Float32Array(FFT), re = new Float32Array(FFT / 2 + 1), im = new Float32Array(FFT / 2 + 1), out = new Float32Array(FRAMES * MELS);
  const bank = filters(), at = (i: number) => y[i < 0 ? -i : i >= n ? 2 * n - 2 - i : i];
  for (let t = 0; t < FRAMES; t++) {
    const start = t * HOP - FFT / 2;
    for (let i = 0; i < FFT; i++) frame[i] = at(start + i) * win[i];
    fft.forward(frame, re, im);
    for (let m = 0; m < MELS; m++) {
      const { from, w } = bank[m];
      let e = 0;
      for (let i = 0; i < w.length; i++) e += w[i] * (re[from + i] ** 2 + im[from + i] ** 2);
      out[t * MELS + m] = 10 * Math.log10(Math.max(1e-10, e));
    }
  }
  return out;
}

/** Starts of the loudest ten-second stretches of a layer, apart from each other, in samples at 44.1 kHz. */
export function loudest(x: Float32Array, count: number, rate = 44100): { starts: number[]; rms: number } {
  const step = rate, len = SECONDS, secs = Math.max(1, Math.floor(x.length / step));
  const e = new Float64Array(secs + 1);
  for (let s = 0; s < secs; s++) {
    let v = 0;
    for (let i = s * step; i < (s + 1) * step; i += 4) v += x[i] ** 2;
    e[s + 1] = e[s] + (v * 4) / step;
  }
  const free = new Set(Array.from({ length: Math.max(1, secs - len + 1) }, (_, i) => i)), starts: number[] = [];
  let best = 0;
  while (starts.length < count && free.size) {
    const s = [...free].reduce((a, b) => (e[Math.min(secs, b + len)] - e[b] > e[Math.min(secs, a + len)] - e[a] ? b : a));
    if (!starts.length) best = (e[Math.min(secs, s + len)] - e[s]) / Math.min(secs, len);
    starts.push(s * step);
    for (const f of free) if (Math.abs(f - s) < len) free.delete(f);
  }
  return { starts, rms: Math.sqrt(best) };
}

/** Embed every layer from its loudest moments. A layer 34 dB below the loudest one is not really there: null. */
export async function fingerprint(stems: Record<Stem, Float32Array>, clap: Model, windows = 3, onStep: (done: number, of: number) => void = () => {}): Promise<Dna> {
  const picks = Object.fromEntries(STEMS.map((s) => [s, loudest(stems[s], windows)])) as Record<Stem, ReturnType<typeof loudest>>;
  const top = Math.max(...STEMS.map((s) => picks[s].rms), 1e-6), total = STEMS.reduce((n, s) => n + (picks[s].rms > top * 0.02 ? picks[s].starts.length : 0), 0);
  const out = {} as Dna;
  let done = 0;
  for (const s of STEMS) {
    out[s] = null;
    if (picks[s].rms <= top * 0.02) continue;
    const sum = new Float32Array(DNA_SIZE);
    for (const at of picks[s].starts) {
      const { audio_embeds: v } = await clap.run({ input_features: { data: clapInput(to48k(stems[s].subarray(at, at + SECONDS * 44100))), dims: [1, 1, FRAMES, MELS] } });
      const n = Math.hypot(...v);
      for (let i = 0; i < DNA_SIZE; i++) sum[i] += v[i] / n;
      onStep(++done, total);
    }
    const n = Math.hypot(...sum);
    out[s] = sum.map((v) => v / n);
  }
  return out;
}
