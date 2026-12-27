"use client";
import { useState } from "react";
import { controls, deck } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { CrateTray } from "./CrateTray";
import { ExportTray } from "./ExportTray";
import { TuneTray } from "./TuneTray";
import { KEYS } from "./useKeys";

const TABS = ["crate", "tune", "export", "keys"] as const;

export function Drawer({ onLoad }: { onLoad: () => void }) {
  const open = useStore(deck, (s) => s.drawer);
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
        {tab === "crate" && <CrateTray onLoad={onLoad} open={open} />}
        {tab === "tune" && <TuneTray />}
        {tab === "export" && <ExportTray />}
        {tab === "keys" && <dl className="keycard">{KEYS.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>}
      </div>
    </section>
  );
}
