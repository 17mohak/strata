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
      /** it was laid there before, in another key, and may be playing: ask where, and go over into the new key just ahead of that */
      over: boolean;
      /** put the song down afterwards, for devices with little memory; first keep it on this device under this name */
      after?: { drop: boolean; keep: string | null };
    }
  /** the answer to `where`: the frame from which on nothing was heard yet */
  | { type: "here"; at: number }
  | { type: "forget" };
export type StretchNews =
  /** `pcm` is null when it was written to where the deck reads it */
  | { type: "part"; job: number; at: number; frames: number; pcm: Layers | null; done: number }
  | { type: "where"; job: number }
  | { type: "done"; job: number }
  /** nothing left to do here, and nothing kept */
  | { type: "empty"; job: number }
  /** the song is on this device now */
  | { type: "kept"; id: string }
  | { type: "failed"; job: number; message: string };

declare const self: DedicatedWorkerGlobalScope;
const say = (m: StretchNews, transfer: Transferable[] = []) => self.postMessage(m, transfer);
const SEAM = 441;
let current = 0, song: Layers | null = null, answer: ((at: number) => void) | null = null;

self.onmessage = async ({ data: m }: MessageEvent<ToStretch>) => {
  if (m.type === "song") return void (song = m.pcm);
  answer?.(m.type === "here" ? m.at : 0); // whoever still waits for it finds out that there is a newer job
  answer = null;
  if (m.type === "here") return;
  if (m.type === "forget") return void ([song, current] = [null, 0]);
  const { job, how, from, start, to, into, over, after } = m, pcm = song;
  current = job;
  if (!pcm) return;
  try {
    let done = 0, playing = over && !!into, rest: (() => void) | null = null;
    for (const { at, out } of lay(pcm, how, from, start, to, HEADROOM / 32767)) {
      const frames = out[0].length, there = (k: number, c: number) => into?.[k][c].subarray(at - from, at - from + frames);
      const each = (f: (k: number, c: number) => Int16Array) => STEMS.map((_, k): Layers[number] => [f(k, 0), f(k, 1)]);
      let part: Layers;
      if (at < start && rest) {
        rest(); // the music is long past it, and what comes now is blended into its beginning
        rest = null;
      }
      if (playing && at >= start) {
        part = each((k, c) => toPcm(out[2 * k + c]));
        const here = new Promise<number>((ok) => (answer = ok));
        say({ type: "where", job });
        const cut = Math.max(0, (await here) - at), whole = () => part.forEach((l, k) => l.forEach((x, c) => there(k, c)!.set(x)));
        if (job !== current) return;
        if (cut + SEAM > frames) whole(); // the music is past all of it
        else {
          part.forEach((l, k) => l.forEach((x, c) => {
            const old = there(k, c)!;
            for (let i = 0; i < SEAM; i++) old[cut + i] += ((x[cut + i] - old[cut + i]) * i) / SEAM;
            old.set(x.subarray(cut + SEAM), cut + SEAM);
          }));
          playing = false;
          rest = whole;
        }
      } else part = each((k, c) => toPcm(out[2 * k + c], there(k, c)));
      done += frames;
      const news = { type: "part", job, at, frames, done: Math.min(1, done / (to - from)) } as const;
      if (into) say({ ...news, pcm: null });
      else say({ ...news, pcm: part }, part.flatMap(([l, r]) => [l.buffer, r.buffer]));
      await new Promise((r) => setTimeout(r)); // let a newer job through
      if (job !== current) return;
    }
    rest?.();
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
