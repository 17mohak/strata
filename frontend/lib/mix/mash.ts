/**
 * One singer over another song's beat. Finds the bars where a phrase of the singer and the strongest part of the beat begin together, and how
 * far the beat has to move to be in tune. The singer's song keeps its speed and its key, because a voice shows every change.
 */
import type { Analysis } from "../engine/types.ts";
import { planMix, timeInB, type MixPlan } from "./align.ts";
import { keyRelation, type KeyRelation } from "./camelot.ts";
import { barBeat, beatClock, lowerBound } from "./clock.ts";
import type { BarLevels } from "./types.ts";

export interface Side {
  analysis: Analysis;
  levels: BarLevels;
}
export interface Mash {
  /** the beat laid over the singer's song: its bar `bBar` drops on bar `aBar` */
  plan: MixPlan;
  /** how far the beat's pitch moves */
  semitones: number;
  key: KeyRelation;
  /** bars before the drop in which both songs still play in full */
  lead: number;
  /** of the 32 bars after the drop, those with the voice and the drums or bass of the other song */
  together: number;
  /** for putting beats in order: higher sits better */
  score: number;
}

const ROOT: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Steps above the root for every kind of chord the engine writes, see SHORT in engine/harmony.ts. */
const KIND: Record<string, number[]> = {
  "": [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], m6: [0, 3, 7, 9], "6": [0, 4, 7, 9], m7: [0, 3, 7, 10], mMaj7: [0, 3, 7, 11],
  maj7: [0, 4, 7, 11], "7": [0, 4, 7, 10], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], sus2: [0, 2, 7], sus4: [0, 5, 7],
};
/** Notes of a chord, 0 for C. None for N, where nothing sounds. */
export function notesOf(label: string): number[] {
  const m = /^([A-G])(#?)(.*)$/.exec(label), kind = m && KIND[m[3]];
  return kind ? kind.map((s) => (ROOT[m[1]] + (m[2] ? 1 : 0) + s) % 12) : [];
}

/** How much of a stretch of the song each of the twelve notes is in, as a direction. */
function notes({ chords }: Analysis, from: number, to: number): number[] {
  const v = Array<number>(12).fill(0);
  for (const c of chords) {
    const long = Math.min(to, c.end) - Math.max(from, c.start);
    if (long > 0) for (const n of notesOf(c.label)) v[n] += long;
  }
  const size = Math.hypot(...v) || 1;
  return v.map((x) => x / size);
}

const FURTHEST = 4;
/**
 * The key alone is one guess per song, and wrong for three songs in ten. So the chords that will sound together count too: how alike they are,
 * and how many notes the two scales share, as far as both keys are sure. A small move sounds better than a large one.
 */
export function bestShift(a: Analysis, b: Analysis, from = 0, to = a.duration, bFrom = 0, bTo = b.duration): number {
  const x = notes(a, from, to), y = notes(b, bFrom, bTo), sure = Math.min(a.key.confidence, b.key.confidence);
  let best = 0, most = -1;
  for (let s = -FURTHEST; s <= FURTHEST; s++) {
    const alike = x.reduce((sum, v, n) => sum + v * y[(n - s + 12) % 12], 0), v = alike + (sure * keyRelation(a.key, b.key, s).sharedNotes) / 7 - 0.04 * Math.abs(s);
    if (v > most + 1e-9 || (v > most - 1e-9 && Math.abs(s) < Math.abs(best))) [best, most] = [s, v];
  }
  return best;
}

const count = (on: ArrayLike<number>) => Array.from(on).reduce((n, x) => n + (x ? 1 : 0), 0);
/** Is there a voice for at least eight bars? */
export const sings = ({ levels }: Side) => count(levels.on.vocals) >= 8;

/** Bars where something begins: sections, entries of the voice, and every eighth bar after a section starts. */
function openings({ analysis: a, levels }: Side): number[] {
  const bars = new Set<number>(), last = levels.bars;
  a.sections.forEach((s, i) => {
    for (let b = s.bar; b < (a.sections[i + 1]?.bar ?? last); b += 8) bars.add(b);
  });
  for (const e of a.events) if (e.kind === "vocal-in" || e.kind === "drop") bars.add(e.bar);
  return [...bars].filter((b) => b < last).sort((x, y) => x - y);
}

const NEAR = 8, FAR = 32;
const strong = (s: Side, bar: number) => {
  const sec = s.analysis.sections.find((x) => x.bar === bar);
  return (sec ? 0.5 : 0) + (sec?.label === "drop" || sec?.label === "chorus" ? 0.3 : 0) + (s.analysis.events.some((e) => e.kind === "drop" && e.bar === bar) ? 0.4 : 0);
};

/** null when the first song has no voice, the second one no beat, or one of them is too short. */
export function planMash(voice: Side, beat: Side): Mash | null {
  const a = voice.analysis, b = beat.analysis;
  if (!sings(voice) || count(beat.levels.on.drums) + count(beat.levels.on.bass) < 8) return null;
  const clockA = beatClock(a.grid), clockB = beatClock(b.grid), bar = (60 / a.grid.bpm) * a.grid.beatsPerBar, lead = 2 * bar <= 4.2 ? 2 : 1;
  const sung = (i: number) => voice.levels.on.vocals[i] ?? 0, played = (i: number) => 0.6 * (beat.levels.on.drums[i] ?? 0) + 0.4 * (beat.levels.on.bass[i] ?? 0);
  let best: Mash | null = null;
  for (const bBar of openings(beat)) {
    if (!played(bBar)) continue;
    const all = planMix(a, b, { bBar, limit: a.grid.downbeats.length, minOverlapBars: 8 });
    for (const aBar of openings(voice)) {
      const plan = all.find((p) => p.aBar === aBar);
      if (!plan || aBar < lead) continue;
      /** bar of the beat that sounds during a bar of the voice */
      const under = (i: number) => lowerBound(b.grid.downbeats, clockB.beat(timeInB(plan.warp, clockA.time(barBeat(a.grid, i) + 0.5))) + 1e-6) - 1;
      const both = (i: number) => (i < voice.levels.bars ? sung(i) * played(under(i)) : 0), mean = (from: number, n: number) => Array.from({ length: n }, (_, i) => both(from + i)).reduce((x, y) => x + y, 0) / n;
      let covered = 0;
      for (let i = 0; i < voice.levels.bars; i++) covered += both(i);
      const met = plan.reasons.find((r) => r.kind === "boundaries")!.value;
      // before the drop both songs should be heard, or there is no clash to come out of
      const before = Math.min(1, played(under(aBar - 1)) + (beat.levels.on.vocals[under(aBar - 1)] ?? 0)) - 0.5;
      const score = 4 * mean(aBar, NEAR) + 2 * mean(aBar + NEAR, FAR - NEAR) + (1.5 * covered) / count(voice.levels.on.vocals) + strong(voice, aBar) + strong(beat, bBar) + 0.5 * met + 0.6 * before
        - (plan.downbeatsMeet ? 0 : 2) - 0.12 * Math.max(0, Math.abs(plan.tempo.percent) - 3);
      if (best && score <= best.score) continue;
      best = { plan, lead, score, semitones: 0, key: plan.key.locked, together: Array.from({ length: FAR }, (_, i) => both(aBar + i)).filter((x) => x > 0).length };
    }
  }
  if (!best) return null;
  const from = clockA.time(barBeat(a.grid, best.plan.aBar)), to = Math.min(a.duration, from + FAR * bar);
  best.semitones = bestShift(a, b, from, to, timeInB(best.plan.warp, from), timeInB(best.plan.warp, to));
  best.key = keyRelation(a.key, b.key, best.semitones);
  return best;
}
