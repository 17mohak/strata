"use client";
import { useRef } from "react";
import { account } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { clock } from "@/lib/text";
import { useFace } from "./face";
import { Slide } from "./Switches";
import { useTick } from "./tick";

export function Header({ onLoad }: { onLoad: () => void }) {
  const song = useStore(deck, (s) => s.song), face = useFace(), clicks = useStore(deck, (s) => s.clicks);
  const time = useRef<HTMLSpanElement>(null), left = useRef<HTMLSpanElement>(null);
  useTick(() => {
    const t = controls.position, d = deck.get().total;
    const x = clock(t), y = d ? `-${clock(d - t)}` : "";
    if (time.current && time.current.textContent !== x) time.current.textContent = x;
    if (left.current && left.current.textContent !== y) left.current.textContent = y;
  });
  const user = useStore(account, (s) => s.user), standIn = useStore(account, (s) => s.standIn);
  return (
    <header className="plate head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <h1><img src="/hw/badge.webp" alt="Strata" draggable={false} /></h1>
      <div className="lcd track">
        <span className="marquee">{face.title ?? "NO SONG"}</span>
        <small>{face.artist || (song ? "" : "Drop a file on the deck")}</small>
      </div>
      <div className="lcd time"><span ref={time}>0:00</span><small ref={left} /></div>
      <div className="lcd" title={face.bpm ? (face.steady ? "One tempo fits the whole song" : "The tempo moves; the grid follows it") : undefined}>
        <span>{face.bpm ? face.bpm.toFixed(1).replace(/\.0$/, "") : "---"}</span><small>{face.bpm && !face.steady ? "BPM ~" : "BPM"}</small>
      </div>
      <div className="lcd" title={face.hint}>
        <span>{face.key ? `${face.key}${face.sure ? "" : "?"}` : "--"}</span><small>{face.keyName}</small>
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
