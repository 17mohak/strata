import { useEffect } from "react";
import { LAYERS } from "@/lib/screen/palette";
import { controls, deck } from "@/lib/state/deck";
import { pressStrip, stack } from "@/lib/state/stack";

/** Every transport and mixer action from the keyboard. The list shown to people is KEYS below. */
export const KEYS: [string, string][] = [
  ["Space", "Play or pause"], ["C", "Cue"], ["← →", "One bar back or on (Shift: four)"], ["N  B", "Next or previous moment"],
  ["1 2 3 4", "Solo a layer (Shift: mute)"], ["L", "Loop four bars, or leave the loop"], ["[  ]", "Halve or double the loop"],
  ["X", "Split or close"], ["V", "Deck or close-up"], ["W", "Why it hits"], ["O", "Open a file"], ["D", "Drawer"],
];

export function useKeys(pick: () => void) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      const s = deck.get(), open = s.phase === "open";
      const digit = /^Digit([1-4])$/.exec(e.code);
      if (digit) {
        const stem = LAYERS[+digit[1] - 1];
        if (open) {
          controls.sound("press");
          if (stack.get().drop !== null) pressStrip(stem, e.shiftKey ? "mute" : "solo");
          else if (e.shiftKey) controls.mute(stem);
          else controls.solo(stem);
        }
        return e.preventDefault();
      }
      const step = e.shiftKey ? 4 : 1;
      const act: Record<string, () => void> = {
        " ": () => controls.toggle(), c: () => controls.cueKey(), arrowleft: () => controls.jumpBars(-step), arrowright: () => controls.jumpBars(step),
        n: () => controls.nextMoment(1), b: () => controls.nextMoment(-1),
        l: () => (s.loop ? controls.setLoop(null) : controls.loopHere(4)),
        "[": () => s.loop && s.loop.bars > 0.5 && controls.setLoop({ ...s.loop, bars: s.loop.bars / 2 }),
        "]": () => s.loop && s.loop.bars < 64 && controls.setLoop({ ...s.loop, bars: s.loop.bars * 2 }),
        x: () => (open ? controls.close() : controls.crack()),
        v: () => (controls.sound("toggle"), deck.set({ view: s.view === "deck" ? "section" : "deck" })),
        w: () => deck.set({ why: !s.why }), o: pick, d: () => deck.set({ drawer: !s.drawer }),
        escape: () => (s.drawer ? deck.set({ drawer: false }) : s.loop && controls.setLoop(null)),
      };
      const f = act[e.key.toLowerCase()];
      if (!f || (e.repeat && !e.key.startsWith("Arrow"))) return;
      // Space on a focused button should press that button, not the transport
      if (e.key === " " && el.closest("button,[role=tab]")) return;
      e.preventDefault();
      f();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [pick]);
}
