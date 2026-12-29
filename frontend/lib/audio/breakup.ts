/**
 * Where a split begins to play. The deck winds down like a stopped platter, and at the break the song starts again from here: drums
 * first, then bass, the rest and the voice, each on its own beat. Then it simply goes on. The deck does the playing, see `split` in
 * protocol.ts.
 */
import type { Grid } from "../engine/types.ts";
import { PEAK_RATE, type Peaks } from "./peaks.ts";

/** seconds from the key to the moment the display breaks open; the picture uses the same */
export const BREAK = 0.62;
const ORDER = [0, 1, 2, 3]; // drums, bass, other, vocals: STEMS order

/** Time between two layers coming in: a beat, or half or two of them where the beat is slow or quick. */
export const stepOf = (grid: Grid) => {
  const beat = 60 / grid.bpm;
  return beat > 0.52 ? beat / 2 : beat < 0.27 ? beat * 2 : beat;
};

export interface Stretch {
  /** where it starts, in seconds, and the time between two entries */
  at: number;
  step: number;
}

/**
 * From the start of a song: the two bars where most layers are properly there, and a drop wins against a place that is only as good.
 * Someone who has already gone somewhere in the song stays there, on the nearest bar line.
 */
export function choose(peaks: Peaks, grid: Grid, duration: number, drops: number[], now = 0): Stretch | null {
  const step = stepOf(grid), length = step * 9;
  if (now > 1) {
    const at = grid.downbeats.map((i) => grid.beats[i]).filter((t) => t !== undefined).reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a), now + 1e6);
    return at < duration - length ? { at, step } : null;
  }
  let best: Stretch | null = null, most = 0;
  for (const i of grid.downbeats) {
    const at = grid.beats[i];
    if (at === undefined || at < 1.2 || at + length > duration) continue;
    let score = drops.some((d) => Math.abs(d - at) < 0.1) ? 0.35 : 0;
    for (const k of ORDER) {
      const p = peaks.of(k), top = peaks.top(k);
      if (!p || !top) continue;
      // what counts for a layer is the time from its own entry on
      const from = Math.floor((at + k * step) * PEAK_RATE), to = Math.floor((at + length) * PEAK_RATE);
      let sum = 0;
      for (let j = from; j < to; j++) sum += p[j] ?? 0;
      score += Math.sqrt(sum / (to - from) / top);
    }
    if (score > most) [most, best] = [score, { at, step }];
  }
  return best;
}
