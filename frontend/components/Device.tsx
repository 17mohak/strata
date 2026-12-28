"use client";
import { useCallback, useRef, useState } from "react";
import { LAYERS } from "@/lib/screen/palette";
import { controls, deck } from "@/lib/state/deck";
import { stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { Drawer } from "./Drawer";
import { Header } from "./Header";
import { Jog } from "./Jog";
import { Key } from "./Key";
import { Knob } from "./Knob";
import { Pads } from "./Pads";
import { Screen } from "./Screen";
import { Strip } from "./Strip";
import { Slide, Toggle } from "./Switches";
import { filesIn } from "@/lib/state/queue";
import { useKeys } from "./useKeys";

/** Four corner screws at slightly different angles, as hands leave them. */
const Screws = () => <>{[0, 1, 2, 1].map((n, i) => <i key={i} className={`screw s${i}`} style={{ backgroundImage: `url(/hw/screw_${n}.webp)` }} aria-hidden />)}</>;

export function Device() {
  const phase = useStore(deck, (s) => s.phase), playing = useStore(deck, (s) => s.playing), view = useStore(deck, (s) => s.view), fly = useStore(deck, (s) => s.fly);
  const why = useStore(deck, (s) => s.why), master = useStore(deck, (s) => s.master), song = useStore(deck, (s) => s.song), ready = useStore(deck, (s) => !!s.analysis), work = useStore(deck, (s) => s.work);
  const guest = useStore(stack, (s) => s.guest), hand = useStore(stack, (s) => s.hand);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pick = useCallback(() => input.current?.click(), []);
  useKeys(pick);

  const open = phase === "open" || phase === "cracking", canSplit = phase === "solid" && ready;
  return (
    <main
      className={`table ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void filesIn(e.dataTransfer).then((f) => controls.openFiles(f));
      }}
    >
      <i className="stitch t" aria-hidden /><i className="stitch b" aria-hidden /><i className="stitch l" aria-hidden /><i className="stitch r" aria-hidden />
      <input ref={input} type="file" multiple accept="audio/*,video/mp4,.flac,.m4a,.opus" hidden aria-label="Choose song files" onChange={(e) => {
        const f = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (f.length) controls.openFiles(f);
      }} />
      <div className="chassis">
        <Header onLoad={pick} />
        <div className="screen">
          <Screen />
          <span className="glare" aria-hidden />
          <span className="bezel" aria-hidden />
          {over && <p className="dropsign">Drop songs or a folder</p>}
        </div>
        <div className="console">
          <div className="plate transport">
            <Screws />
            <Jog />
            <div className="side">
              <Knob value={master} onChange={(v) => controls.setMaster(v)} label="Master volume" />
              <h2>MASTER</h2>
              <Key size="tr" tone="amber" lit={!playing && !!song?.duration} disabled={!song?.duration} onClick={() => controls.cueKey()} title="Cue (C)">CUE</Key>
              <Key size="tr" tone="green" lit={playing} disabled={!song?.duration} aria-pressed={playing} aria-label={playing ? "Pause" : "Play"} onClick={() => controls.toggle()} title="Play or pause (Space)">
                <svg viewBox="0 0 30 14" aria-hidden><path d="M2 1.5v11l10-5.5zM18 1.5h3.4v11H18zM24.6 1.5H28v11h-3.4z" /></svg>
              </Key>
            </div>
          </div>
          <div className="plate mixer">
            <Screws />
            {LAYERS.slice(0, 2).map((s, i) => <Strip key={s} stem={s} index={i + 1} />)}
            <div className="middle">
              <Key size="split" tone="lit" lit={canSplit} className={canSplit ? "calling" : ""} disabled={!(canSplit || phase === "open")} onClick={() => (open ? controls.close() : controls.crack())} title={open ? "Close the layers (X)" : "Split the song into its layers (X)"} aria-label={open ? "Close the layers" : "Split the song into its layers"}>
                {work && phase === "solid" && !ready ? <b className="busy">{work.progress !== null ? `${Math.round(work.progress * 100)}%` : "WAIT"}</b> : open ? "CLOSE" : "SPLIT"}
              </Key>
              <Toggle on={view === "section"} onChange={(v) => deck.set({ view: v ? "section" : "deck", ...(v ? { fly: false } : {}) })} left="DECK" right="SECTION" label="Main screen" />
              <div className="slides">
                <Slide on={fly} onChange={(v) => deck.set({ fly: v, ...(v ? { view: "deck" } : {}) })}>FLY</Slide>
                <Slide on={why} onChange={(v) => deck.set({ why: v })}>WHY IT HITS</Slide>
                {guest && <Slide on={hand === "b"} onChange={(v) => stack.set({ hand: v ? "b" : "a" })} label={`Faders move ${hand === "b" ? guest.title : song?.title}`}>FADE SONG 2</Slide>}
              </div>
            </div>
            {LAYERS.slice(2).map((s, i) => <Strip key={s} stem={s} index={i + 3} />)}
          </div>
          <div className="plate padplate">
            <Screws />
            <Pads />
          </div>
        </div>
        <Drawer onLoad={pick} />
      </div>
    </main>
  );
}
