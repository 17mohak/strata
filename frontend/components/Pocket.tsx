"use client";
import { LAYERS } from "@/lib/screen/palette";
import { controls, deck, moments } from "@/lib/state/deck";
import { DEMOS } from "@/lib/state/demos";
import { useStore } from "@/lib/state/store";
import { padLabel } from "@/lib/text";
import { Key } from "./Key";
import { Screen } from "./Screen";

/** The deck for a phone: the demos, the split, play and solo. Splitting your own song needs a computer. */
export function Pocket() {
  const song = useStore(deck, (s) => s.song), a = useStore(deck, (s) => s.analysis), phase = useStore(deck, (s) => s.phase), playing = useStore(deck, (s) => s.playing), strips = useStore(deck, (s) => s.strips);
  const open = phase === "open" || phase === "cracking", ready = !!song?.duration;
  const next = () => {
    controls.sound("press");
    const i = DEMOS.findIndex((d) => d.id === song?.id);
    void controls.openDemo(DEMOS[(i + 1) % DEMOS.length].id);
  };
  const jumps = a ? moments(a).filter((e) => e.kind === "drop").concat(moments(a).filter((e) => e.kind !== "drop")).slice(0, 4).sort((x, y) => x.time - y.time) : [];
  return (
    <main className="table pocket">
      <div className="chassis">
        <header className="plate head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <h1><img src="/hw/badge.webp" alt="Strata" draggable={false} /></h1>
          <button type="button" className="flatkey" onClick={next}>NEXT SONG</button>
        </header>
        <div className="lcd track"><span>{song?.title ?? "NO SONG"}</span><small>{song?.artist}{a ? `, ${Math.round(a.grid.bpm)} BPM, ${a.key.camelot}` : ""}</small></div>
        <div className="screen">
          <Screen />
          <span className="glare" aria-hidden />
          <span className="bezel" aria-hidden />
        </div>
        <div className="plate keysplate">
          <div className="row">
            <Key size="split" tone="lit" lit={phase === "solid" && !!a} className={phase === "solid" && a ? "calling" : ""} disabled={!(phase === "open" || (phase === "solid" && a))} onClick={() => (open ? controls.close() : controls.crack())}>{open ? "CLOSE" : "SPLIT"}</Key>
            <Key size="tr" tone="green" lit={playing} disabled={!ready} aria-pressed={playing} aria-label={playing ? "Pause" : "Play"} onClick={() => controls.toggle()}>
              <svg viewBox="0 0 30 14" aria-hidden><path d="M2 1.5v11l10-5.5zM18 1.5h3.4v11H18zM24.6 1.5H28v11h-3.4z" /></svg>
            </Key>
          </div>
          <div className="row solos" role="group" aria-label="Solo a layer">
            {LAYERS.map((s) => <Key key={s} size="pad" tone={s} lit={strips[s].solo} disabled={!open} aria-pressed={strips[s].solo} aria-label={`Solo ${s}`} onClick={() => controls.solo(s)}><b>{s.toUpperCase()}</b></Key>)}
          </div>
          <div className="row" role="group" aria-label="Jump to a moment">
            {jumps.map((e) => {
              const [top, sub] = padLabel(e);
              return <Key key={e.time} size="pad" tone="dim" lit={e.kind === "drop"} disabled={!ready} onClick={() => controls.seek(Math.max(0, e.time - (e.kind === "drop" && a ? (2 * 60 * a.grid.beatsPerBar) / a.grid.bpm : 0)))}><b>{top}</b><small>{sub}</small></Key>;
            })}
          </div>
          <p>Splitting your own song needs a computer.</p>
        </div>
      </div>
    </main>
  );
}
