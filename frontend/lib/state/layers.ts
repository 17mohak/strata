/**
 * Where a crate song's sound is, and one way to get it from any of those places: this device, the person's Google Drive, the
 * account. Nothing here touches the deck, so two songs can be fetched at once.
 */
import { STEMS, type Relief, type Stem } from "../engine/types.ts";
import { fetchDrive, inDrive } from "./drive.ts";
import { loadAudio } from "./library.ts";
import { fetchSound, sound, type Playing } from "./sound.ts";

type Pcm = [Int16Array, Int16Array];
export interface Way { place: string; fetch: (id: string, ctx: BaseAudioContext, on: Playing, signal: AbortSignal) => Promise<void> }

/** The ways to a song that is not on this device, best one first. `sure` is false when Drive did not answer, so there may be another. */
export async function waysTo(id: string): Promise<{ ways: Way[]; sure: boolean }> {
  const there = await inDrive(id), ways: Way[] = [];
  if (there) ways.push({ place: "your Google Drive", fetch: fetchDrive });
  if (id in sound.get().have) ways.push({ place: "your account", fetch: fetchSound });
  return { ways, sure: there !== null };
}
export const NO_DRIVE = "Google Drive does not answer. Try again in a moment.";

export interface Layers {
  layers: Record<Stem, Pcm>;
  /** the picture of the ground, when the song came from elsewhere; a song on this device has it in the crate */
  relief: Relief | null;
}
/** All four layers of a crate song, as the player takes them. Null when it is nowhere, and it throws when it could not be fetched. */
export async function loadLayers(id: string, ctx: BaseAudioContext, { progress = () => {}, signal = new AbortController().signal }: { progress?: (k: number) => void; signal?: AbortSignal } = {}): Promise<Layers | null> {
  const here = await loadAudio(id);
  if (here) return { layers: here, relief: null };
  const { ways, sure } = await waysTo(id);
  let problem: unknown = sure ? null : new Error(NO_DRIVE);
  for (const way of ways) {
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
