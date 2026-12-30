/** The deck's own sum without the deck: layers as they are stored, their levels and the moments they change, and the same last stage. */
import { Limiter } from "./limiter.ts";
import { HEADROOM } from "./protocol.ts";

export interface Scene {
  /** the frame at which these levels begin */
  at: number;
  /** one for each layer */
  levels: number[];
}
const BLOCK = 128;
/** how fast a level follows, a sample: about 2 ms, as on the deck */
const GLIDE = 0.012;

/** `scenes` in order, the first one at 0. The ends are faded, `fade` frames long. */
export function mixdown(layers: [Int16Array, Int16Array][], scenes: Scene[], rate: number, fade = 0): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const frames = layers[0][0].length, left = new Float32Array(frames), right = new Float32Array(frames), unit = HEADROOM / 32767;
  layers.forEach(([l, r], n) => {
    let g = scenes[0].levels[n];
    scenes.forEach(({ at, levels }, i) => {
      const goal = levels[n], end = Math.min(frames, scenes[i + 1]?.at ?? frames);
      if (g < 1e-5 && goal < 1e-5) return;
      for (let x = at; x < end; x++) {
        g += (goal - g) * GLIDE;
        left[x] += l[x] * g * unit;
        right[x] += r[x] * g * unit;
      }
    });
  });
  const limiter = new Limiter(BLOCK, rate), L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  // it gives every block back one block later
  for (let x = 0; x < frames + BLOCK; x += BLOCK) {
    L.fill(0);
    R.fill(0);
    if (x < frames) for (const [to, from] of [[L, left], [R, right]]) to.set(from.subarray(x, x + BLOCK));
    limiter.run(L, R, L, R);
    if (x) for (const [from, to] of [[L, left], [R, right]]) to.set(from.subarray(0, Math.min(BLOCK, frames - x + BLOCK)), x - BLOCK);
  }
  for (let i = 0; i < Math.min(fade, frames); i++) for (const x of [left, right]) {
    x[i] *= Math.min(1, i / (fade / 16));
    x[frames - 1 - i] *= i / fade;
  }
  return [left, right];
}
