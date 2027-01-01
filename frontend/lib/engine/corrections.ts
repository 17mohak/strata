/**
 * What a person changed. Stored apart from the analysis, so an improved engine can re-analyse a song and keep
 * the person's answers. Everything downstream (screens, pads, exports, the two-song view) reads the corrected song.
 */
import { barLevels, dropAt, findEvents, inOrder, type BarLevels } from "./events.ts";
import { camelot, keyName } from "./harmony.ts";
import { barTime, nearestBar } from "./metre.ts";
import { STEMS, type Analysis, type Grid, type Section, type SectionLabel, type SongEvent, type Stem } from "./types.ts";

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

/**
 * Where half the tempo is hung. Every other bar line goes, and those that the song's parts begin on should stay: so of the bar line nearest to
 * `time` and the one after it, the one that keeps more sections and drops where they are heard.
 */
export function halfAnchor({ grid, sections, events }: Analysis, time: number): number {
  const near = nearestBar(grid, time), starts = [...sections.slice(1), ...events.filter((e) => e.kind === "drop")], stay = starts.filter((x) => (x.bar - near) % 2 === 0).length;
  return barTime(grid, stay * 2 < starts.length ? near + 1 : near);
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

/** The same where there is no drawing data, as in a list of songs or in one whose sound is elsewhere: each new bar is as loud as the old bar in its middle. */
function carried(l: BarLevels, from: Grid, to: Grid): BarLevels {
  const bars = to.downbeats.length, old = Array.from({ length: bars }, (_, b) => {
    const middle = (barTime(to, b) + barTime(to, b + 1)) / 2, near = nearestBar(from, middle);
    return Math.max(0, Math.min(l.bars - 1, barTime(from, near) > middle ? near - 1 : near));
  });
  const db = {} as BarLevels["db"], on = {} as BarLevels["on"];
  for (const s of STEMS) [db[s], on[s]] = [Float32Array.from(old, (i) => l.db[s][i]), Uint8Array.from(old, (i) => l.on[s][i])];
  return { bars, db, mix: Float32Array.from(old, (i) => l.mix[i]), on };
}

/**
 * The moments of a song in the bars of another grid. A new grid does not change what is heard, so none is found and none is lost: each goes
 * with the section it opens (`along`, old bar to new), or to the bar nearest to it. Its silences are counted again, in the new bars.
 */
function rebar(events: SongEvent[], from: Grid, to: Grid, along: Map<number, number>): SongEvent[] {
  const long = (60 / to.bpm) * to.beatsPerBar, out = new Map<string, SongEvent>();
  for (const e of events) {
    const bar = Math.min(to.downbeats.length - 1, along.get(e.bar) ?? nearestBar(to, e.time)), { liftDb, ...gone } = e.facts;
    const facts: SongEvent["facts"] = liftDb === undefined ? {} : { liftDb };
    for (const [k, n] of Object.entries(gone)) {
      // whole bars only, with a quarter to spare for a tempo that moved. How long a breakdown lasts is counted from it on, all else up to it.
      const [a, b] = e.kind === "breakdown" ? [e.bar, e.bar + n] : [e.bar - n, e.bar], whole = Math.floor((barTime(from, b) - barTime(from, a)) / long + 0.25);
      if (whole) facts[k as keyof typeof gone] = whole;
    }
    // bars can be so long that two fall on one
    const id = e.kind.startsWith("stem") ? `${bar}${e.kind}${e.stems}` : `${bar}${e.kind}`, there = out.get(id);
    if (!there || there.confidence < e.confidence) out.set(id, { ...e, bar, time: barTime(to, bar), facts });
  }
  const seen: Partial<Record<SongEvent["kind"], number>> = {};
  return [...out.values()].sort(inOrder).map((e) => (e.index === undefined ? e : { ...e, index: (seen[e.kind] = (seen[e.kind] ?? 0) + 1) }));
}

export function correct(base: { analysis: Analysis; levels: BarLevels }, c: Corrections): { analysis: Analysis; levels: BarLevels } {
  const a = base.analysis;
  if (!c.grid && !c.key && !c.sections && !c.drops) return base;
  const grid = c.grid ? constantGrid(c.grid.bpm, c.grid.anchor, c.grid.beatsPerBar, a.duration) : a.grid;
  const drawn = STEMS.some((s) => a.relief.level[s].some((v) => v > 0)), levels = !c.grid ? base.levels : drawn ? levelsFor(a, grid) : carried(base.levels, a.grid, grid);

  const marks = c.sections ? c.sections.map((s) => ({ ...s, confidence: 1 })) : a.sections.map((s) => ({ time: s.start, label: s.label, confidence: s.confidence }));
  const barOf = (g: Grid, time: number) => (time < 0.5 ? 0 : nearestBar(g, time));
  const place = (g: Grid): Section[] => {
    const at = [...new Map(marks.map((m) => [barOf(g, m.time), m]))].sort((x, y) => x[0] - y[0]);
    return at.map(([bar, m], i) => ({
      bar, label: m.label, confidence: m.confidence,
      start: i === 0 ? 0 : barTime(g, bar),
      end: i + 1 < at.length ? barTime(g, at[i + 1][0]) : a.duration,
    }));
  };
  const sections = c.sections || c.grid ? place(grid) : a.sections;

  // the engine listens in its own bars, also for sections that were put right, and then what it heard moves to the new ones
  const heard = c.sections ? findEvents(base.levels, place(a.grid), a.grid) : a.events;
  let events = c.grid ? rebar(heard, a.grid, grid, new Map(marks.map((m) => [barOf(a.grid, m.time), barOf(grid, m.time)]))) : heard;
  if (c.drops) {
    const bars = [...new Set(c.drops.map((t) => nearestBar(grid, t)))].filter((b) => b < levels.bars).sort((x, y) => x - y);
    events = [...events.filter((e) => e.kind !== "drop"), ...bars.map((b, i) => ({ ...dropAt(levels, grid, b, 1), index: i + 1 }))].sort(inOrder);
  }
  const key = c.key
    ? { ...a.key, ...c.key, name: keyName(c.key.tonic, c.key.mode), camelot: camelot(c.key.tonic, c.key.mode), confidence: 1, runnerUp: { name: a.key.name, camelot: a.key.camelot } }
    : a.key;
  return { analysis: { ...a, grid, sections, events, key }, levels };
}
