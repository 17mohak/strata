"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LAYERS } from "@/lib/screen/palette";
import { account } from "@/lib/state/account";
import { controls, deck, type Tab } from "@/lib/state/deck";
import { mash } from "@/lib/state/mash";
import { stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { clock } from "@/lib/text";
import { AccountTray } from "./AccountTray";
import { CrateTray } from "./CrateTray";
import { useFace } from "./face";
import { ExportTray } from "./ExportTray";
import { FlipKey, useTurn } from "./FlipKey";
import { Jog } from "./Jog";
import { Key } from "./Key";
import { MashTray } from "./MashTray";
import { MatchTray } from "./MatchTray";
import { Pads } from "./Pads";
import { Screen } from "./Screen";
import { SongMap } from "./SongMap";
import { StackTray } from "./StackTray";
import { Strip } from "./Strip";
import { Slide } from "./Switches";
import { useTick } from "./tick";
import { TuneTray } from "./TuneTray";

const PANELS = [["mixer", "MIXER"], ["pads", "PADS"], ["jog", "JOG"]] as const;
const SHEETS: [Tab, string][] = [["crate", "SONGS"], ["mash", "MASH"], ["match", "MATCH"], ["stack", "STACK"], ["tune", "TUNE"], ["export", "SHARE"]];

/** Held sideways a phone has everything beside the screen, upright below it. */
const SIDEWAYS = "(orientation: landscape) and (max-height: 600px)";
const turned = (f: () => void) => {
  const m = matchMedia(SIDEWAYS);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

/** The song, and where in it we are. Slide a finger along it to go somewhere else. */
function Track() {
  const face = useFace();
  const time = useRef<HTMLSpanElement>(null), held = useRef(false);
  useTick(() => {
    const total = deck.get().total, t = controls.position, text = total ? `${clock(t)} / ${clock(total)}` : "";
    if (time.current && time.current.textContent !== text) time.current.textContent = text;
  });
  const go = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    controls.seek(((e.clientX - r.left) / r.width) * deck.get().total);
  };
  return (
    <div className="lcd track" role="slider" tabIndex={0} aria-label="Position in the song" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-valuetext="Arrow keys move one bar"
      onPointerDown={(e) => {
        if (!deck.get().total) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        held.current = true;
        go(e);
      }}
      onPointerMove={(e) => held.current && go(e)}
      onPointerUp={() => (held.current = false)}
      onPointerCancel={() => (held.current = false)}
      onKeyDown={(e) => {
        const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (dir) controls.jumpBars(dir);
      }}>
      <span>{face.title ?? "NO SONG"}</span>
      <small><em>{[face.artist, face.bpm && `${Math.round(face.bpm)} BPM`, face.key].filter(Boolean).join(", ")}</em><span ref={time} /></small>
      <SongMap />
    </div>
  );
}

/** The screen of a phone goes dark by itself, and takes the music with it. */
function useAwake(playing: boolean) {
  useEffect(() => {
    if (!playing) return;
    let lock: WakeLockSentinel | null = null, over = false;
    const hold = async () => {
      if (document.visibilityState !== "visible") return;
      controls.player.wake(); // the sound may have been cut while the page was away
      const l = await navigator.wakeLock?.request("screen").catch(() => null);
      if (over) void l?.release();
      else lock = l ?? null;
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [playing]);
}

/** The deck for a phone. The same machine and the same songs, one panel at a time. Only splitting is left to a computer. */
export function Pocket({ onLoad }: { onLoad?: () => void }) {
  const phase = useStore(deck, (s) => s.phase), playing = useStore(deck, (s) => s.playing), ready = useStore(deck, (s) => !!s.song?.duration), known = useStore(deck, (s) => !!s.analysis);
  const view = useStore(deck, (s) => s.view), why = useStore(deck, (s) => s.why), clicks = useStore(deck, (s) => s.clicks);
  const sheet = useStore(deck, (s) => s.drawer), tab = useStore(deck, (s) => s.tab), user = useStore(account, (s) => s.user);
  const plate = useRef<HTMLDivElement>(null), back = useTurn(plate);
  const sideways = useSyncExternalStore(turned, () => matchMedia(SIDEWAYS).matches, () => false), upright = !sideways;
  const [big, setBig] = useState(false), grow = () => {
    controls.sound("slide");
    setBig((b) => !b);
  };
  const [panel, setPanel] = useState<(typeof PANELS)[number][0]>("mixer");
  useAwake(playing);
  // the drop deserves the whole glass, and the keys for it are there
  useEffect(() => {
    let was = mash.get().stage;
    const off = mash.subscribe(() => {
      const { stage } = mash.get();
      if (stage !== was && (stage === "clash" || stage === "off")) setBig(stage === "clash");
      was = stage;
    });
    return () => void off();
  }, []);
  // turning the deck over is of no use without the controls
  useEffect(() => {
    let was = stack.get().hand;
    const off = stack.subscribe(() => {
      const { hand, guest } = stack.get();
      if (hand !== was && guest) setBig(false);
      was = hand;
    });
    return () => void off();
  }, []);
  const open = phase === "open" || phase === "cracking", canSplit = phase === "solid" && known;
  const toggle = (t: Tab) => {
    controls.sound("slide");
    deck.set((s) => ({ tab: t, drawer: !(s.drawer && s.tab === t) }));
  };
  return (
    <main className={`table pocket ${big && upright ? "big" : ""} ${back ? "back" : ""}`}>
      <div className="chassis">
        <header className="plate head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <h1><img src="/hw/badge.webp" alt="Strata" draggable={false} /></h1>
          <button type="button" className="flatkey sync view" role="switch" aria-checked={view === "section"} onClick={() => {
            controls.sound("toggle");
            deck.set({ view: view === "section" ? "deck" : "section" });
          }}><i className={`lamp ${view === "section" ? "on" : ""}`} />SECTION</button>
          <button type="button" className="flatkey sync" aria-expanded={sheet && tab === "account"} onClick={() => toggle("account")}><i className={`lamp ${user ? "on" : ""}`} />{user ? "SYNC" : "SIGN IN"}</button>
        </header>
        <Track />
        <div className="screen">
          <Screen names={big || panel !== "mixer"} onTap={upright ? grow : undefined} />
          {upright && view === "deck" && <button type="button" className="grow" aria-pressed={big} aria-label={big ? "Show the controls again" : "Make the picture bigger"} onClick={grow}>
            <svg viewBox="0 0 16 16" aria-hidden><path d={big ? "M6 1.5V6H1.5M10 14.5V10h4.5" : "M9.5 2H14v4.5M6.5 14H2V9.5"} /></svg>
          </button>}
          <span className="glare" aria-hidden />
          <span className="bezel" aria-hidden />
        </div>
        <div className="plate panel" ref={plate} inert={big && upright}>
          <div className="banks panels" role="tablist" aria-label="Panel">
            {PANELS.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={panel === id} onClick={() => {
              controls.sound("detent");
              setPanel(id);
            }}><i className={`lamp ${panel === id ? "on" : ""}`} />{name}</button>)}
            <FlipKey short />
          </div>
          {panel === "mixer" && <div className="strips">{LAYERS.map((s, i) => <Strip key={s} stem={s} index={i + 1} />)}</div>}
          {panel === "pads" && <Pads />}
          {panel === "jog" && (
            <div className="wheel">
              <Jog />
              <div className="slides">
                <Slide on={why} onChange={(v) => deck.set({ why: v })}>WHY IT HITS</Slide>
                <Slide on={clicks} onChange={(v) => deck.set({ clicks: v })}>CLICKS</Slide>
              </div>
            </div>
          )}
        </div>
        <div className="plate play">
          <Key size="split" tone="lit" lit={canSplit} className={canSplit ? "calling" : ""} disabled={!(canSplit || phase === "open")} onClick={() => (open ? controls.close() : controls.crack())}>{open ? "CLOSE" : "SPLIT"}</Key>
          <Key size="tr" tone="amber" lit={!playing && ready} disabled={!ready} onClick={() => controls.cueKey()}>CUE</Key>
          <Key size="tr" tone="green" lit={playing} disabled={!ready} aria-pressed={playing} aria-label={playing ? "Pause" : "Play"} onClick={() => controls.toggle()}>
            <svg viewBox="0 0 30 14" aria-hidden><path d="M2 1.5v11l10-5.5zM18 1.5h3.4v11H18zM24.6 1.5H28v11h-3.4z" /></svg>
          </Key>
        </div>
        <canvas className="spill" aria-hidden />
        <section className={`sheet ${sheet ? "open" : ""}`} aria-label="Tray">
          <div className="leaf" inert={!sheet}>
            <h2>{tab === "account" ? "ACCOUNT" : (SHEETS.find(([t]) => t === tab)?.[1] ?? "")}
              <button type="button" className="flatkey" onClick={() => toggle(tab)}>CLOSE</button></h2>
            <div className="scroll" key={tab}>
              {tab === "crate" && <CrateTray onLoad={onLoad} open={sheet} />}
              {tab === "match" && <MatchTray open={sheet} />}
              {tab === "mash" && <MashTray open={sheet} />}
              {tab === "stack" && <StackTray open={sheet} />}
              {tab === "tune" && <TuneTray />}
              {tab === "export" && <ExportTray />}
              {tab === "account" && <AccountTray />}
            </div>
          </div>
        </section>
        <nav className="dock" aria-label="Trays">
          {SHEETS.map(([t, name]) => <button key={t} type="button" className="flatkey" aria-expanded={sheet && tab === t} onClick={() => toggle(t)}><i className={`lamp ${sheet && tab === t ? "on" : ""}`} />{name}</button>)}
        </nav>
      </div>
      <i className="dark" aria-hidden />
    </main>
  );
}
