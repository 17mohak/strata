import type { Stem } from "../engine/types.ts";

export const COLOUR: Record<Stem, string> = { vocals: "#e9e4d6", other: "#35d49a", bass: "#ffc21c", drums: "#ff5a1f" };
/** the same four as light: what the lamps of the main screen burn with */
export const LAMP: Record<Stem, string> = { vocals: "#e4f6ee", other: "#2ff0b4", bass: "#ffc21c", drums: "#ff4d22" };
/** a song that is still whole */
export const TEAL = "#5ff5da";
export const AMBER = "#ff8a1f";
export const RED = "#ff3b30";
/** As the tubes stand from left to right, and the channel strips below them. */
export const LAYERS: Stem[] = ["vocals", "other", "bass", "drums"];
