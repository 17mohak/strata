import { STEMS } from "../../engine/types.ts";
import type { Analysis, Grid, KeyEstimate, SectionLabel, Stem } from "../../engine/types.ts";
import type { BarLevels } from "../types.ts";

export const key = (tonic: number, mode: "major" | "minor", confidence = 0.8): KeyEstimate =>
  ({ tonic, mode, name: "", camelot: "", confidence, runnerUp: { name: "", camelot: "" } });

export interface Shape {
  bpm?: number; beatsPerBar?: 3 | 4; bars?: number; firstBeat?: number; pickup?: number;
  drift?: (beat: number) => number;
  plan?: [bar: number, label: SectionLabel][];
  key?: KeyEstimate;
}

export function makeSong({ bpm = 128, beatsPerBar = 4, bars = 64, firstBeat = 0.2, pickup = 0, drift, plan = [[0, "intro"]], key: k = key(9, "minor") }: Shape = {}): Analysis {
  const beats: number[] = [];
  let t = firstBeat;
  for (let i = 0; i < bars * beatsPerBar + pickup; i++) {
    beats.push(drift ? t : firstBeat + i * 60 / bpm);
    t += 60 / bpm * (drift?.(i) ?? 1);
  }
  const downbeats = Array.from({ length: bars }, (_, bar) => pickup + bar * beatsPerBar);
  const grid: Grid = { beats, downbeats, beatsPerBar, bpm, steady: !drift, confidence: 1 };
  const at = (bar: number): number => (bar < bars ? beats[downbeats[bar]] : t);
  return {
    version: 1, duration: t, grid,
    sections: plan.map(([bar, label], i) => ({ start: at(bar), end: at(plan[i + 1]?.[0] ?? bars), bar, label, confidence: 1 })),
    style: { edm: 1, pop: 0 }, key: k, chords: [], events: [],
    relief: { rate: 1, columns: 0, bands: 0, level: record(() => new Float32Array()), bandLevel: record(() => new Uint8Array()) },
  };
}

export const record = <T>(of: (stem: Stem) => T): Record<Stem, T> =>
  Object.fromEntries(STEMS.map((s) => [s, of(s)])) as Record<Stem, T>;

/** Levels where each stem plays at one level in the given bars and is off elsewhere. */
export function makeLevels(bars: number, mix: number, playing: Partial<Record<Stem, { db: number; from?: number; to?: number }>>): BarLevels {
  const on = record((stem) => Uint8Array.from({ length: bars }, (_, bar) => {
    const p = playing[stem];
    return p && bar >= (p.from ?? 0) && bar < (p.to ?? bars) ? 1 : 0;
  }));
  return {
    bars, mix: new Float32Array(bars).fill(mix), on,
    db: record((stem) => Float32Array.from(on[stem], (o) => (o ? playing[stem]!.db : -Infinity))),
  };
}
