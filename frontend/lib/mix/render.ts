/**
 * The second song on the first one's clock: at its tempo, and moved to its key if need be. Every layer is worked out ahead of time.
 * Drums have no key, so they only follow the tempo. The same goes for every sudden start in the other layers, see shift.ts.
 */
import { STEMS } from "../engine/types.ts";
import { timeInB, type WarpPoint } from "./align.ts";
import { Faster, Notes, Parts, Vocoder, type Read } from "./shift.ts";
import { StemStretcher } from "./stretch.ts";

export interface Lay {
  warp: WarpPoint[];
  /** how far the pitch moves */
  semitones: number;
  /** layers whose pitch moves with it, in STEMS order. Drums never do, and a layer that is silent need not. */
  pitched: boolean[];
  rate: number;
}
/** Left and right of each layer, in STEMS order, as the deck stores them. */
export type Layers = [Int16Array, Int16Array][];

const BLOCK = 128, STEP = 1024, CHANNELS = STEMS.length * 2, DRUMS = STEMS.indexOf("drums"), BASS = STEMS.indexOf("bass");

/** One pass over the first song's clock, from `from` on. Both in frames. */
export class Pass {
  private at: number;
  private readonly steady: StemStretcher;
  private readonly moved: (Faster | null)[];
  private readonly inB: (frame: number) => number;
  private readonly l = new Float32Array(STEP);
  private readonly r = new Float32Array(STEP);

  /** `unit` turns stored numbers into sound. */
  constructor(pcm: Layers, { warp, semitones, pitched, rate }: Lay, from: number, unit: number) {
    this.at = from;
    this.inB = (frame) => timeInB(warp, frame / rate) * rate;
    const factor = 2 ** (semitones / 12), read = ([l, r]: Layers[number]): Read => (at, frames, left, right) => {
      const from = Math.min(frames, Math.max(0, -at)), to = Math.max(from, Math.min(frames, l.length - at));
      if (to - from < frames) left.fill(0, 0, frames), right.fill(0, 0, frames);
      for (let i = from; i < to; i++) {
        left[i] = l[at + i] * unit;
        right[i] = r[at + i] * unit;
      }
    };
    const still = pcm.map(read), where = (u: number) => this.inB(from + (u - Faster.EARLY) / factor);
    this.moved = pcm.map((_, k) => {
      if (!semitones || !pitched[k] || k === DRUMS) return null;
      if (k === BASS) {
        const bass = still[k];
        still[k] = (_, __, left, right) => void (left.fill(0), right.fill(0));
        return new Faster(new Notes(bass, where, rate), factor);
      }
      const parts = new Parts(still[k], where(0));
      still[k] = parts.struck;
      return new Faster(new Vocoder(parts.rings, where), factor);
    });
    // Attacks are read from the drums alone: in the full mix a loud bass or voice hides many hits.
    this.steady = new StemStretcher({ channels: CHANNELS, sampleRate: rate, onsetChannels: [2 * DRUMS, 2 * DRUMS + 1] });
    this.steady.source = (at, frames, into) => still.forEach((f, k) => f(at, frames, into[2 * k], into[2 * k + 1]));
    this.steady.seek(this.inB(from));
    this.steady.prepare();
  }

  /** The next STEP frames of every channel. */
  next(out: Float32Array[]) {
    const { steady, inB, l, r } = this;
    for (let i = 0; i < STEP; i += BLOCK) {
      // the speed that makes this block end exactly where the map says it should
      steady.process(out.map((x) => x.subarray(i, i + BLOCK)), BLOCK, (inB(this.at + i + BLOCK) - steady.position) / BLOCK);
    }
    this.moved.forEach((m, k) => {
      if (!m) return;
      m.next(STEP, l, r);
      const L = out[2 * k], R = out[2 * k + 1];
      for (let i = 0; i < STEP; i++) {
        L[i] += l[i];
        R[i] += r[i];
      }
    });
    this.at += STEP;
  }
}

/**
 * The whole stretch from `from` to `to`, beginning at `start`, where somebody waits for it, and then what lies before that. Gives a part at a
 * time. Where the end of the second pass meets the start of the first one, it is blended into it.
 */
export function* lay(pcm: Layers, how: Lay, from: number, start: number, to: number, unit = 1, part = 2 * how.rate): Generator<{ at: number; out: Float32Array[] }> {
  const size = Math.ceil(part / STEP) * STEP, blend = 2 * STEP;
  let head: Float32Array[] | null = null;
  for (const [a, b] of [[start, to], [from, start]]) {
    if (b <= a) continue;
    const pass = new Pass(pcm, how, a, unit), end = head ? Math.min(b + blend, to) : b;
    for (let at = a; at < end; at += size) {
      const n = Math.min(size, end - at), out = Array.from({ length: CHANNELS }, () => new Float32Array(Math.ceil(n / STEP) * STEP));
      for (let i = 0; i < n; i += STEP) pass.next(out.map((x) => x.subarray(i, i + STEP)));
      if (head) for (let i = Math.max(0, b - at); i < n; i++) {
        const k = (at + i - b) / blend;
        out.forEach((x, c) => (x[i] += ((head![c][at + i - b] ?? 0) - x[i]) * k));
      }
      if (a === start && at === a) head = out.map((x) => x.slice(0, blend));
      yield { at, out: out.map((x) => x.subarray(0, n)) };
    }
  }
}
