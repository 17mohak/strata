/** Chords and key. */
import { CQT_BINS } from "./cqt.ts";
import type { Chord, Grid, KeyEstimate } from "./types.ts";

export const PITCHES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const QUALITIES = ["min", "maj", "dim", "aug", "min6", "maj6", "min7", "minmaj7", "maj7", "7", "dim7", "hdim7", "sus2", "sus4"];
const CHORDS = 170; // 12 x 14, then X and N
const SHORT: Record<string, string> = {
  min: "m", maj: "", dim: "dim", aug: "aug", min6: "m6", maj6: "6", min7: "m7", minmaj7: "mMaj7", maj7: "maj7", "7": "7", dim7: "dim7", hdim7: "m7b5", sus2: "sus2", sus4: "sus4",
};

export function chordProbabilities(logits: Float32Array): Float32Array {
  const p = new Float32Array(logits.length);
  for (let t = 0; t < logits.length; t += CHORDS) {
    let max = -Infinity, z = 0;
    for (let c = 0; c < CHORDS; c++) max = Math.max(max, logits[t + c]);
    for (let c = 0; c < CHORDS; c++) z += p[t + c] = Math.exp(logits[t + c] - max);
    for (let c = 0; c < CHORDS; c++) p[t + c] /= z;
  }
  return p;
}

/** One chord per beat, then a Viterbi pass that charges for changing, less so on a downbeat. */
export function findChords(p: Float32Array, times: Float32Array, grid: Grid, duration: number): Chord[] {
  const beats = grid.beats.filter((b) => b < duration);
  if (beats.length < 2) return [];
  const edges = [0, ...beats.filter((b) => b > 0.05), duration];
  const n = edges.length - 1, down = new Set(grid.downbeats.map((i) => grid.beats[i]));
  const obs = new Float32Array(n * CHORDS);
  let f = 0;
  for (let i = 0; i < n; i++) {
    let count = 0;
    while (f < times.length && times[f] < edges[i]) f++;
    for (let g = f; g < times.length && times[g] < edges[i + 1]; g++, count++) for (let c = 0; c < CHORDS; c++) obs[i * CHORDS + c] += p[g * CHORDS + c];
    if (!count) {
      const g = Math.min(times.length - 1, f);
      for (let c = 0; c < CHORDS; c++) obs[i * CHORDS + c] = p[g * CHORDS + c];
      count = 1;
    }
    for (let c = 0; c < CHORDS; c++) obs[i * CHORDS + c] /= count;
  }
  let score = new Float64Array(CHORDS);
  const back = new Uint8Array(n * CHORDS);
  for (let c = 0; c < CHORDS; c++) score[c] = Math.log(obs[c] + 1e-4);
  for (let i = 1; i < n; i++) {
    let best = 0;
    for (let c = 1; c < CHORDS; c++) if (score[c] > score[best]) best = c;
    const change = down.has(edges[i]) ? 1.6 : 2.8;
    const next = new Float64Array(CHORDS);
    for (let c = 0; c < CHORDS; c++) {
      const stay = score[c], move = score[best] - change;
      back[i * CHORDS + c] = stay >= move ? c : best;
      next[c] = Math.max(stay, move) + Math.log(obs[i * CHORDS + c] + 1e-4);
    }
    score = next;
  }
  const path = new Array<number>(n);
  path[n - 1] = score.indexOf(Math.max(...score));
  for (let i = n - 1; i > 0; i--) path[i - 1] = back[i * CHORDS + path[i]];
  const out: Chord[] = [];
  for (let i = 0; i < n; i++) {
    const c = path[i], conf = obs[i * CHORDS + c], last = out.at(-1);
    const label = c >= 168 ? "N" : PITCHES[Math.floor(c / 14)] + SHORT[QUALITIES[c % 14]];
    if (last && last.label === label) {
      last.confidence = (last.confidence * (last.end - last.start) + conf * (edges[i + 1] - edges[i])) / (edges[i + 1] - last.start);
      last.end = edges[i + 1];
    } else out.push({ start: edges[i], end: edges[i + 1], label, confidence: conf });
  }
  return out;
}

const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // C, C#, ... B
export function camelot(tonic: number, mode: "major" | "minor"): string {
  return mode === "major" ? `${CAMELOT_MAJOR[tonic]}B` : `${CAMELOT_MAJOR[(tonic + 3) % 12]}A`;
}
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"], SHARP = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
export const keyName = (tonic: number, mode: "major" | "minor") => (mode === "major" ? FLAT[tonic] : `${SHARP[tonic]}m`);

/** Energy per pitch class (12) and per pitch class in the bass register (12), each summing to 1. */
export function pitchProfile(logCqt: Float32Array): Float32Array {
  const frames = logCqt.length / CQT_BINS, out = new Float32Array(24);
  const row = new Float64Array(24);
  for (let t = 0; t < frames; t++) {
    row.fill(0);
    let total = 0;
    for (let b = 0; b < CQT_BINS; b++) {
      // two bins per semitone: give the off-centre bin half to each neighbour
      const v = Math.exp(logCqt[t * CQT_BINS + b]);
      total += v;
      const bass = b < 48 ? 12 : 0, semi = Math.floor(b / 2) % 12;
      if (b % 2 === 0) row[bass + semi] += v;
      else {
        row[bass + semi] += v * 0.35;
        row[bass + ((semi + 1) % 12)] += v * 0.35;
      }
    }
    if (total > 0.05) for (let i = 0; i < 24; i++) out[i] += Math.sqrt(row[i] / total);
  }
  for (const at of [0, 12]) {
    let s = 0;
    for (let i = 0; i < 12; i++) s += out[at + i];
    for (let i = 0; i < 12; i++) out[at + i] /= s || 1;
  }
  return out;
}

/** Average chord probability per (root, quality), 168 numbers: how long each chord is heard. */
export function chordProfile(p: Float32Array): Float32Array {
  const out = new Float32Array(168), frames = p.length / CHORDS;
  let heard = 1e-6;
  for (let t = 0; t < frames; t++)
    for (let c = 0; c < 168; c++) {
      out[c] += p[t * CHORDS + c];
      heard += p[t * CHORDS + c];
    }
  for (let c = 0; c < 168; c++) out[c] /= heard;
  return out;
}

export interface KeyModel {
  /** weights over features rotated so that the candidate tonic comes first, for major and minor */
  major: number[];
  minor: number[];
  bias: [number, number];
}

export function keyFeatures(cqt: Float32Array, chordP: Float32Array): Float32Array {
  const f = new Float32Array(192);
  f.set(pitchProfile(cqt), 0);
  f.set(chordProfile(chordP), 24);
  return f;
}

/** Rotate the 192 features so that `tonic` becomes pitch class 0. */
export function rotate(f: Float32Array, tonic: number): Float32Array {
  const out = new Float32Array(192);
  for (let i = 0; i < 12; i++) {
    const j = (i + tonic) % 12;
    out[i] = f[j];
    out[12 + i] = f[12 + j];
    for (let q = 0; q < 14; q++) out[24 + i * 14 + q] = f[24 + j * 14 + q];
  }
  return out;
}

export function findKey(f: Float32Array, model: KeyModel): KeyEstimate {
  const scores: { tonic: number; mode: "major" | "minor"; s: number }[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    const r = rotate(f, tonic);
    (["major", "minor"] as const).forEach((mode, m) => {
      let s = model.bias[m];
      for (let i = 0; i < 192; i++) s += r[i] * model[mode][i];
      scores.push({ tonic, mode, s });
    });
  }
  scores.sort((a, b) => b.s - a.s);
  const z = scores.reduce((a, b) => a + Math.exp(b.s - scores[0].s), 0);
  const [a, b] = scores;
  return {
    tonic: a.tonic,
    mode: a.mode,
    name: keyName(a.tonic, a.mode),
    camelot: camelot(a.tonic, a.mode),
    confidence: 1 / z,
    runnerUp: { name: keyName(b.tonic, b.mode), camelot: camelot(b.tonic, b.mode) },
  };
}
