/**
 * Demo songs. To swap in your own music, replace the folder in public/demos and this list; nothing
 * else refers to a demo by name. `node engine/node/demo.mts` prepares a folder from any audio file.
 */
import { decode } from "../audio/decode.ts";
import { toPcm } from "../audio/protocol.ts";
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Stem } from "../engine/types.ts";
import list from "../../public/demos/demos.json";
import { demoShown } from "./edits.ts";
import { unpackAnalysis } from "./unpack.ts";

export interface Demo {
  id: string;
  title: string;
  artist: string;
  licence: string;
  licenceUrl: string;
  sourceUrl: string;
}
export const DEMOS: Demo[] = list;
/** What the mashup opens with: a voice, and a beat that is as fast. */
export const PAIR = { voice: "097037", beat: "144631" };

/** The analysis first, which is small and is all the picture needs. As the engine heard it: what the person put right is in edits.ts. */
export async function loadAnalysis(d: Demo, signal: AbortSignal) {
  const r = await fetch(`/demos/${d.id}/analysis.json`, { signal });
  if (!r.ok) throw new Error(`analysis ${r.status}`);
  return unpackAnalysis(await r.json());
}

/** Every demo as the deck would show it, without its picture, a hundredth of the size: enough to tell which songs go together. Written by scripts/prepare.mjs. */
export async function loadLight(): Promise<Record<string, { analysis: Analysis; levels: BarLevels }>> {
  const r = await fetch("/demos/light.json");
  if (!r.ok) throw new Error(`demos ${r.status}`);
  return Object.fromEntries(Object.entries(await r.json() as Record<string, Parameters<typeof unpackAnalysis>[0]>).map(([id, j]) => [id, demoShown(id, unpackAnalysis(j))]));
}

/** The four layers. All at once: a browser decodes each on its own thread, and one after another took far longer. `sparing` does take them one after another, which needs a quarter of the memory. */
export async function loadLayers(d: Demo, ctx: AudioContext, onLayer: (s: Stem, pcm: [Int16Array, Int16Array], done: number) => void, signal: AbortSignal, sparing = false) {
  let done = 0;
  const get = async (s: Stem) => {
    const r = await fetch(`/demos/${d.id}/${s}.ogg`, { signal });
    if (!r.ok) throw new Error(`${s} ${r.status}`);
    const [left, right] = await decode(ctx, await r.arrayBuffer());
    if (!signal.aborted) onLayer(s, [toPcm(left), toPcm(right)], ++done / STEMS.length);
  };
  if (sparing) for (const s of STEMS) await get(s);
  else await Promise.all(STEMS.map(get));
}
