import type { DeckState } from "./deck.ts";

export type NextKey = "SPLIT" | "SPLITTING" | "PICK A SONG";
/**
 * What a tray says while it has no layers to work with, and the key for it. The trays lie over the SPLIT key, so the next step has to be in them.
 * `why`: the tray adds what it needs the layers for.
 */
export function beforeSplit({ song, phase, analysis, work, ask }: Pick<DeckState, "song" | "phase" | "analysis" | "work" | "ask">): { text: string; why: boolean; key: NextKey | null } {
  if (song?.source === "link") return { text: "A shared link carries no sound, so there is nothing to split.", why: false, key: "PICK A SONG" };
  if (song && analysis) return { text: `Split ${song.title} first.`, why: true, key: phase === "solid" ? "SPLIT" : "SPLITTING" };
  if (work) return { text: `${work.text}${work.progress !== null ? ` ${Math.round(work.progress * 100)}%` : ""}.`, why: true, key: null };
  if (ask) return { text: "The display asks how to split this song.", why: false, key: null };
  return { text: "Split a song first.", why: true, key: "PICK A SONG" };
}
