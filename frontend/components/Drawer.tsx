"use client";
import { controls, deck, TABS } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { AccountTray } from "./AccountTray";
import { CrateTray } from "./CrateTray";
import { SmallPrint } from "./Hello";
import { ExportTray } from "./ExportTray";
import { MashTray } from "./MashTray";
import { MatchTray } from "./MatchTray";
import { StackTray } from "./StackTray";
import { TuneTray } from "./TuneTray";
import { KEYS } from "./useKeys";

export function Drawer({ onLoad }: { onLoad: () => void }) {
  const open = useStore(deck, (s) => s.drawer), tab = useStore(deck, (s) => s.tab);
  return (
    <section className={`drawer ${open ? "open" : ""}`} aria-label="Drawer">
      <button type="button" className="handle" aria-expanded={open} aria-label={open ? "Close the drawer" : "Open the drawer"} onClick={() => {
        controls.sound("slide");
        deck.set({ drawer: !open });
      }} />
      {!open && <SmallPrint />}
      <div className="tray" inert={!open}>
        <nav role="tablist" aria-label="Drawer">
          {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => {
            controls.sound("detent");
            deck.set({ tab: t });
          }}>{t.toUpperCase()}</button>)}
        </nav>
        {tab === "match" && <MatchTray open={open} />}
        {tab === "crate" && <CrateTray onLoad={onLoad} open={open} />}
        {tab === "mash" && <MashTray open={open} />}
        {tab === "stack" && <StackTray open={open} />}
        {tab === "tune" && <TuneTray />}
        {tab === "export" && <ExportTray />}
        {tab === "account" && <AccountTray />}
        {tab === "keys" && <dl className="keycard">{KEYS.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>}
      </div>
    </section>
  );
}
