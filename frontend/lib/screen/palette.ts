import type { Stem } from "../engine/types.ts";

export const COLOUR: Record<Stem, string> = { vocals: "#e9e4d6", other: "#35d49a", bass: "#ffc21c", drums: "#ff5a1f" };
export const AMBER = "#ff8a1f";
export const RED = "#ff3b30";
/** Top to bottom, as the layers sit in the ground and as the channel strips run left to right. */
export const LAYERS: Stem[] = ["vocals", "other", "bass", "drums"];
