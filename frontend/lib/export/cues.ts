import type { Analysis } from "../engine/types.ts";
import { sectionName } from "../text.ts";
import { barTime } from "./grid.ts";

export type CueKind = "drop" | "vocal" | "section";
export interface Cue {
  kind: CueKind;
  head: string;                    // "DROP 1"
  bar: number;                     // 0-based
  time: number;                    // seconds
}

export const barLabel = (bar: number): string => `BAR ${bar + 1}`;
export const cueName = (cue: Cue): string => `${cue.head} · ${barLabel(cue.bar)}`;

const byTime = (a: Cue, b: Cue): number => a.time - b.time;

/** Drops first, then vocal entries, each in time order. */
export function eventCues({ events }: Analysis): Cue[] {
  const pick = (from: "drop" | "vocal-in", kind: CueKind, head: string): Cue[] =>
    events.filter((e) => e.kind === from)
      .map((e, i) => ({ kind, head: `${head} ${e.index ?? i + 1}`, bar: e.bar, time: e.time }))
      .sort(byTime);
  return [...pick("drop", "drop", "DROP"), ...pick("vocal-in", "vocal", "VOCAL")];
}

/**
 * One cue per section, numbered when its name repeats. DROP is kept for the drops themselves, so a hot cue and a
 * memory cue on the same bar can never carry different numbers.
 * The time is that of the bar, not `section.start`: the engine starts the first section at 0, before bar 1 begins.
 */
export function sectionCues({ grid, sections }: Analysis): Cue[] {
  const seen = new Map<string, number>();
  return sections.map((s) => {
    const count = (seen.get(s.label) ?? 0) + 1;
    seen.set(s.label, count);
    const repeats = sections.filter((o) => o.label === s.label).length > 1;
    const head = sectionName(s.label).toUpperCase() + (repeats ? ` ${count}` : "");
    return { kind: "section", head, bar: s.bar, time: barTime(grid, s.bar) };
  });
}

export interface FrameMarker { frame: number; kind: CueKind; heads: string[]; bar: number }

/**
 * Sections, drops and vocal entries as markers on a frame grid. Cues that share a frame become one marker,
 * because an editor draws two markers on one frame on top of each other.
 */
export function frameMarkers(analysis: Analysis, frameOf: (seconds: number) => number): FrameMarker[] {
  const byFrame = new Map<number, FrameMarker>();
  for (const cue of [...eventCues(analysis), ...sectionCues(analysis)]) {
    const frame = frameOf(cue.time);
    const at = byFrame.get(frame);
    if (!at) byFrame.set(frame, { frame, kind: cue.kind, heads: [cue.head], bar: cue.bar });
    else if (!at.heads.includes(cue.head)) at.heads.push(cue.head);
  }
  return [...byFrame.values()].sort((a, b) => a.frame - b.frame);
}
