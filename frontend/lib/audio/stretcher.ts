import { STEMS } from "../engine/types.ts";
import { StemStretcher } from "../mix/stretch.ts";

/** Channel order everywhere a song is stretched: left and right of each stem, in STEMS order. */
export const STRETCH_CHANNELS = STEMS.length * 2;
const drums = STEMS.indexOf("drums") * 2;

/**
 * The stretcher as the deck uses it. Attacks are read from the drums alone: in the full mix a loud bass or voice
 * hides many hits, and in a dense song they landed about 6 ms off.
 */
export const makeStretcher = (sampleRate: number) =>
  new StemStretcher({ channels: STRETCH_CHANNELS, sampleRate, onsetChannels: [drums, drums + 1] });
