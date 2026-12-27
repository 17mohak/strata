import type { Stem } from "../engine/types.ts";

export interface BarLevels {
  bars: number;
  db: Record<Stem, Float32Array>;  // level per bar, dB
  mix: Float32Array;               // whole mix per bar, dB
  on: Record<Stem, Uint8Array>;    // 1 when the stem is audibly playing in that bar
}
