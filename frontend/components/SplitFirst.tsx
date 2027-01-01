"use client";
import type { ReactNode } from "react";
import { controls, deck } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { beforeSplit } from "@/lib/state/unsplit";

/** Stands in for a tray that needs the layers of a song. `children`: what it needs them for. */
export function SplitFirst({ children }: { children: ReactNode }) {
  const { text, why, key } = beforeSplit(useStore(deck, (s) => s));
  return (
    <div className="hint">
      <p role="status">{text} {why && children}</p>
      {key && <button type="button" className="go" disabled={key === "SPLITTING"} onClick={() => {
        controls.sound("press");
        if (key === "SPLIT") controls.crack();
        else deck.set({ tab: "crate" });
      }}>{key}</button>}
    </div>
  );
}
