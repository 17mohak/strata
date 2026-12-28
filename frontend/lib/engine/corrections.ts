/**
 * What a person changed. Stored apart from the analysis, so an improved engine can re-analyse a song and keep
 * the person's answers. Everything downstream (screens, pads, exports, the two-song view) reads the corrected song.
 */
import { barLevels, dropAt, findEvents, type BarLevels } from "./events.ts";
import { camelot, keyName } from "./harmony.ts";
import { barTime, nearestBar } from "./metre.ts";
import { STEMS, type Analysis, type Grid, type Section, type SectionLabel, type Stem } from "./types.ts";

export interface Corrections {
  /** one tempo for the whole song, with one downbeat to hang it on */
  grid?: { bpm: number; anchor: number; beatsPerBar: number };
  key?: { tonic: number; mode: "major" | "minor" };
  /** seconds, not bars: a corrected grid must not move a boundary the person placed */
  sections?: { time: number; label: SectionLabel }[];
  drops?: number[];
}

export const LABELS: SectionLabel[] = ["intro", "verse", "build", "drop", "breakdown", "chorus", "bridge", "inst", "solo", "outro"];

export const MIN_BPM = 40, MAX_BPM = 240;
/** HALF and DOUBLE: null when the result is out of range, since the nearest tempo in range would be neither. */
export function scaledTempo(bpm: number, times: number): number | null {
  const out = bpm * times;
  return out >= MIN_BPM && out <= MAX_BPM ? out : null;
}

export function constantGrid(bpm: number, anchor: number, beatsPerBar: number, duration: number): Grid {
  const period = 60 / bpm, beats: number[] = [], downbeats: number[] = [];
  const first = Math.ceil((-anchor - 0.02) / period), last = Math.ceil((duration - anchor) / period - 1e-6) - 1; // a beat on the last instant is not a beat
  for (let i = first; i <= last; i++) {
    if (((i % beatsPerBar) + beatsPerBar) % beatsPerBar === 0) downbeats.push(beats.length);
    beats.push(Math.max(0, anchor + i * period));
  }
  return { beats, downbeats, beatsPerBar, bpm: Math.round(bpm * 1e4) / 1e4, steady: true, confidence: 1 };
}

/** Bar levels from the drawing data, so a new grid can be measured without the audio. */
export function levelsFor(a: Analysis, grid: Grid): BarLevels {
  const energy = Object.fromEntries(STEMS.map((s) => [s, a.relief.level[s].map((v) => v * v)])) as Record<Stem, Float32Array>;
  return barLevels(energy, grid, a.duration, a.relief.rate);
}

export function correct(base: { analysis: Analysis; levels: BarLevels }, c: Corrections): { analysis: Analysis; levels: BarLevels } {
  const a = base.analysis;
  if (!c.grid && !c.key && !c.sections && !c.drops) return base;
  const grid = c.grid ? constantGrid(c.grid.bpm, c.grid.anchor, c.grid.beatsPerBar, a.duration) : a.grid;
  const levels = c.grid ? levelsFor(a, grid) : base.levels;

  const place = (marks: { time: number; label: SectionLabel; confidence: number }[]): Section[] => {
    const byBar = new Map<number, { label: SectionLabel; confidence: number }>();
    for (const m of marks) byBar.set(m.time < 0.5 ? 0 : nearestBar(grid, m.time), m);
    const at = [...byBar].sort((x, y) => x[0] - y[0]);
    return at.map(([bar, m], i) => ({
      bar, label: m.label, confidence: m.confidence,
      start: i === 0 ? 0 : barTime(grid, bar),
      end: i + 1 < at.length ? barTime(grid, at[i + 1][0]) : a.duration,
    }));
  };
  const sections = c.sections
    ? place(c.sections.map((s) => ({ ...s, confidence: 1 })))
    : c.grid
      ? place(a.sections.map((s) => ({ time: s.start, label: s.label, confidence: s.confidence })))
      : a.sections;

  let events = c.grid || c.sections || c.drops ? findEvents(levels, sections, grid) : a.events;
  if (c.drops) {
    const bars = [...new Set(c.drops.map((t) => nearestBar(grid, t)))].filter((b) => b < levels.bars).sort((x, y) => x - y);
    events = [...events.filter((e) => e.kind !== "drop"), ...bars.map((b, i) => ({ ...dropAt(levels, grid, b, 1), index: i + 1 }))].sort((x, y) => x.time - y.time);
  }
  const key = c.key
    ? { ...a.key, ...c.key, name: keyName(c.key.tonic, c.key.mode), camelot: camelot(c.key.tonic, c.key.mode), confidence: 1, runnerUp: { name: a.key.name, camelot: a.key.camelot } }
    : a.key;
  return { analysis: { ...a, grid, sections, events, key }, levels };
}
