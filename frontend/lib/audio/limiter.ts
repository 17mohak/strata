/**
 * The last stage before the speakers. Loud masters peak above full scale (+1 to +2 dB is common). Bending those peaks one by one is
 * heard as tearing, so this turns the volume down smoothly instead: it hears each block before it plays it, is down in time for the
 * peak, and comes back slowly. The shape of the wave is never touched. It delays the sound by one block, 3 ms.
 */
export const CEILING = 0.98;

export class Limiter {
  private readonly heldL: Float32Array;
  private readonly heldR: Float32Array;
  /** what the held block allows, and the gain at its first sample */
  private room = 1;
  private gain = 1;
  private readonly back: number;

  constructor(block: number, sampleRate: number, releaseMs = 160) {
    this.heldL = new Float32Array(block);
    this.heldR = new Float32Array(block);
    this.back = 1 - Math.exp(-block / ((releaseMs / 1000) * sampleRate));
  }

  /** Takes a block in and gives the previous one out. `inL` may be the same array as `outL`. */
  run(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array) {
    const { heldL, heldR } = this, n = heldL.length;
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(inL[i]), Math.abs(inR[i]));
    const next = peak > CEILING ? CEILING / peak : 1;
    // both ends of the ramp are within what this block allows, so everything between them is too
    const to = Math.min(this.room, next, this.gain + (1 - this.gain) * this.back), step = (to - this.gain) / n;
    let g = this.gain;
    for (let i = 0; i < n; i++, g += step) {
      const l = inL[i], r = inR[i];
      outL[i] = heldL[i] * g;
      outR[i] = heldR[i] * g;
      heldL[i] = l;
      heldR[i] = r;
    }
    this.gain = to;
    this.room = next;
  }
}
