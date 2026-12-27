"use client";
import { useState } from "react";
import { controls, deck } from "@/lib/state/deck";
import { DEMOS } from "@/lib/state/demos";
import { useStore } from "@/lib/state/store";
import { ExportTray } from "./ExportTray";
import { TuneTray } from "./TuneTray";
import { KEYS } from "./useKeys";

const TABS = ["crate", "tune", "export", "keys"] as const;

export function Drawer({ onLoad }: { onLoad: () => void }) {
  const open = useStore(deck, (s) => s.drawer), song = useStore(deck, (s) => s.song);
  const [tab, setTab] = useState<(typeof TABS)[number]>("crate");
  const pull = () => {
    controls.sound("slide");
    deck.set({ drawer: !open });
  };
  return (
    <section className={`drawer ${open ? "open" : ""}`} aria-label="Drawer">
      <button type="button" className="handle" aria-expanded={open} aria-label={open ? "Close the drawer" : "Open the drawer"} onClick={pull} />
      <div className="tray" inert={!open}>
        <nav role="tablist" aria-label="Drawer">
          {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t.toUpperCase()}</button>)}
        </nav>
        {tab === "crate" && (
          <ul className="crate">
            {DEMOS.map((d) => (
              <li key={d.id}><button type="button" aria-current={song?.id === d.id} onClick={() => {
                deck.set({ drawer: false });
                void controls.openDemo(d.id);
              }}><b>{d.title}</b><span>{d.artist}</span><small>{d.licence}</small></button></li>
            ))}
            <li><button type="button" onClick={onLoad}><b>Your own song</b><span>Split on this device. Nothing is uploaded.</span></button></li>
          </ul>
        )}
        {tab === "tune" && <TuneTray />}
        {tab === "export" && <ExportTray />}
        {tab === "keys" && <dl className="keycard">{KEYS.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>}
      </div>
    </section>
  );
}
