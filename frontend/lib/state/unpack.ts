import type { BarLevels } from "../engine/events.ts";
import type { Analysis } from "../engine/types.ts";

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Analysis files carry their arrays as base64 bytes; this turns them back into typed arrays. */
export function unpackAnalysis(j: { analysis: Analysis; levels: BarLevels }): { analysis: Analysis; levels: BarLevels } {
  const { analysis: a, levels: l } = j as unknown as { analysis: Record<string, unknown> & { relief: Record<string, unknown> }; levels: Record<string, unknown> };
  const each = <T>(o: unknown, f: (s: string) => T) => Object.fromEntries(Object.entries(o as Record<string, string>).map(([k, v]) => [k, f(v)]));
  const bytes = (s: string) => b64(s), unit = (s: string) => Float32Array.from(b64(s), (v) => v / 255), db = (s: string) => Float32Array.from(b64(s), (v) => v / 2 - 60);
  return {
    analysis: { ...a, relief: { ...a.relief, level: each(a.relief.level, unit), bandLevel: each(a.relief.bandLevel, bytes) } } as unknown as Analysis,
    levels: { ...l, db: each(l.db, db), mix: db(l.mix as string), on: each(l.on, bytes) } as unknown as BarLevels,
  };
}
