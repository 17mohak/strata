"use client";
import { useRef, useState } from "react";
import { halfAnchor, LABELS, MAX_BPM, MIN_BPM, scaledTempo, type Corrections } from "@/lib/engine/corrections";
import { keyName, camelot } from "@/lib/engine/harmony";
import { barTime, nearestBar } from "@/lib/engine/metre";
import type { SectionLabel } from "@/lib/engine/types";
import { controls, deck } from "@/lib/state/deck";
import { saveLabels } from "@/lib/state/save";
import { useStore } from "@/lib/state/store";
import { sectionName } from "@/lib/text";
import { SplitFirst } from "./SplitFirst";
import { useTick } from "./tick";

const KEYS = (["minor", "major"] as const).flatMap((mode) => Array.from({ length: 12 }, (_, tonic) => ({ tonic, mode, code: camelot(tonic, mode), name: keyName(tonic, mode) })))
  .sort((a, b) => parseInt(a.code) - parseInt(b.code) || a.code.localeCompare(b.code));

/** Put right what the engine got wrong. Every change goes straight to the screens, the pads and the exports. */
export function TuneTray() {
  const a = useStore(deck, (s) => s.analysis), base = useStore(deck, (s) => s.base), fixed = useStore(deck, (s) => s.corrections);
  const [bar, setBar] = useState(0);
  const taps = useRef<number[]>([]);
  const was = useRef(-1);
  useTick(() => {
    const g = deck.get().analysis?.grid;
    if (!g) return;
    let b = nearestBar(g, controls.position);
    if (barTime(g, b) > controls.position + 0.02) b--;
    if (b !== was.current) setBar((was.current = Math.max(0, b)));
  });
  if (!a || !base) return <SplitFirst>Then its tempo, key, sections and drops can be corrected here.</SplitFirst>;

  const g = a.grid, period = 60 / g.bpm;
  const set = (c: Partial<Corrections>) => {
    controls.sound("detent");
    controls.setCorrections(c);
  };
  // hang the grid on the downbeat nearest the playhead, so what you are hearing is what stays put
  const here = barTime(g, nearestBar(g, controls.position));
  const grid = (bpm: number, anchor = here) => set({ grid: { bpm: Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm * 1e4) / 1e4)), anchor, beatsPerBar: g.beatsPerBar } });
  const half = scaledTempo(g.bpm, 0.5), double = scaledTempo(g.bpm, 2);
  const tap = () => {
    const now = performance.now(), t = taps.current;
    if (t.length && now - t[t.length - 1] > 2500) t.length = 0;
    t.push(now);
    controls.sound("press");
    if (t.length < 8) return;
    const bpm = (60000 * (t.length - 1)) / (now - t[0]);
    controls.setCorrections({ grid: { bpm: Math.round(bpm * 10) / 10, anchor: here, beatsPerBar: g.beatsPerBar } });
    if (t.length > 24) t.shift();
  };

  const at = a.sections.findIndex((s, i) => bar >= s.bar && bar < (a.sections[i + 1]?.bar ?? Infinity));
  const list = a.sections.map((s) => ({ time: s.start, label: s.label }));
  const relabel = (label: SectionLabel) => set({ sections: list.map((s, i) => (i === at ? { ...s, label } : s)) });
  const drops = a.events.filter((e) => e.kind === "drop"), onDrop = drops.find((d) => Math.abs(d.bar - bar) < 1);
  const count = [fixed.grid, fixed.key, fixed.sections, fixed.drops].filter(Boolean).length;
  return (
    <div className="exports tune">
      <fieldset>
        <legend>BEAT GRID</legend>
        <p className="big">{g.bpm.toFixed(2)} <small>BPM{fixed.grid ? ", yours" : g.steady ? "" : ", moving"}</small></p>
        <div className="chips">
          <button type="button" onClick={() => grid(g.bpm - 0.01)}>- .01</button><button type="button" onClick={() => grid(g.bpm + 0.01)}>+ .01</button>
          <button type="button" disabled={!half} onClick={() => grid(half!, halfAnchor(a, controls.position))}>HALF</button><button type="button" disabled={!double} onClick={() => grid(double!)}>DOUBLE</button>
          <button type="button" onClick={tap}>TAP</button>
        </div>
        <div className="chips">
          <button type="button" onClick={() => grid(g.bpm, here - 0.002)}>◂ 2 MS</button><button type="button" onClick={() => grid(g.bpm, here + 0.002)}>2 MS ▸</button>
          <button type="button" onClick={() => grid(g.bpm, here - period)}>◂ BAR LINE</button><button type="button" onClick={() => grid(g.bpm, here + period)}>BAR LINE ▸</button>
        </div>
        <p className="fine">Tap at least 8 beats. Moving the bar line by one beat fixes a count that starts on the wrong beat.</p>
      </fieldset>
      <fieldset>
        <legend>KEY</legend>
        <p className="big">{a.key.camelot} <small>{a.key.name}{fixed.key ? ", yours" : `, ${Math.round(a.key.confidence * 100)}% sure`}</small></p>
        <label>Correct key
          <select value={`${a.key.tonic}-${a.key.mode}`} onChange={(e) => {
            const [tonic, mode] = e.target.value.split("-");
            set({ key: { tonic: +tonic, mode: mode as "major" | "minor" } });
          }}>{KEYS.map((k) => <option key={k.code} value={`${k.tonic}-${k.mode}`}>{k.code} {k.name}</option>)}</select></label>
        <p className="fine">The engine&rsquo;s next best guess was {base.analysis.key.runnerUp.name}, {base.analysis.key.runnerUp.camelot}.</p>
      </fieldset>
      <fieldset>
        <legend>SECTION AT BAR {bar + 1}</legend>
        <div className="chips" role="radiogroup" aria-label="Section name">
          {LABELS.map((l) => <button key={l} type="button" role="radio" aria-checked={a.sections[at]?.label === l} onClick={() => relabel(l)}>{sectionName(l).toUpperCase()}</button>)}
        </div>
        <div className="chips">
          <button type="button" disabled={a.sections.some((s) => s.bar === bar)} onClick={() => set({ sections: [...list, { time: barTime(g, bar), label: a.sections[at].label }].sort((x, y) => x.time - y.time) })}>START ONE HERE</button>
          <button type="button" disabled={at < 1} onClick={() => set({ sections: list.filter((_, i) => i !== at) })}>JOIN TO PREVIOUS</button>
        </div>
      </fieldset>
      <fieldset>
        <legend>DROPS</legend>
        <p>{drops.length ? `At bar ${drops.map((d) => d.bar + 1).join(", ")}.` : "None marked."}</p>
        <button type="button" className="chip" onClick={() => set({ drops: onDrop ? drops.filter((d) => d !== onDrop).map((d) => d.time) : [...drops.map((d) => d.time), barTime(g, bar)] })}>{onDrop ? `REMOVE DROP ${onDrop.index}` : `MARK BAR ${bar + 1}`}</button>
        <div className="two">
          <button type="button" className="go" disabled={!count} onClick={() => {
            controls.sound("detent");
            controls.setCorrections(null);
          }}>UNDO ALL</button>
          <button type="button" className="go" onClick={saveLabels} title="Saves your answers next to the engine's, for scoring its accuracy">SAVE LABELS</button>
        </div>
      </fieldset>
    </div>
  );
}
