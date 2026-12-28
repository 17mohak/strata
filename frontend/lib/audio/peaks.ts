/** How far the sound swings, 147 times a second, for drawing it close up. Taken from the samples as they pass on their way to the audio thread. */
import { SAMPLE_RATE } from "../engine/types.ts";

export const PEAK = 300; // samples per value
export const PEAK_RATE = SAMPLE_RATE / PEAK;
const STEP = 4; // looking at every fourth sample finds the same shape in a quarter of the time

export class Peaks {
  private slots: (Uint8Array | null)[] = [];
  private tops: number[] = [];

  clear(slots?: number[]) {
    if (!slots) this.slots = [];
    else for (const s of slots) this.slots[s] = null;
    this.tops = this.tops.map((t, k) => (!slots || slots.includes(k) ? 0 : t));
  }

  /** `at` is the first sample's place on the deck's clock */
  add(slot: number, at: number, left: Int16Array, right: Int16Array) {
    const first = Math.floor(at / PEAK), last = Math.ceil((at + left.length) / PEAK);
    let p = this.slots[slot], top = this.tops[slot] ?? 0;
    if (!p || p.length < last) {
      const grown = new Uint8Array(Math.max(last, Math.ceil((p?.length ?? 0) * 1.5)));
      if (p) grown.set(p);
      this.slots[slot] = p = grown;
    }
    for (let k = first; k < last; k++) {
      let m = 0;
      for (let i = Math.max(0, k * PEAK - at), to = Math.min(left.length, (k + 1) * PEAK - at); i < to; i += STEP) {
        const l = left[i] < 0 ? -left[i] : left[i], r = right[i] < 0 ? -right[i] : right[i];
        if (l > m) m = l;
        if (r > m) m = r;
      }
      const v = Math.min(255, Math.ceil(m / 128)); // rounded up, so that silence alone is zero
      if (v > p[k]) p[k] = v; // a value can straddle two pieces
      if (v > top) top = v;
    }
    this.tops[slot] = top;
  }

  of(slot: number): Uint8Array | null {
    return this.slots[slot] ?? null;
  }
  top(slot: number): number {
    return this.tops[slot] ?? 0;
  }
}
