import type { Grid } from "../engine/types.ts";

/** Converts between seconds and beat positions, whole or fractional. Both directions are exact inverses. */
export interface BeatClock {
  time(beat: number): number;
  beat(time: number): number;
  /** Constant tempo, so the whole song can play at one speed. */
  steady: boolean;
  period: number;                  // seconds per beat; for a drifting grid the one `bpm` states
}

/**
 * A steady grid becomes one straight line through its beats. Its listed beats may wobble by a millisecond or two,
 * and following them would change the playback speed at every beat for nothing.
 * A drifting grid is followed beat by beat, in straight lines between beats and on past both ends.
 */
export function beatClock(grid: Grid): BeatClock {
  const { beats, steady, bpm } = grid;
  const n = beats.length;
  if (steady || n < 2) {
    let period = 60 / bpm, start = beats[0] ?? 0;
    if (n >= 2) {
      const middle = (n - 1) / 2;
      let sum = 0, slope = 0, spread = 0;
      beats.forEach((t, i) => { sum += t; slope += (i - middle) * t; spread += (i - middle) ** 2; });
      period = slope / spread;
      start = sum / n - middle * period;
    }
    return { steady: true, period, time: (beat) => start + beat * period, beat: (time) => (time - start) / period };
  }
  /** Index of the beat that opens the straight line covering this position. */
  const segment = (i: number): number => Math.min(n - 2, Math.max(0, i));
  return {
    steady: false,
    period: 60 / bpm,
    time(beat) {
      const i = segment(Math.floor(beat));
      return beats[i] + (beat - i) * (beats[i + 1] - beats[i]);
    },
    beat(time) {
      const after = lowerBound(beats, time);
      const i = segment(beats[after] === time ? after : after - 1);
      return i + (time - beats[i]) / (beats[i + 1] - beats[i]);
    },
  };
}

/** First index whose value is at least `value` in a rising list. */
export function lowerBound(rising: ArrayLike<number>, value: number): number {
  let low = 0, high = rising.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rising[middle] < value) low = middle + 1; else high = middle;
  }
  return low;
}

/** Beat index where a 0-based bar starts, continuing at the normal bar length outside the grid. */
export function barBeat({ downbeats, beatsPerBar }: Grid, bar: number): number {
  const last = downbeats.length - 1;
  if (last < 0) return bar * beatsPerBar;
  if (bar < 0) return downbeats[0] + bar * beatsPerBar;
  if (bar > last) return downbeats[last] + (bar - last) * beatsPerBar;
  return downbeats[bar];
}
