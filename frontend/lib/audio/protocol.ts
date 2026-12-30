/** Messages between the page and the audio thread, and the layout of the shared meter block. */

/** Slots 0-3 are the stems in STEMS order; slot 4 is the unsplit song; 5-8 are the stems of a second song laid on top. */
export const SLOTS = 9;
export const MIX = 4;
export const GUEST = 5;

export type ToDeck =
  | { type: "load"; frames: number }
  /** a second song may ring on after the first one ends */
  | { type: "extend"; frames: number }
  /** hear the second song so many frames later than it was laid, from frame `at` on, or at once */
  | { type: "shift"; frames: number; at: number | null }
  | { type: "clear"; slots: number[] }
  | { type: "audio"; slot: number; at: number; left: Int16Array; right: Int16Array; /** first frame and length of a slot that does not span the song */ room?: [number, number] }
  | { type: "play"; on: boolean }
  | { type: "seek"; frame: number }
  | { type: "loop"; range: [number, number] | null }
  | { type: "gain"; slot: number; value: number; ms?: number }
  /**
   * Play from `from` while the platter comes to a stop, taking `brake` frames; then start at `to` with the layers silent, and let each
   * in when the music reaches its frame. From there on it is ordinary playing.
   */
  | { type: "split"; from: number; to: number; brake: number; enter: { slot: number; at: number; value: number }[]; thud: number }
  /** let these levels change by themselves when the music reaches their frames; a seek or a new level for the slot settles it at once */
  | { type: "due"; enter: { slot: number; at: number; value: number }[] }
  | { type: "master"; value: number }
  | { type: "touch"; on: boolean }
  | { type: "turn"; rate: number }
  | { type: "meters"; buffer: SharedArrayBuffer }
  /** copy a stretch of a slot back to the page, for exports */
  | { type: "read"; id: number; slot: number; from: number; to: number }
  | { type: "unload" };

/** Float32 slots written by the audio thread. */
export const METER = {
  position: 0,
  rate: 1,
  playing: 2,
  /** wraps since load: lets the page tell a loop jump from a seek */
  wraps: 3,
  /** per slot: RMS left, RMS right, peak */
  stems: 4,
  size: 4 + 3 * SLOTS,
} as const;

export type FromDeck = { type: "meters"; data: Float32Array } | { type: "ended" } | { type: "audio"; id: number; left: Int16Array; right: Int16Array };

/** Stems can overshoot full scale even when the song does not, so int16 storage keeps 3.5 dB of headroom. */
export const HEADROOM = 1.5;
export const toPcm = (x: Float32Array, out: Int16Array = new Int16Array(x.length)): Int16Array => {
  const k = 32767 / HEADROOM;
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * k)));
  return out;
};
export const fromPcm = (x: Int16Array): Float32Array => {
  const out = new Float32Array(x.length), k = HEADROOM / 32767;
  for (let i = 0; i < x.length; i++) out[i] = x[i] * k;
  return out;
};
