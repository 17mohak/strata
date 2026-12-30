/**
 * Where a crate song's sound is, and one way to get it from any of those places: this device, or the account. Nothing here touches the
 * deck, so two songs can be fetched at once. Another place to fetch from is one more line in `waysTo`.
 */
import { STEMS, type Relief, type Stem } from "../engine/types.ts";
import { loadAudio } from "./library.ts";
import { fetchSound, sound } from "./sound.ts";

type Pcm = [Int16Array, Int16Array];
export interface Way { place: string; fetch: typeof fetchSound }

/** The ways to a song that is not on this device, best one first. */
export async function waysTo(id: string): Promise<{ ways: Way[] }> {
  return { ways: id in sound.get().have ? [{ place: "your account", fetch: fetchSound }] : [] };
}

export interface Layers {
  layers: Record<Stem, Pcm>;
  /** the picture of the ground, when the song came from elsewhere; a song on this device has it in the crate */
  relief: Relief | null;
}
/** All four layers of a crate song, as the player takes them. Null when it is nowhere, and it throws when it could not be fetched. */
export async function loadLayers(id: string, ctx: BaseAudioContext, { progress = () => {}, signal = new AbortController().signal }: { progress?: (k: number) => void; signal?: AbortSignal } = {}): Promise<Layers | null> {
  const here = await loadAudio(id);
  if (here) return { layers: here, relief: null };
  let problem: unknown = null;
  for (const way of (await waysTo(id)).ways) {
    const layers = {} as Record<Stem, Pcm>;
    let relief: Relief | null = null;
    try {
      await way.fetch(id, ctx, { progress, start: (p) => { relief = p.relief; }, layer: (s, pcm) => { layers[s] = pcm; } }, signal);
      signal.throwIfAborted();
      if (STEMS.every((s) => layers[s])) return { layers, relief };
    } catch (e) {
      signal.throwIfAborted();
      problem = e;
    }
  }
  if (problem) throw problem;
  return null;
}
