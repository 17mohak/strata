/** Drawing data for both screens, folded down from the same filterbank the models read. */
import { MODEL_ORDER } from "./features.ts";
import { BANDS } from "./spectrogram.ts";
import type { Relief, Stem } from "./types.ts";

const RATE = 25; // columns per second
const OUT_BANDS = 27;

export function makeRelief(spec: Float32Array): Relief {
  const T = spec.length / (4 * BANDS), hop = 100 / RATE, columns = Math.ceil(T / hop);
  const level = {} as Relief["level"], bandLevel = {} as Relief["bandLevel"];
  let top = 1e-9;
  MODEL_ORDER.forEach((s, k) => {
    const lv = (level[s] = new Float32Array(columns)), bl = new Float32Array(columns * OUT_BANDS);
    let peak = 1e-9;
    for (let c = 0; c < columns; c++) {
      let sum = 0, n = 0;
      for (let t = c * hop; t < Math.min(T, (c + 1) * hop); t++, n++)
        for (let b = 0, at = (k * T + t) * BANDS; b < BANDS; b++) {
          const m = 10 ** spec[at + b] - 1;
          sum += m * m;
          const i = c * OUT_BANDS + Math.floor(b / 3);
          bl[i] = Math.max(bl[i], spec[at + b]);
        }
      lv[c] = Math.sqrt(sum / Math.max(1, n));
      top = Math.max(top, lv[c]);
      for (let b = 0; b < OUT_BANDS; b++) peak = Math.max(peak, bl[c * OUT_BANDS + b]);
    }
    bandLevel[s] = Uint8Array.from(bl, (v) => Math.round(255 * (v / peak)));
  });
  for (const s of MODEL_ORDER as Stem[]) for (let c = 0; c < columns; c++) level[s][c] /= top;
  return { rate: RATE, columns, bands: OUT_BANDS, level, bandLevel };
}
