/** Finds where song B can be laid over song A, and how B's clock runs once it is there. */
import type { Analysis, SectionLabel } from "../engine/types.ts";
import { barBeat, beatClock, lowerBound } from "./clock.ts";
import type { BeatClock } from "./clock.ts";
import { keyRelation, semitonesAt } from "./camelot.ts";
import type { KeyRelation } from "./camelot.ts";

export interface TempoMatch {
  /** Beats of A that pass during one beat of B: 2 when B counts half-time against A, 0.5 when it counts double. */
  beatsOfA: 0.5 | 1 | 2;
  ratio: number;                   // playback speed of B, 1 = as recorded
  percent: number;                 // the same as a pitch fader shows it
}

/** Why a candidate ranks where it does. `value` runs from 0 to 1 and counts `weight` times. */
export type Reason = { value: number; weight: number } & (
  | { kind: "landing"; label: SectionLabel | null; barsIntoSection: number }
  | { kind: "boundaries"; met: { aBar: number; bBar: number; a: SectionLabel; b: SectionLabel }[]; of: number }
  | { kind: "labels"; bars: number; of: number }       // bars where both songs are in the same kind of section
  | { kind: "overlap"; bars: number; of: number }      // bars of A with both songs, against the most there could be
);

/** From time `b` in B on, B plays at `ratio` and `a` is the matching time in A. */
export interface WarpPoint { b: number; a: number; ratio: number }

export interface MixPlan {
  aBar: number; bBar: number;      // bar `bBar` of B starts on bar `aBar` of A
  score: number;                   // 0..1, the weighted mean of the reasons
  reasons: Reason[];
  tempo: TempoMatch;
  /** Downbeats meet in every bar, not only at the landing. False when 3/4 meets 4/4. */
  downbeatsMeet: boolean;
  key: { locked: KeyRelation; unlocked: KeyRelation };
  overlap: { startBar: number; endBar: number };      // bars of A, end not included
  warp: WarpPoint[];
}

export interface MixOptions {
  bBar?: number;                   // the bar of B to place. Default 0.
  beatsOfA?: 0.5 | 1 | 2;          // fixes the counting instead of taking the smallest tempo change
  minOverlapBars?: number;         // default 8
  limit?: number;                  // number of plans returned. Default 8.
}

const WEIGHT = { landing: 3, boundaries: 4, labels: 2, overlap: 1 };

/** Every way to count B against A, smallest speed change first. */
export function tempoMatches(a: BeatClock, b: BeatClock): TempoMatch[] {
  return ([1, 2, 0.5] as const).map((beatsOfA) => {
    const ratio = b.period / (a.period * beatsOfA);
    return { beatsOfA, ratio, percent: (ratio - 1) * 100 };
  }).sort((x, y) => Math.abs(Math.log(x.ratio)) - Math.abs(Math.log(y.ratio)));
}

/** Section starts as beat positions on the song's own grid, with the end of the last section as a final edge. */
function edges({ sections, grid }: Analysis): { beat: number; bar: number; label: SectionLabel }[] {
  return sections.map((s) => ({ beat: barBeat(grid, s.bar), bar: s.bar, label: s.label }));
}

export function planMix(a: Analysis, b: Analysis, options: MixOptions = {}): MixPlan[] {
  const { bBar = 0, minOverlapBars = 8, limit = 8 } = options;
  const clockA = beatClock(a.grid), clockB = beatClock(b.grid);
  const matches = tempoMatches(clockA, clockB);
  const tempo = matches.find((m) => m.beatsOfA === options.beatsOfA) ?? matches[0];
  const { beatsOfA } = tempo;

  const edgesA = edges(a), edgesB = edges(b);
  const startsA = edgesA.map((e) => e.beat);
  const labelAt = (list: typeof edgesA, starts: number[], beat: number) => {
    const next = lowerBound(starts, beat + 1e-6);
    return next === 0 ? undefined : list[next - 1];
  };
  const startsB = edgesB.map((e) => e.beat);
  const barsA = a.grid.downbeats.length;
  const lastBeatA = barBeat(a.grid, barsA), lastBeatB = barBeat(b.grid, b.grid.downbeats.length);
  const firstBeatB = barBeat(b.grid, 0), anchorB = barBeat(b.grid, bBar);
  const longestOverlap = Math.min(lastBeatA - barBeat(a.grid, 0), (lastBeatB - firstBeatB) * beatsOfA) / a.grid.beatsPerBar;
  const key = { locked: keyRelation(a.key, b.key), unlocked: keyRelation(a.key, b.key, semitonesAt(tempo.ratio)) };

  const plans: (Omit<MixPlan, "warp"> & { anchorA: number })[] = [];
  for (let aBar = 0; aBar < barsA; aBar++) {
    const anchorA = barBeat(a.grid, aBar);
    const onA = (beatB: number): number => anchorA + (beatB - anchorB) * beatsOfA;
    const onB = (beatA: number): number => anchorB + (beatA - anchorA) / beatsOfA;
    const from = Math.max(barBeat(a.grid, 0), onA(firstBeatB)), to = Math.min(lastBeatA, onA(lastBeatB));
    const startBar = lowerBound(a.grid.downbeats, from - 1e-6), endBar = Math.min(barsA, lowerBound(a.grid.downbeats, to - 1e-6));
    const bars = endBar - startBar;
    if (bars < Math.min(minOverlapBars, Math.floor(longestOverlap))) continue;

    const home = labelAt(edgesA, startsA, anchorA);
    const barsIntoSection = home ? aBar - home.bar : aBar;
    // Music moves in fours and eights, so half a phrase in still sounds deliberate and an odd bar does not.
    const landing = barsIntoSection === 0 ? 1 : barsIntoSection % 8 === 0 ? 0.5 : barsIntoSection % 4 === 0 ? 0.25 : 0;

    // The landing has its own reason, and an edge outside the overlap has nothing to meet.
    const open = edgesB.filter((e) => e.beat !== anchorB && onA(e.beat) > from - 1e-6 && onA(e.beat) < to - 1e-6);
    const met = open.flatMap((e) => {
      const at = lowerBound(startsA, onA(e.beat) - 1e-6);
      const partner = edgesA[at];
      return partner && Math.abs(partner.beat - onA(e.beat)) < 1e-6
        ? [{ aBar: partner.bar, bBar: e.bar, a: partner.label, b: e.label }] : [];
    });
    let alike = 0;
    for (let bar = startBar; bar < endBar; bar++) {
      const beat = barBeat(a.grid, bar);
      const label = labelAt(edgesA, startsA, beat)?.label;
      if (label && label === labelAt(edgesB, startsB, onB(beat))?.label) alike++;
    }
    const reasons: Reason[] = [
      { kind: "landing", value: landing, weight: WEIGHT.landing, label: home?.label ?? null, barsIntoSection },
      { kind: "boundaries", value: open.length ? met.length / open.length : 0, weight: WEIGHT.boundaries, met, of: open.length },
      { kind: "labels", value: alike / bars, weight: WEIGHT.labels, bars: alike, of: bars },
      { kind: "overlap", value: Math.min(1, bars / longestOverlap), weight: WEIGHT.overlap, bars, of: Math.floor(longestOverlap + 1e-6) },
    ];
    const score = reasons.reduce((sum, r) => sum + r.value * r.weight, 0) / reasons.reduce((sum, r) => sum + r.weight, 0);
    plans.push({
      aBar, bBar, score, reasons, tempo, key, anchorA, overlap: { startBar, endBar },
      downbeatsMeet: a.grid.beatsPerBar === b.grid.beatsPerBar,
    });
  }
  // Equal scores keep the order of the song, so the same input always gives the same list.
  return plans.sort((x, y) => y.score - x.score || x.aBar - y.aBar).slice(0, limit)
    .map(({ anchorA, ...plan }) => ({ ...plan, warp: warp(clockA, clockB, anchorA, anchorB, beatsOfA, b.grid.beats.length, a.grid.beats.length) }));
}

/**
 * The exact map from B's time to A's. Two steady songs need one speed, so one point. Otherwise there is a point at
 * every beat of either song, because each may change its tempo there.
 */
function warp(a: BeatClock, b: BeatClock, anchorA: number, anchorB: number, beatsOfA: number, beatsInB: number, beatsInA: number): WarpPoint[] {
  const onA = (beatB: number): number => anchorA + (beatB - anchorB) * beatsOfA;
  const beatsB = new Set([anchorB]);
  if (!b.steady) for (let i = 0; i < beatsInB; i++) beatsB.add(i);
  if (!a.steady) for (let i = 0; i < beatsInA; i++) beatsB.add(anchorB + (i - anchorA) / beatsOfA);
  const points = [...beatsB].sort((x, y) => x - y).map((beat) => ({ b: b.time(beat), a: a.time(onA(beat)) }));
  if (points.length === 1) return [{ ...points[0], ratio: b.period / (a.period * beatsOfA) }];
  return points.map((p, i) => {
    const [from, to] = i + 1 < points.length ? [p, points[i + 1]] : [points[i - 1], p];
    return { ...p, ratio: (to.b - from.b) / (to.a - from.a) };
  });
}

function pointFor(points: WarpPoint[], song: "a" | "b", time: number): WarpPoint {
  let low = 0, high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle][song] <= time) low = middle + 1; else high = middle;
  }
  return points[Math.max(0, low - 1)];
}

/** Time in A at which a moment of B is heard. */
export function timeInA(points: WarpPoint[], timeB: number): number {
  const p = pointFor(points, "b", timeB);
  return p.a + (timeB - p.b) / p.ratio;
}

/** Time in B that is heard at a moment of A. */
export function timeInB(points: WarpPoint[], timeA: number): number {
  const p = pointFor(points, "a", timeA);
  return p.b + (timeA - p.a) * p.ratio;
}
