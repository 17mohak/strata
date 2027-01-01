import type { Analysis } from "../engine/types.ts";
import { tempoMatches } from "../mix/align.ts";
import { keyRelation } from "../mix/camelot.ts";
import { beatClock } from "../mix/clock.ts";

/** A change of speed above this can be heard. Percent. */
export const STRETCHED = 6;

/** How a second song would lie over the first one. STACK moves its speed and leaves its key. */
export interface Over {
  percent: number;
  /** of the seven in each scale */
  notes: number;
  score: number;
}
export function over(a: Analysis, b: Analysis): Over {
  const { percent } = tempoMatches(beatClock(a.grid), beatClock(b.grid))[0], { sharedNotes: notes } = keyRelation(a.key, b.key);
  const far = Math.abs(percent);
  return { percent, notes, score: notes / 7 - 0.06 * Math.max(0, far - 3) - (far > STRETCHED ? 1 : 0) };
}
/** Best fit first, and whatever would sound stretched after all that would not. Songs that nothing is known about come last, in the order they had. */
export function byFit<T extends { analysis: Analysis | null }>(a: Analysis, songs: T[]): (T & { fit: Over | null })[] {
  return songs.map((s) => ({ ...s, fit: s.analysis && over(a, s.analysis) })).sort((x, y) => (y.fit?.score ?? -Infinity) - (x.fit?.score ?? -Infinity) || 0);
}
