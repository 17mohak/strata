/** Finds where two stacked songs get in each other's way, from their measured levels. */
import type { Analysis, Stem } from "../engine/types.ts";
import { timeInB } from "./align.ts";
import type { MixPlan } from "./align.ts";
import type { KeyRelation } from "./camelot.ts";
import { barBeat, beatClock, lowerBound } from "./clock.ts";
import type { BarLevels } from "./types.ts";

export type ClashKind = "vocals" | "bass" | "key";

export interface Clash {
  kind: ClashKind;
  startBar: number; endBar: number;          // bars of A, end not included
  start: number; end: number;                // seconds in A
  /**
   * 0..1, the mean over the bars. In each bar it is the quieter of the two clashing parts against the louder of the
   * two full mixes, as amplitude. A key clash is scaled by the share of notes the scales do not have in common.
   */
  severity: number;
  worst: { bar: number; severity: number };
  db: { a: number; b: number };              // mean level of each song's clashing part
  key?: KeyRelation;                         // for "key"
}

export interface ClashOptions {
  keyLock?: boolean;                         // default true. Off, B's pitch moves with its tempo.
}

const PITCHED: Stem[] = ["bass", "other", "vocals"];
const power = (db: number): number => 10 ** (db / 10);
const decibels = (p: number): number => 10 * Math.log10(p);

interface Part { on: boolean; power: number }
interface Bar { stems: Record<Stem, Part>; mix: number }

/** Averages a stretch of bars, given as positions like 3.5 to 4.5, weighting each bar by how much of it is covered. */
function listen(levels: BarLevels, from: number, to: number): Bar {
  const part = (stem?: Stem): Part => {
    let sum = 0, on = false;
    for (let bar = Math.max(0, Math.floor(from + 1e-6)); bar < Math.min(levels.bars, to - 1e-6); bar++) {
      const share = (Math.min(to, bar + 1) - Math.max(from, bar)) / (to - from);
      if (stem && !levels.on[stem][bar]) continue;
      on = true;
      sum += share * power((stem ? levels.db[stem] : levels.mix)[bar]);
    }
    return { on: on && sum > 0, power: sum };
  };
  return { stems: { drums: part("drums"), bass: part("bass"), other: part("other"), vocals: part("vocals") }, mix: part().power };
}

const together = (parts: Part[]): Part => ({ on: parts.some((p) => p.on), power: parts.reduce((sum, p) => sum + p.power, 0) });

export function findClashes(
  plan: MixPlan, a: Analysis, b: Analysis, levelsA: BarLevels, levelsB: BarLevels, { keyLock = true }: ClashOptions = {},
): Clash[] {
  const clockA = beatClock(a.grid), clockB = beatClock(b.grid);
  const key = keyLock ? plan.key.locked : plan.key.unlocked;
  // Two scales always share at least two of their seven notes, so five is as far apart as they get.
  const foreign = (7 - key.sharedNotes) / 5;

  /** Bar position in B, fractional, at the moment bar `bar` of A starts. */
  const barInB = (bar: number): number => {
    const beat = clockB.beat(timeInB(plan.warp, clockA.time(barBeat(a.grid, bar))));
    // Rounding noise must not push a downbeat into the bar before it.
    const i = lowerBound(b.grid.downbeats, beat + 1e-6) - 1;
    const start = barBeat(b.grid, i);
    return i + (beat - start) / (barBeat(b.grid, i + 1) - start);
  };

  const spans: Clash[] = [];
  const kinds: { kind: ClashKind; stems: Stem[]; scale: number; wanted: boolean }[] = [
    { kind: "vocals", stems: ["vocals"], scale: 1, wanted: true },
    { kind: "bass", stems: ["bass"], scale: 1, wanted: true },
    { kind: "key", stems: PITCHED, scale: foreign, wanted: key.relation === "far" },
  ];
  const { startBar, endBar } = plan.overlap;
  const bars = Array.from({ length: endBar - startBar }, (_, i) => startBar + i).map((bar) => ({
    bar, a: listen(levelsA, bar, bar + 1), b: listen(levelsB, barInB(bar), barInB(bar + 1)),
  }));

  for (const { kind, stems, scale, wanted } of kinds) {
    if (!wanted) continue;
    let open: { bar: number; severity: number; a: number; b: number }[] = [];
    const close = (): void => {
      if (open.length === 0) return;
      const mean = (of: (o: (typeof open)[number]) => number): number => open.reduce((sum, o) => sum + of(o), 0) / open.length;
      const worst = open.reduce((x, y) => (y.severity > x.severity + 1e-9 ? y : x));
      const from = open[0].bar, to = open[open.length - 1].bar + 1;
      spans.push({
        kind, startBar: from, endBar: to,
        start: clockA.time(barBeat(a.grid, from)), end: clockA.time(barBeat(a.grid, to)),
        severity: mean((o) => o.severity), worst: { bar: worst.bar, severity: worst.severity },
        db: { a: decibels(mean((o) => o.a)), b: decibels(mean((o) => o.b)) },
        ...(kind === "key" && { key }),
      });
      open = [];
    };
    for (const bar of bars) {
      const inA = together(stems.map((s) => bar.a.stems[s])), inB = together(stems.map((s) => bar.b.stems[s]));
      if (!inA.on || !inB.on) { close(); continue; }
      const severity = scale * Math.min(1, Math.sqrt(Math.min(inA.power, inB.power) / Math.max(bar.a.mix, bar.b.mix)));
      open.push({ bar: bar.bar, severity, a: inA.power, b: inB.power });
    }
    close();
  }
  return spans.sort((x, y) => x.startBar - y.startBar || y.severity - x.severity);
}
