/**
 * Demo songs. To swap in your own music, replace the folder in public/demos and this list; nothing
 * else refers to a demo by name. `node engine/node/demo.mts` prepares a folder from any audio file.
 */
import { toPcm } from "../audio/protocol.ts";
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Stem } from "../engine/types.ts";
import list from "../../public/demos/demos.json";

export interface Demo {
  id: string;
  title: string;
  artist: string;
  licence: string;
  licenceUrl: string;
  sourceUrl: string;
}
export const DEMOS: Demo[] = list;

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

export async function loadDemo(d: Demo, ctx: AudioContext, onProgress: (p: number) => void, signal: AbortSignal) {
  const base = `/demos/${d.id}`;
  const packed = await fetch(`${base}/analysis.json`, { signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`analysis ${r.status}`))));
  let done = 0;
  onProgress(0.1);
  const stems = {} as Record<Stem, [Int16Array, Int16Array]>;
  // one at a time: four decoded stems at once is several hundred megabytes of float audio
  for (const s of STEMS) {
    const r = await fetch(`${base}/${s}.ogg`, { signal });
    if (!r.ok) throw new Error(`${s} ${r.status}`);
    const b = await ctx.decodeAudioData(await r.arrayBuffer());
    stems[s] = [toPcm(b.getChannelData(0)), toPcm(b.getChannelData(1))];
    onProgress(0.1 + (0.9 * ++done) / STEMS.length);
  }
  return { ...unpackAnalysis(packed), stems };
}
