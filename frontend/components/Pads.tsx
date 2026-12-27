"use client";
import { useMemo, useRef, useState } from "react";
import { controls, deck, moments } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { dryLine, padLabel } from "@/lib/text";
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
  act?: () => void;
}

export function Pads() {
  const bank = useStore(deck, (s) => s.pads), analysis = useStore(deck, (s) => s.analysis), loop = useStore(deck, (s) => s.loop), phase = useStore(deck, (s) => s.phase);
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(-1);
  const live = phase === "open" || phase === "cracking" || phase === "solid";

  const pads: Pad[] = useMemo(() => {
    if (!analysis) return [];
    if (bank === "moments")
      return moments(analysis).map((e) => {
        const [top, sub] = padLabel(e);
        return { top, sub, title: dryLine(e), time: e.time, strong: e.kind === "drop", act: () => controls.seek(e.time) };
      });
    if (bank === "sections")
      return analysis.sections.map((s) => ({
        top: s.label.toUpperCase(), sub: `BAR ${s.bar + 1}`, time: s.start, strong: s.label === "drop" || s.label === "chorus",
        title: `${s.label} from bar ${s.bar + 1}${s.confidence < 0.4 ? ". Low confidence" : ""}`, act: () => controls.seek(s.start),
      }));
    return [
      ...LENGTHS.map((n) => ({ top: n < 1 ? "1/2" : String(n), sub: n > 1 ? "BARS" : "BAR", title: `Loop ${n} bar${n === 1 ? "" : "s"} from here`, lit: loop?.bars === n, act: () => controls.loopHere(n) })),
      { top: "◂ MOVE", sub: "ONE LOOP", title: "Move the loop back by its own length", act: () => loop && controls.setLoop({ ...loop, bar: Math.max(0, loop.bar - loop.bars) }) },
      { top: "MOVE ▸", sub: "ONE LOOP", title: "Move the loop on by its own length", act: () => loop && controls.setLoop({ ...loop, bar: loop.bar + loop.bars }) },
    ];
  }, [analysis, bank, loop]);

  const pages = Math.max(1, Math.ceil(pads.length / 8)), p = Math.min(page, pages - 1), shown = pads.slice(p * 8, p * 8 + 8);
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
            <i className={`lamp ${bank === id ? "on" : ""}`} />{name}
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
            <Key key={i} size="pad" tone={here ? "amber" : "dim"} lit={!!here || (!!x?.strong && live)} disabled={!x || !live} title={x?.title} aria-label={x ? x.title : "Empty pad"} onClick={x?.act}>
              {x ? <><b>{x.top}</b><small>{x.sub}</small></> : null}
            </Key>
          );
        })}
      </div>
    </section>
  );
}
