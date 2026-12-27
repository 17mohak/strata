/** Everything the analysis models need, computed block by block while separation is still running. */
import { CQT_BINS, CQT_HOP, constantQ, decimate } from "./cqt.ts";
import { BANDS, frameCount, logFilterbank } from "./spectrogram.ts";
import type { Stem, StemAudio } from "./types.ts";

/** Channel order the structure model was trained with. */
export const MODEL_ORDER: Stem[] = ["bass", "drums", "other", "vocals"];

export function mono(x: readonly [Float32Array, Float32Array]): Float32Array {
  const out = new Float32Array(x[0].length);
  for (let i = 0; i < out.length; i++) out[i] = (x[0][i] + x[1][i]) / 2;
  return out;
}

/** [4, T, 81] in MODEL_ORDER */
export function structureInput(stems: Record<Stem, Float32Array>): { data: Float32Array; frames: number } {
  const frames = frameCount(stems.drums.length);
  const data = new Float32Array(4 * frames * BANDS);
  MODEL_ORDER.forEach((s, k) => logFilterbank(stems[s], data, k * frames * BANDS));
  return { data, frames };
}

export const CHORD_FRAMES = 108;
const CHUNK = 220500; // 10 s at 22.05 kHz, the model's window

/** Log constant-Q magnitudes in the chord model's 10 s windows, plus the time of every frame. */
export function chordInput(mono44: Float32Array): { data: Float32Array; windows: number; times: Float32Array; linear: Float32Array } {
  const x = decimate(mono44);
  const windows = Math.max(1, Math.ceil(x.length / CHUNK));
  const centres = new Float64Array(windows * CHORD_FRAMES);
  for (let w = 0; w < windows; w++) for (let i = 0; i < CHORD_FRAMES; i++) centres[w * CHORD_FRAMES + i] = w * CHUNK + i * CQT_HOP;
  const linear = constantQ(x, centres);
  const data = new Float32Array(linear.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.log(linear[i] + 1e-6);
  return { data, windows, times: Float32Array.from(centres, (c) => c / 22050), linear };
}

export function mixDown(stems: Record<Stem, Float32Array>, names: Stem[]): Float32Array {
  const out = new Float32Array(stems.drums.length);
  for (const s of names) for (let i = 0; i < out.length; i++) out[i] += stems[s][i];
  return out;
}

export const toMono = (a: StemAudio) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, mono(v)])) as Record<Stem, Float32Array>;
export { CQT_BINS };
