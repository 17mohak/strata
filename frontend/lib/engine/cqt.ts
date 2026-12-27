/**
 * Constant-Q magnitudes matching librosa.cqt(sr=22050, hop=2048, 24 bins/octave from C1, 144 bins),
 * the front end the chord model was trained on. Each octave is computed at half the rate of the
 * one above it, so the long low-frequency filters stay cheap.
 */
const SR = 22050;
export const CQT_HOP = 2048;
export const CQT_BINS = 144;
const PER_OCTAVE = 24;
const OCTAVES = CQT_BINS / PER_OCTAVE;
const FMIN = 32.70319566257483;

/** Halve the sample rate with a 63-tap windowed-sinc half-band filter. */
export function decimate(x: Float32Array): Float32Array {
  const half = 31, taps = new Float32Array(2 * half + 1);
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const s = i === 0 ? 0.5 : Math.sin((Math.PI * i) / 2) / (Math.PI * i);
    const w = 0.42 + 0.5 * Math.cos((Math.PI * i) / (half + 1)) + 0.08 * Math.cos((2 * Math.PI * i) / (half + 1));
    sum += taps[i + half] = s * w;
  }
  for (let i = 0; i < taps.length; i++) taps[i] /= sum;
  const n = x.length >> 1, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = 2 * i;
    let s = taps[half] * (x[c] ?? 0);
    for (let k = 1; k <= half; k += 2) s += taps[half + k] * ((x[c - k] ?? 0) + (x[c + k] ?? 0)); // even taps are zero
    out[i] = s;
  }
  return out;
}

const ratio = 2 ** (1 / PER_OCTAVE);
const Q = (ratio * ratio + 1) / (ratio * ratio - 1);

/**
 * @param mono 22.05 kHz mono
 * @param centres sample positions (at 22.05 kHz) of the frames
 * @returns [frames * 144] linear magnitudes
 */
export function constantQ(mono: Float32Array, centres: ArrayLike<number>): Float32Array {
  const frames = centres.length;
  const out = new Float32Array(frames * CQT_BINS);
  let x = mono, factor = 1;
  for (let o = OCTAVES - 1; o >= 0; o--) {
    // Even the top octave (1-2 kHz) is far below Nyquist, so it too can run one halving down.
    x = decimate(x);
    factor *= 2;
    const sr = SR / factor;
    for (let b = 0; b < PER_OCTAVE; b++) {
      const bin = o * PER_OCTAVE + b;
      const f = FMIN * 2 ** (bin / PER_OCTAVE);
      const full = (Q * SR) / f; // filter length in 22.05 kHz samples
      const half = Math.floor((full / factor) / 2);
      const cos = new Float32Array(2 * half + 1), sin = new Float32Array(2 * half + 1);
      let wsum = 0;
      for (let i = -half; i <= half; i++) {
        const w = 0.5 + 0.5 * Math.cos((2 * Math.PI * i * factor) / full);
        wsum += w;
        const p = (2 * Math.PI * f * i) / sr;
        cos[i + half] = w * Math.cos(p);
        sin[i + half] = w * Math.sin(p);
      }
      const scale = Math.sqrt(full) / wsum;
      for (let t = 0; t < frames; t++) {
        const at = Math.round(centres[t] / factor) - half;
        const from = Math.max(0, -at), to = Math.min(cos.length, x.length - at);
        let re = 0, im = 0;
        for (let i = from; i < to; i++) {
          const v = x[at + i];
          re += v * cos[i];
          im += v * sin[i];
        }
        out[t * CQT_BINS + bin] = Math.hypot(re, im) * scale;
      }
    }
  }
  return out;
}
