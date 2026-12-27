/**
 * HTDemucs separation around the ONNX core exported by engine/export/htdemucs.py.
 *
 * The network runs on fixed 7.8 s windows. Windows overlap and are blended with triangular
 * weights, as in the original demucs `apply_model`. Finished audio is yielded block by block, so
 * the caller can play the start of a song while the rest is still being split and never has to
 * hold the whole result as float.
 */
import { RealFFT, hann } from "./fft.ts";
import { STEMS, type Model, type Stem, type Stereo } from "./types.ts";

export const SEGMENT = 343980; // 7.8 s, fixed by training
const NFFT = 4096;
const HOP = 1024;
const FRAMES = Math.ceil(SEGMENT / HOP); // 336
const BINS = NFFT / 2; // Nyquist is dropped, as in training
const PAD = (HOP / 2) * 3;

const fft = new RealFFT(NFFT);
const win = hann(NFFT);

export interface SeparatedBlock {
  start: number;
  length: number;
  stems: Record<Stem, Stereo>;
  /** windows finished so far and in total */
  done: number;
  total: number;
}

function stats(a: Float32Array, n = a.length) {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += a[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (a[i] - mean) ** 2;
  return { mean, std: Math.sqrt(sq / (n - 1)) };
}

/** Packed STFT [4, 2048, 336] = (L re, L im, R re, R im), scaled like torch `normalized=True`. */
export function packedSpectrogram(wave: Float32Array): Float32Array {
  const out = new Float32Array(4 * BINS * FRAMES);
  const len = (FRAMES - 1) * HOP + NFFT;
  const padded = new Float32Array(len);
  const frame = new Float64Array(NFFT), re = new Float64Array(BINS + 1), im = new Float64Array(BINS + 1);
  const scale = 1 / Math.sqrt(NFFT);
  for (let c = 0; c < 2; c++) {
    const x = wave.subarray(c * SEGMENT, (c + 1) * SEGMENT);
    padded.set(x, PAD);
    for (let i = 0; i < PAD; i++) padded[i] = x[PAD - i];
    for (let i = PAD + SEGMENT, j = SEGMENT - 2; i < len; i++, j--) padded[i] = x[j];
    const reBase = 2 * c * BINS * FRAMES, imBase = reBase + BINS * FRAMES;
    for (let t = 0; t < FRAMES; t++) {
      const at = t * HOP;
      for (let i = 0; i < NFFT; i++) frame[i] = padded[at + i] * win[i];
      fft.forward(frame, re, im);
      for (let f = 0; f < BINS; f++) {
        out[reBase + f * FRAMES + t] = re[f] * scale;
        out[imBase + f * FRAMES + t] = im[f] * scale;
      }
    }
  }
  return out;
}

/** Inverse of the above for one channel of one stem, added into `out`. */
function addInverse(freq: Float32Array, base: number, std: number, mean: number, out: Float32Array, scratch: Float64Array) {
  const re = new Float64Array(BINS + 1), im = new Float64Array(BINS + 1), frame = new Float64Array(NFFT);
  scratch.fill(0);
  const imBase = base + BINS * FRAMES;
  // four Hann^2 windows at 75% overlap always sum to 1.5
  const scale = Math.sqrt(NFFT) / 1.5;
  for (let t = 0; t < FRAMES; t++) {
    for (let f = 0; f < BINS; f++) {
      re[f] = freq[base + f * FRAMES + t] * std + mean;
      im[f] = freq[imBase + f * FRAMES + t] * std + mean;
    }
    im[0] = 0;
    fft.inverse(re, im, frame);
    const at = t * HOP;
    for (let i = 0; i < NFFT; i++) scratch[at + i] += frame[i] * win[i];
  }
  for (let i = 0; i < SEGMENT; i++) out[i] += scratch[PAD + i] * scale;
}

/** One window through the network. `mix` is [L..., R...], length 2 * SEGMENT. Returns [stem][channel]. */
export async function separateWindow(mix: Float32Array, model: Model): Promise<Float32Array[][]> {
  const spec = packedSpectrogram(mix);
  const w = stats(mix), s = stats(spec);
  const wave = new Float32Array(mix.length);
  for (let i = 0; i < mix.length; i++) wave[i] = (mix[i] - w.mean) / (1e-5 + w.std);
  for (let i = 0; i < spec.length; i++) spec[i] = (spec[i] - s.mean) / (1e-5 + s.std);
  const { freq, time } = await model.run({
    mix: { data: wave, dims: [1, 2, SEGMENT] },
    spec: { data: spec, dims: [1, 4, BINS, FRAMES] },
  });
  const scratch = new Float64Array((FRAMES - 1) * HOP + NFFT);
  return STEMS.map((_, k) =>
    [0, 1].map((c) => {
      const at = (k * 2 + c) * SEGMENT;
      const out = new Float32Array(SEGMENT);
      for (let i = 0; i < SEGMENT; i++) out[i] = time[at + i] * w.std + w.mean;
      addInverse(freq, (k * 4 + c * 2) * BINS * FRAMES, s.std, s.mean, out, scratch);
      return out;
    }),
  );
}

export function windowStarts(samples: number, overlap: number): number[] {
  const step = Math.floor(SEGMENT * (1 - overlap));
  const starts: number[] = [];
  for (let at = 0; ; at += step) {
    // the last window slides back so it sees real audio instead of padding
    if (at + SEGMENT >= samples) {
      starts.push(Math.max(0, samples - SEGMENT));
      return starts;
    }
    starts.push(at);
  }
}

export async function* separate(
  mix: Stereo,
  model: Model,
  { overlap = 0.25, signal }: { overlap?: number; signal?: AbortSignal } = {},
): AsyncGenerator<SeparatedBlock> {
  const n = mix[0].length;
  // demucs normalises the whole song by its mono statistics
  let sum = 0, sq = 0;
  for (let i = 0; i < n; i++) sum += (mix[0][i] + mix[1][i]) / 2;
  const mean = sum / n;
  for (let i = 0; i < n; i++) sq += ((mix[0][i] + mix[1][i]) / 2 - mean) ** 2;
  const std = Math.sqrt(sq / Math.max(1, n - 1)) + 1e-8;

  const starts = windowStarts(n, overlap);
  const ring = STEMS.map(() => [new Float32Array(SEGMENT), new Float32Array(SEGMENT)]);
  const weights = new Float32Array(SEGMENT);
  const buf = new Float32Array(2 * SEGMENT);
  for (let w = 0; w < starts.length; w++) {
    signal?.throwIfAborted();
    const at = starts[w], len = Math.min(SEGMENT, n - at);
    buf.fill(0);
    for (let c = 0; c < 2; c++) for (let i = 0; i < len; i++) buf[c * SEGMENT + i] = (mix[c][at + i] - mean) / std;
    const parts = await separateWindow(buf, model);
    for (let i = 0; i < SEGMENT; i++) {
      const g = Math.min(i + 1, SEGMENT - i) / (SEGMENT / 2);
      weights[i] += g;
      for (let k = 0; k < 4; k++) for (let c = 0; c < 2; c++) ring[k][c][i] += parts[k][c][i] * g;
    }
    // everything before the next window's start is final
    const ready = w + 1 < starts.length ? starts[w + 1] - at : len;
    const stems = {} as Record<Stem, Stereo>;
    STEMS.forEach((name, k) => {
      stems[name] = [0, 1].map((c) => {
        const out = new Float32Array(ready), r = ring[k][c];
        for (let i = 0; i < ready; i++) out[i] = (r[i] / weights[i]) * std + mean / 4;
        r.copyWithin(0, ready);
        r.fill(0, SEGMENT - ready);
        return out;
      }) as unknown as Stereo;
    });
    weights.copyWithin(0, ready);
    weights.fill(0, SEGMENT - ready);
    yield { start: at, length: ready, stems, done: w + 1, total: starts.length };
  }
}
