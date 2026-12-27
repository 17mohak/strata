/**
 * Beat and bar decoding.
 *
 * The structure model says how likely each 10 ms frame is to be a beat or a downbeat. A bar-pointer
 * Viterbi search (after Krebs, Böck & Widmer, 2015) turns that into one consistent pulse. Written as
 * a semi-Markov model: a step is a whole beat, so the search is over beat lengths instead of frames.
 * When a single tempo explains the song, the beats are then replaced by an exact grid, which is what
 * loops, cue points and DJ software need.
 */
import { FPS } from "./spectrogram.ts";
import type { Grid } from "./types.ts";

const MIN_BPM = 55, MAX_BPM = 215;
const TEMPO_RIGIDITY = 100;
const REACH = 5; // how many tempo steps the pulse may move between two beats

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

function intervals(): number[] {
  const lo = Math.floor((60 * FPS) / MAX_BPM), hi = Math.ceil((60 * FPS) / MIN_BPM);
  const out: number[] = [];
  for (let v = lo; v <= hi; v = Math.max(v + 1, Math.round(v * 1.022))) out.push(v);
  return out;
}

interface Path {
  score: number;
  /** frame index and position in the bar of each beat */
  frames: number[];
  positions: number[];
}

function decode(beatP: Float32Array, downP: Float32Array, perBar: number): Path {
  const T = beatP.length, taus = intervals(), N = taus.length;
  const eps = 1e-6;
  // cumulative log-likelihood of "nothing happens here"
  const quiet = new Float64Array(T + 1);
  const onBeat = new Float64Array(T), onDown = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const d = Math.min(1 - eps, Math.max(eps, downP[t]));
    const b = Math.min(1 - eps, Math.max(eps, beatP[t] - downP[t]));
    const none = Math.max(eps, 1 - Math.max(beatP[t], downP[t]));
    const sum = d + b + none;
    onDown[t] = Math.log(d / sum);
    onBeat[t] = Math.log(b / sum);
    quiet[t + 1] = quiet[t] + Math.log(none / sum / 15);
  }
  const cumB = new Float64Array(T + 1), cumD = new Float64Array(T + 1);
  for (let t = 0; t < T; t++) {
    cumB[t + 1] = cumB[t] + onBeat[t];
    cumD[t + 1] = cumD[t] + onDown[t];
  }
  // the first 1/16 of each beat is "on" the beat; the rest should be quiet
  const beatLen = taus.map((v) => Math.max(1, Math.round(v / 16)));
  const trans = new Float64Array(N * N).fill(-Infinity);
  for (let from = 0; from < N; from++) {
    let z = 0;
    for (let to = 0; to < N; to++) z += Math.exp(-TEMPO_RIGIDITY * Math.abs(taus[to] / taus[from] - 1));
    for (let to = Math.max(0, from - REACH); to <= Math.min(N - 1, from + REACH); to++)
      trans[from * N + to] = -TEMPO_RIGIDITY * Math.abs(taus[to] / taus[from] - 1) - Math.log(z);
  }
  // best[t, p, k]: best score of a beat with length taus[k] at bar position p that starts at frame t
  const width = perBar * N;
  const best = new Float32Array((T + 1) * width).fill(-Infinity);
  const back = new Uint8Array((T + 1) * width);
  const START = 255;
  const prior = -Math.log(width);
  const lead = Math.min(T, taus[N - 1]); // the first beat may start anywhere in the first beat length
  for (let t = 0; t < lead; t++)
    for (let s = 0; s < width; s++) {
      best[t * width + s] = prior + quiet[t];
      back[t * width + s] = START;
    }
  const span = (t: number, p: number, k: number) => {
    const on = Math.min(T, t + beatLen[k]), end = Math.min(T, t + taus[k]);
    const cum = p === 0 ? cumD : cumB;
    return cum[on] - cum[t] + quiet[end] - quiet[on];
  };
  let endScore = -Infinity, endT = 0, endS = 0;
  for (let t = 0; t < T; t++) {
    for (let p = 0; p < perBar; p++) {
      const next = ((p + 1) % perBar) * N;
      for (let k = 0; k < N; k++) {
        const here = best[t * width + p * N + k];
        if (here === -Infinity) continue;
        const v = here + span(t, p, k), to = t + taus[k];
        if (to >= T) {
          if (v > endScore) [endScore, endT, endS] = [v, t, p * N + k];
          continue;
        }
        for (let j = Math.max(0, k - REACH), e = Math.min(N - 1, k + REACH); j <= e; j++) {
          const i = to * width + next + j, s = v + trans[k * N + j];
          if (s > best[i]) {
            best[i] = s;
            back[i] = k;
          }
        }
      }
    }
  }
  const frames: number[] = [], positions: number[] = [];
  for (let t = endT, s = endS; ; ) {
    frames.push(t);
    const p = Math.floor(s / N);
    positions.push(p);
    const k = back[t * width + s];
    if (k === START) break;
    t -= taus[k];
    s = ((p + perBar - 1) % perBar) * N + k;
  }
  return { score: endScore, frames: frames.reverse(), positions: positions.reverse() };
}

/** Move a beat to the activation peak near it, with sub-frame precision. */
function refine(p: Float32Array, frame: number, reach = 4): number {
  let at = frame;
  for (let i = Math.max(1, frame - reach); i <= Math.min(p.length - 2, frame + reach); i++) if (p[i] > p[at]) at = i;
  const a = p[at - 1] ?? 0, b = p[at], c = p[at + 1] ?? 0;
  const den = a - 2 * b + c;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
  return (at + d) / FPS;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s[s.length >> 1] + s[(s.length - 1) >> 1]) / 2 : 0;
};

/** Least-squares line through (index, time), refitted without outliers. */
function fitLine(index: number[], times: number[]): { offset: number; period: number; residuals: number[] } {
  let keep = times.map((_, i) => i), offset = 0, period = 0;
  for (let pass = 0; pass < 5; pass++) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const i of keep) {
      sx += index[i];
      sy += times[i];
      sxx += index[i] ** 2;
      sxy += index[i] * times[i];
    }
    const n = keep.length;
    period = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    offset = (sy - period * sx) / n;
    const r = times.map((t, i) => Math.abs(t - offset - period * index[i]));
    const cut = Math.max(0.012, 3 * median(r));
    const next = r.flatMap((v, i) => (v <= cut ? [i] : []));
    if (next.length < 8 || next.length === keep.length) break;
    keep = next;
  }
  return { offset, period, residuals: times.map((t, i) => t - offset - period * index[i]) };
}

export function findGrid(beatLogits: Float32Array, downLogits: Float32Array, duration: number): Grid {
  const beatP = beatLogits.map(sigmoid), downP = downLogits.map(sigmoid);
  const four = decode(beatP, downP, 4), three = decode(beatP, downP, 3);
  const beatsPerBar = three.score > four.score ? 3 : 4;
  const path = beatsPerBar === 3 ? three : four;
  let times = path.frames.map((f) => refine(beatP, f));
  let positions = path.positions;
  const strength = path.frames.map((f) => Math.max(...beatP.subarray(Math.max(0, f - 2), f + 3)));
  // Only beats the model actually heard may define the tempo; silence would drag it around.
  const heard = strength.flatMap((s, i) => (s > 0.25 ? [i] : []));
  const confidence = strength.reduce((a, b) => a + b, 0) / Math.max(1, strength.length);
  let steady = false;
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  let bpm = 60 / (median(gaps) || 0.5);
  if (heard.length >= 16) {
    // Number the beats by elapsed periods, not by count, so a dropped or doubled beat cannot shift the fit.
    const base = heard[heard.length >> 1], p0 = median(gaps);
    const index = new Map<number, number>([[base, 0]]);
    for (let i = base + 1; i < times.length; i++) index.set(i, index.get(i - 1)! + Math.max(1, Math.round((times[i] - times[i - 1]) / p0)));
    for (let i = base - 1; i >= 0; i--) index.set(i, index.get(i + 1)! - Math.max(1, Math.round((times[i + 1] - times[i]) / p0)));
    const line = fitLine(heard.map((i) => index.get(i)!), heard.map((i) => times[i]));
    const off = line.residuals.filter((r) => Math.abs(r) > 0.035).length / heard.length;
    // drift: compare the first and last thirds against the line
    const third = Math.floor(heard.length / 3);
    const drift = Math.max(Math.abs(median(line.residuals.slice(0, third))), Math.abs(median(line.residuals.slice(-third))));
    if (off < 0.12 && drift < 0.012) {
      steady = true;
      let { period, offset } = line;
      const raw = 60 / period;
      const span = (index.get(heard.at(-1)!)! - index.get(heard[0])!) * period;
      // Producers type whole-number tempos. Snap only when the difference is below what we can measure.
      for (const step of [1, 0.5]) {
        const snapped = Math.round(raw / step) * step;
        if (Math.abs(60 / snapped - period) * (span / period) < 0.03) {
          period = 60 / snapped;
          offset = median(heard.map((i) => times[i] - period * index.get(i)!));
          break;
        }
      }
      bpm = 60 / period;
      // which grid position carries the downbeats: vote with the model's downbeat strength
      const votes = new Float64Array(beatsPerBar);
      path.frames.forEach((f, i) => {
        const g = (((index.get(i)! - positions[i]) % beatsPerBar) + beatsPerBar) % beatsPerBar;
        votes[g] += 0.2 + Math.max(...downP.subarray(Math.max(0, f - 2), f + 3)) * (positions[i] === 0 ? 1 : 0);
      });
      const phase = votes.indexOf(Math.max(...votes));
      const first = Math.ceil((0 - offset - 0.02) / period), last = Math.ceil((duration - offset) / period - 1e-6) - 1;
      times = [];
      positions = [];
      for (let i = first; i <= last; i++) {
        times.push(Math.max(0, offset + i * period));
        positions.push((((i - phase) % beatsPerBar) + beatsPerBar) % beatsPerBar);
      }
    }
  }
  return {
    beats: times,
    downbeats: positions.flatMap((p, i) => (p === 0 ? [i] : [])),
    beatsPerBar,
    bpm: Math.round(bpm * 100) / 100,
    steady,
    confidence,
  };
}

/**
 * Slide a steady grid onto the drum attacks. The model hears beats in 10 ms frames; the attack itself can be
 * placed to about a millisecond. Only moves the grid when the drums agree with each other about where to.
 */
export function alignToAttacks(grid: Grid, drums: Float32Array, sampleRate = 44100): Grid {
  if (!grid.steady) return grid;
  const H = 44, ms = H / (sampleRate / 1000), n = Math.floor(drums.length / H);
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = i * H; k < (i + 1) * H; k++) s += drums[k] * drums[k];
    e[i] = Math.log10(s / H + 1e-5);
  }
  const offsets: number[] = [];
  for (const t of grid.beats) {
    const c = Math.round((t * 1000) / ms);
    let rise = 0, at = 0;
    for (let i = Math.max(4, c - 25); i <= Math.min(n - 3, c + 25); i++) {
      const r = (e[i] + e[i + 1] + e[i + 2]) / 3 - (e[i - 1] + e[i - 2] + e[i - 3] + e[i - 4]) / 4;
      if (r > rise) [rise, at] = [r, i];
    }
    if (rise > 0.8) offsets.push(at * ms - t * 1000);
  }
  if (offsets.length < 24) return grid;
  offsets.sort((a, b) => a - b);
  const q = (p: number) => offsets[Math.floor(p * (offsets.length - 1))];
  const shift = q(0.5);
  if (q(0.75) - q(0.25) > 6 || Math.abs(shift) > 15) return grid;
  return { ...grid, beats: grid.beats.map((t) => Math.max(0, t + shift / 1000)) };
}

/** Start time of bar b; bars before the first or after the last downbeat are extrapolated. */
export function barTime(grid: Grid, bar: number): number {
  const d = grid.downbeats, n = d.length;
  if (!n) return 0;
  const len = (60 / grid.bpm) * grid.beatsPerBar;
  if (bar < 0) return grid.beats[d[0]] + bar * len;
  if (bar >= n) return grid.beats[d[n - 1]] + (bar - n + 1) * len;
  return grid.beats[d[bar]];
}

export function nearestBar(grid: Grid, time: number): number {
  let lo = 0, hi = grid.downbeats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (grid.beats[grid.downbeats[mid]] < time) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(barTime(grid, lo - 1) - time) < Math.abs(barTime(grid, lo) - time)) return lo - 1;
  // past the last downbeat
  const len = (60 / grid.bpm) * grid.beatsPerBar;
  return lo + Math.max(0, Math.round((time - barTime(grid, lo)) / len));
}
