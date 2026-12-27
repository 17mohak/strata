"use client";
import { useRef } from "react";
import { account } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { clock } from "@/lib/text";
import { Slide } from "./Switches";
import { useTick } from "./tick";

export function Header({ onLoad }: { onLoad: () => void }) {
  const song = useStore(deck, (s) => s.song), a = useStore(deck, (s) => s.analysis), clicks = useStore(deck, (s) => s.clicks);
  const time = useRef<HTMLSpanElement>(null), left = useRef<HTMLSpanElement>(null);
  useTick(() => {
    const t = controls.position, d = deck.get().song?.duration ?? 0;
    const x = clock(t), y = d ? `-${clock(d - t)}` : "";
    if (time.current && time.current.textContent !== x) time.current.textContent = x;
    if (left.current && left.current.textContent !== y) left.current.textContent = y;
  });
  const user = useStore(account, (s) => s.user), standIn = useStore(account, (s) => s.standIn);
  const sure = a && a.key.confidence >= 0.35, steady = a?.grid.steady;
  return (
    <header className="plate head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <h1><img src="/hw/badge.webp" alt="Strata" draggable={false} /></h1>
      <div className="lcd track">
        <span className="marquee">{song ? song.title : "NO SONG"}</span>
        <small>{song?.artist || (song ? "" : "Drop a file on the deck")}</small>
      </div>
      <div className="lcd time"><span ref={time}>0:00</span><small ref={left} /></div>
      <div className="lcd" title={a ? (steady ? "One tempo fits the whole song" : "The tempo moves; the grid follows it") : undefined}>
        <span>{a ? (Number.isInteger(a.grid.bpm) ? a.grid.bpm : a.grid.bpm.toFixed(1)) : "---"}</span><small>{a && !steady ? "BPM ~" : "BPM"}</small>
      </div>
      <div className="lcd" title={a ? `${a.key.name}. ${sure ? "" : "Low confidence. "}Next best: ${a.key.runnerUp.name}, ${a.key.runnerUp.camelot}` : undefined}>
        <span>{a ? `${a.key.camelot}${sure ? "" : "?"}` : "--"}</span><small>{a ? a.key.name : "KEY"}</small>
      </div>
      <button type="button" className="flatkey" onClick={onLoad}>LOAD</button>
      <button type="button" className="flatkey sync" title={user ? `${user.email}${standIn ? ". Stand-in account, on this device only" : ""}` : "Accounts are optional"} onClick={() => {
        controls.sound("press");
        deck.set((s) => ({ tab: "account", drawer: !(s.drawer && s.tab === "account") }));
      }}><i className={`lamp ${user ? "on" : ""}`} />{user ? "SYNC" : "SIGN IN"}</button>
      <Slide on={clicks} onChange={(v) => deck.set({ clicks: v })} label="Click sounds">CLICKS</Slide>
    </header>
  );
}
