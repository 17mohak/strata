/// <reference lib="webworker" />
/** Renders the second song at the first song's tempo, layer by layer, ahead of time. Pitch stays where it was. */
import { fromPcm, toPcm } from "../audio/protocol.ts";
import { makeStretcher, STRETCH_CHANNELS } from "../audio/stretcher.ts";
import { timeInB, type WarpPoint } from "../mix/align.ts";
import { STEMS } from "../engine/types.ts";

export interface StretchJob {
  job: number;
  /** STEMS order, left and right, as the deck stores them */
  pcm: [Int16Array, Int16Array][];
  warp: WarpPoint[];
  /** stretch of the first song's clock to fill, in frames */
  from: number;
  to: number;
  rate: number;
}
export type StretchNews =
  | { type: "part"; job: number; at: number; pcm: [Int16Array, Int16Array][]; done: number }
  | { type: "done"; job: number }
  | { type: "failed"; job: number; message: string };

declare const self: DedicatedWorkerGlobalScope;
const say = (m: StretchNews, transfer: Transferable[] = []) => self.postMessage(m, transfer);
const BLOCK = 128, PART = 44100 * 4;
let current = 0;

self.onmessage = async (e: MessageEvent<StretchJob>) => {
  const { job, pcm, warp, from, to, rate } = e.data;
  current = job;
  try {
    const src = pcm.flat().map(fromPcm), n = src[0].length, stretcher = makeStretcher(rate);
    stretcher.source = (at, frames, into) => {
      into.forEach((x, c) => {
        for (let i = 0; i < frames; i++) x[i] = src[c][at + i] ?? 0;
      });
    };
    const inB = (frame: number) => timeInB(warp, frame / rate) * rate;
    stretcher.seek(inB(from));
    stretcher.prepare();
    for (let at = from; at < to; at += PART) {
      if (job !== current) return;
      const len = Math.min(PART, to - at), padded = Math.ceil(len / BLOCK) * BLOCK;
      const out = Array.from({ length: STRETCH_CHANNELS }, () => new Float32Array(padded)), view = Array.from({ length: STRETCH_CHANNELS }, () => new Float32Array(BLOCK));
      for (let i = 0; i < padded; i += BLOCK) {
        // the speed that makes this block end exactly where the map says it should
        const ratio = Math.max(0.5, Math.min(2, (inB(at + i + BLOCK) - stretcher.position) / BLOCK));
        stretcher.process(view, BLOCK, ratio);
        view.forEach((v, c) => out[c].set(v, i));
      }
      const part = STEMS.map((_, k): [Int16Array, Int16Array] => [toPcm(out[2 * k].subarray(0, len)), toPcm(out[2 * k + 1].subarray(0, len))]);
      say({ type: "part", job, at, pcm: part, done: Math.min(1, (at + len - from) / (to - from)) }, part.flatMap(([l, r]) => [l.buffer, r.buffer]));
      await new Promise((r) => setTimeout(r)); // let a newer job through
      if (n === 0) break;
    }
    if (job === current) say({ type: "done", job });
  } catch (x) {
    say({ type: "failed", job, message: (x as Error).message });
  }
};
