/**
 * The log-filterbank the structure model was trained on: madmom's 12-bands-per-octave triangular
 * filters over a 2048-point STFT at 100 frames per second. 81 bands from 30 Hz to 17 kHz.
 */
import { RealFFT, hann } from "./fft.ts";

export const FPS = 100;
export const BANDS = 81;
const NFFT = 2048;
const HOP = 441;
const BINS = NFFT / 2;

function filterbank(): { start: number; weights: Float32Array }[] {
  const bandsPerOctave = 12, fmin = 30, fmax = 17000, ref = 440, sr = 44100;
  const left = Math.floor(Math.log2(fmin / ref) * bandsPerOctave), right = Math.ceil(Math.log2(fmax / ref) * bandsPerOctave);
  const centres: number[] = [];
  for (let k = left; k < right; k++) {
    const f = ref * 2 ** (k / bandsPerOctave);
    if (f >= fmin && f <= fmax) centres.push(f);
  }
  const binHz = sr / NFFT;
  const bins = [...new Set(centres.map((f) => {
    // nearest bin; an exact tie goes up, as numpy's searchsorted-based original does
    const hi = Math.min(BINS - 1, Math.max(1, Math.ceil(f / binHz)));
    return f - (hi - 1) * binHz < hi * binHz - f ? hi - 1 : hi;
  }))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 3 <= bins.length; i++) {
    const start = bins[i], narrow = bins[i + 2] - start < 2;
    const centre = narrow ? start : bins[i + 1], stop = narrow ? start + 1 : bins[i + 2];
    const w = new Float32Array(stop - start);
    for (let b = start; b < centre; b++) w[b - start] = (b - start) / (centre - start);
    for (let b = centre; b < stop; b++) w[b - start] = 1 - (b - centre) / (stop - centre);
    const sum = w.reduce((a, b) => a + b, 0);
    for (let b = 0; b < w.length; b++) w[b] /= sum;
    out.push({ start, weights: w });
  }
  return out;
}

const bank = filterbank();
const fft = new RealFFT(NFFT);
const win = hann(NFFT, true);

export const frameCount = (samples: number) => Math.ceil(samples / HOP);

/** Mono signal -> [frames * 81], log10(1 + magnitude). `out` is written from `offset`. */
export function logFilterbank(x: Float32Array, out: Float32Array, offset = 0) {
  if (bank.length !== BANDS) throw new Error(`expected ${BANDS} bands, built ${bank.length}`);
  const frames = frameCount(x.length);
  const frame = new Float64Array(NFFT), re = new Float64Array(BINS + 1), im = new Float64Array(BINS + 1);
  const mag = new Float64Array(BINS);
  for (let t = 0; t < frames; t++) {
    const at = t * HOP - NFFT / 2;
    for (let i = 0; i < NFFT; i++) {
      const j = at + i;
      frame[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0;
    }
    fft.forward(frame, re, im);
    for (let b = 0; b < BINS; b++) mag[b] = Math.hypot(re[b], im[b]);
    for (let b = 0; b < BANDS; b++) {
      const { start, weights } = bank[b];
      let s = 0;
      for (let i = 0; i < weights.length; i++) s += mag[start + i] * weights[i];
      out[offset + t * BANDS + b] = Math.log10(1 + s);
    }
  }
}
