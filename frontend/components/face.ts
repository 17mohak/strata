import { deck } from "@/lib/state/deck";
import { stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";

const signed = (x: number) => `${x > 0 ? "+" : "-"}${Math.abs(x)}`;

/** The song the deck is turned to, for the displays that name it. Tempo and key of the second one are those it is heard in. */
export function useFace() {
  const song = useStore(deck, (s) => s.song), a = useStore(deck, (s) => s.analysis), both = useStore(stack, (s) => (s.hand === "b" && s.guest ? s : null));
  if (both) {
    const { guest, marks, plans, at, semitones } = both, own = guest!.analysis.key;
    return { back: true, title: guest!.title, artist: guest!.artist, bpm: marks?.grid.bpm ?? null, steady: true, key: plans[at].key.locked.b, sure: own.confidence >= 0.5, keyName: semitones ? signed(semitones) : own.name, hint: `${own.name}, moved by ${semitones}` };
  }
  const k = a?.key;
  return { back: false, title: song?.title ?? null, artist: song?.artist ?? "", bpm: a?.grid.bpm ?? null, steady: !!a?.grid.steady, key: k?.camelot ?? null, sure: !!k && k.confidence >= 0.5, keyName: k?.name ?? "KEY", hint: k && `${k.name}. ${k.confidence >= 0.5 ? "" : "Low confidence. "}Next best: ${k.runnerUp.name}, ${k.runnerUp.camelot}` };
}
/** What the other side of the deck is called. */
export function useOther() {
  const hand = useStore(stack, (s) => (s.guest ? s.hand : null)), mashed = useStore(stack, (s) => s.drop !== null);
  return hand && (mashed ? (hand === "a" ? "BEAT" : "VOICE") : hand === "a" ? "SONG 2" : "SONG 1");
}
