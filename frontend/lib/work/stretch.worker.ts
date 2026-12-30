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
      /** put the song down afterwards, for devices with little memory; first keep it on this device under this name */
      after?: { drop: boolean; keep: string | null };
    }
  | { type: "forget" };
export type StretchNews =
  | { type: "part"; job: number; at: number; pcm: Layers; done: number }
  | { type: "done"; job: number }
  /** the song is on this device now */
  | { type: "kept"; id: string }
  | { type: "failed"; job: number; message: string };

declare const self: DedicatedWorkerGlobalScope;
const say = (m: StretchNews, transfer: Transferable[] = []) => self.postMessage(m, transfer);
let current = 0, song: Layers | null = null;

self.onmessage = async ({ data: m }: MessageEvent<ToStretch>) => {
  if (m.type === "song") return void (song = m.pcm);
  if (m.type === "forget") return void ([song, current] = [null, 0]);
  const { job, how, from, start, to, after } = m, pcm = song;
  current = job;
  if (!pcm) return;
  try {
    let done = 0;
    for (const { at, out } of lay(pcm, how, from, start, to, HEADROOM / 32767)) {
      const part = STEMS.map((_, k): Layers[number] => [toPcm(out[2 * k]), toPcm(out[2 * k + 1])]);
      done += out[0].length;
      say({ type: "part", job, at, pcm: part, done: Math.min(1, done / (to - from)) }, part.flatMap(([l, r]) => [l.buffer, r.buffer]));
      await new Promise((r) => setTimeout(r)); // let a newer job through
      if (job !== current) return;
    }
    say({ type: "done", job });
    if (after?.keep && (await saveAudio(after.keep, (k) => Promise.resolve(pcm[k])))) say({ type: "kept", id: after.keep });
    if (after?.drop && job === current) song = null;
  } catch (x) {
    say({ type: "failed", job, message: (x as Error).message });
  }
};
