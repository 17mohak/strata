/**
 * What a person put right in a demo song, and where they set its cue. It stays on this device, and apart from the crate: whatever is in there
 * counts as the person's own song, so it is listed, synced to the account and sent to their Drive.
 */
import { correct, type Corrections } from "../engine/corrections.ts";
import type { BarLevels } from "../engine/events.ts";
import type { Analysis } from "../engine/types.ts";

export interface Edits {
  corrections: Corrections;
  cue: number;
}
const key = (id: string) => `strata/demo/${id}`;

export function demoEdits(id: string): Edits {
  let saved: Partial<Edits> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(key(id)) ?? "null") as Partial<Edits> | null;
  } catch {} // no storage, as in some private windows
  return { corrections: saved?.corrections ?? {}, cue: saved?.cue ?? 0 };
}
export function keepDemo(id: string, patch: Partial<Edits>) {
  const next = { ...demoEdits(id), ...patch };
  try {
    if (next.cue || Object.keys(next.corrections).length) localStorage.setItem(key(id), JSON.stringify(next));
    else localStorage.removeItem(key(id));
  } catch {} // it holds until the page is closed
}

/** A demo as the deck shows it: the engine's answer with the person's corrections on top. */
export const demoShown = (id: string, base: { analysis: Analysis; levels: BarLevels }) => correct(base, demoEdits(id).corrections);
