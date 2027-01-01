"use client";
import { useMemo, useRef, useState } from "react";
import { controls, deck, moments } from "@/lib/state/deck";
import { callIn, FURTHEST, nudge, reachable, rekey, stack, trimGuest } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { dryLine, padLabel, sectionName } from "@/lib/text";
import { Key } from "./Key";
import { useTick } from "./tick";

const LENGTHS = [0.5, 1, 2, 4, 8, 16];
const BANKS = [["moments", "MOMENTS"], ["loops", "LOOPS"], ["sections", "SECTIONS"]] as const;

interface Pad {
  top: string;
  sub: string;
  title: string;
  time?: number;
  strong?: boolean;
  lit?: boolean;
  /** the bar of the second song that it calls in */
  bar?: number;
  off?: boolean;
  act?: () => void;
}
const signed = (x: number, d = 0) => `${x > 0 ? "+" : x < 0 ? "-" : ""}${Math.abs(x).toFixed(d)}`;

/** The other side of the pads: the parts of the second song, each coming in with the next bar, and where, how high and how loud it is. */
function useBack(bank: string): Pad[] | null {
  const s = useStore(stack, (x) => (x.hand === "b" && x.guest ? x : null)), steady = useStore(deck, (x) => !!x.analysis?.grid.steady);
  return useMemo(() => {
    if (!s) return null;
    const { guest, marks, semitones, trim, sound } = s, a = guest!.analysis, on = (i: number) => marks?.sections[i]?.start;
    const part = (top: string, bar: number, what: string, time: number | undefined, strong: boolean): Pad => ({ top, sub: `BAR ${bar + 1}`, title: `${what} from bar ${bar + 1} of ${guest!.title}, with the next bar`, time, strong, bar, off: !reachable(bar), act: () => callIn(bar) });
    if (bank === "moments") {
      const at = moments(marks ?? a);
      return moments(a).map((e, i) => part(padLabel(e)[0], e.bar, padLabel(e)[0].toLowerCase(), at[i]?.time, e.kind === "drop"));
    }
    if (bank === "sections") return a.sections.map((x, i) => part(sectionName(x.label).toUpperCase(), x.bar, sectionName(x.label), on(i), x.label === "drop" || x.label === "chorus"));
    const move = (top: string, sub: string, title: string, beats: number): Pad => ({ top, sub, title: steady ? title : "The first song's tempo moves, so only whole parts can be moved", off: !steady || !sound, act: () => nudge(beats) });
    const bar = deck.get().analysis?.grid.beatsPerBar ?? 4, name = guest!.title;
    return [
      move("◂ BEAT", "EARLIER", `${name} one beat earlier`, -1), move("BEAT ▸", "LATER", `${name} one beat later`, 1),
      move("◂ BAR", "EARLIER", `${name} one bar earlier`, -bar), move("BAR ▸", "LATER", `${name} one bar later`, bar),
      { top: "KEY -", sub: `NOW ${signed(semitones)}`, title: `${name} a semitone lower`, off: !sound || semitones <= -FURTHEST, act: () => rekey(-1) },
      { top: "KEY +", sub: `NOW ${signed(semitones)}`, title: `${name} a semitone higher`, off: !sound || semitones >= FURTHEST, act: () => rekey(1) },
      { top: "SOFTER", sub: `${signed(trim, 1)} DB`, title: `${name} one decibel softer`, off: trim <= -12, act: () => trimGuest(trim - 1) },
      { top: "LOUDER", sub: `${signed(trim, 1)} DB`, title: `${name} one decibel louder`, off: trim >= 12, act: () => trimGuest(trim + 1) },
    ];
  }, [s, bank, steady]);
}

export function Pads() {
  const bank = useStore(deck, (s) => s.pads), analysis = useStore(deck, (s) => s.analysis), loop = useStore(deck, (s) => s.loop), phase = useStore(deck, (s) => s.phase);
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(-1);
  const live = phase === "open" || phase === "cracking" || phase === "solid";
  const back = useBack(bank), called = useStore(stack, (s) => s.next?.bar ?? null);

  const front: Pad[] = useMemo(() => {
    if (!analysis) return [];
    if (bank === "moments")
      return moments(analysis).map((e) => {
        const [top, sub] = padLabel(e);
        return { top, sub, title: dryLine(e), time: e.time, strong: e.kind === "drop", act: () => controls.seek(e.time) };
      });
    if (bank === "sections")
      return analysis.sections.map((s) => ({
        top: sectionName(s.label).toUpperCase(), sub: `BAR ${s.bar + 1}`, time: s.start, strong: s.label === "drop" || s.label === "chorus",
        title: `${sectionName(s.label)} from bar ${s.bar + 1}${s.confidence < 0.4 ? ". Low confidence" : ""}`, act: () => controls.seek(s.start),
      }));
    return [
      ...LENGTHS.map((n) => ({ top: n < 1 ? "1/2" : String(n), sub: n > 1 ? "BARS" : "BAR", title: `Loop ${n} bar${n === 1 ? "" : "s"} from here`, lit: loop?.bars === n, act: () => controls.loopHere(n) })),
      { top: "◂ MOVE", sub: "ONE LOOP", title: "Move the loop back by its own length", act: () => loop && controls.setLoop({ ...loop, bar: Math.max(0, loop.bar - loop.bars) }) },
      { top: "MOVE ▸", sub: "ONE LOOP", title: "Move the loop on by its own length", act: () => loop && controls.setLoop({ ...loop, bar: loop.bar + loop.bars }) },
    ];
  }, [analysis, bank, loop]);

  const pads = back ?? front, pages = Math.max(1, Math.ceil(pads.length / 8)), p = Math.min(page, pages - 1), shown = pads.slice(p * 8, p * 8 + 8);
  // light the pad of the moment we are in
  const was = useRef(-1);
  useTick(() => {
    if (bank === "loops") return;
    const t = controls.position + 0.05;
    let i = -1;
    pads.forEach((x, k) => {
      if (x.time !== undefined && x.time <= t) i = k;
    });
    if (i !== was.current) setNow((was.current = i));
  });

  return (
    <section className="pads" aria-label="Pads">
      <div className="banks" role="tablist" aria-label="Pad bank">
        {BANKS.map(([id, name]) => (
          <button key={id} type="button" role="tab" aria-selected={bank === id} onClick={() => {
            controls.sound("detent");
            setPage(0);
            deck.set({ pads: id });
          }}>
            <i className={`lamp ${bank === id ? "on" : ""}`} />{back && id === "loops" ? "MOVE" : name}
          </button>
        ))}
        {pages > 1 && <button type="button" className="page" aria-label={`Page ${p + 1} of ${pages}, next`} onClick={() => {
          controls.sound("detent");
          setPage((p + 1) % pages);
        }}>{p + 1}/{pages}</button>}
      </div>
      <div className="grid">
        {Array.from({ length: 8 }, (_, i) => {
          const x = shown[i], here = x && (x.lit ?? (bank !== "loops" && p * 8 + i === now));
          return (
            <Key key={i} size="pad" tone={here ? "amber" : "dim"} lit={!!here || (!!x?.strong && live)} className={x?.bar !== undefined && x.bar === called ? "called" : ""} disabled={!x || !live || x.off} title={x?.title} aria-label={x ? x.title : "Empty pad"} onClick={x?.act}>
              {x ? <><b>{x.top}</b><small>{x.sub}</small></> : null}
            </Key>
          );
        })}
      </div>
    </section>
  );
}
