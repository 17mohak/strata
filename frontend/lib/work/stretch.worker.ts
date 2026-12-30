/// <reference lib="webworker" />
/** Renders the second song on the first song's clock, layer by layer, ahead of time: its tempo, and its key if that was asked for. */
import { HEADROOM, toPcm } from "../audio/protocol.ts";
import { STEMS } from "../engine/types.ts";
import { lay, type Lay, type Layers } from "../mix/render.ts";
import { saveAudio } from "../state/library.ts";

export type ToStretch =
  /** The song to work on. It moves over here, so there is only one of it. */
  | { type: "song"; pcm: Layers }
  | {
      type: "lay"; job: number; how: Lay;
      /** stretch of the first song's clock to fill, in frames, and where to begin */
      from: number; start: number; to: number;
      /** memory shared with the deck for all of that stretch, where the browser has such a thing */
      into: Layers | null;
      /** put the song down afterwards, for devices with little memory; first keep it on this device under this name */
      after?: { drop: boolean; keep: string | null };
    }
  | { type: "forget" };
export type StretchNews =
  /** `pcm` is null when it was written to where the deck reads it */
  | { type: "part"; job: number; at: number; frames: number; pcm: Layers | null; done: number }
  | { type: "done"; job: number }
  /** nothing left to do here, and nothing kept */
  | { type: "empty"; job: number }
  /** the song is on this device now */
  | { type: "kept"; id: string }
  | { type: "failed"; job: number; message: string };

declare const self: DedicatedWorkerGlobalScope;
const say = (m: StretchNews, transfer: Transferable[] = []) => self.postMessage(m, transfer);
let current = 0, song: Layers | null = null;

self.onmessage = async ({ data: m }: MessageEvent<ToStretch>) => {
  if (m.type === "song") return void (song = m.pcm);
  if (m.type === "forget") return void ([song, current] = [null, 0]);
  const { job, how, from, start, to, into, after } = m, pcm = song;
  current = job;
  if (!pcm) return;
  try {
    let done = 0;
    for (const { at, out } of lay(pcm, how, from, start, to, HEADROOM / 32767)) {
      const frames = out[0].length, side = (k: number, c: number) => toPcm(out[2 * k + c], into?.[k][c].subarray(at - from, at - from + frames));
      const part = STEMS.map((_, k): Layers[number] => [side(k, 0), side(k, 1)]);
      done += frames;
      const news = { type: "part", job, at, frames, done: Math.min(1, done / (to - from)) } as const;
      if (into) say({ ...news, pcm: null });
      else say({ ...news, pcm: part }, part.flatMap(([l, r]) => [l.buffer, r.buffer]));
      await new Promise((r) => setTimeout(r)); // let a newer job through
      if (job !== current) return;
    }
    say({ type: "done", job });
    if (after?.keep && (await saveAudio(after.keep, (k) => Promise.resolve(pcm[k])))) say({ type: "kept", id: after.keep });
    if (after?.drop && job === current) {
      song = null;
      say({ type: "empty", job });
    }
  } catch (x) {
    say({ type: "failed", job, message: (x as Error).message });
  }
};
