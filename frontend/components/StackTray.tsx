"use client";
import { useEffect, useMemo, useState } from "react";
import type { MixPlan } from "@/lib/mix/align";
import type { Clash } from "@/lib/mix/clash";
import { account } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { byFit, STRETCHED, type Over } from "@/lib/state/fits";
import { bring, listen, others, place, stack, takeOff, trimGuest, type Other } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { sectionName } from "@/lib/text";
import { SplitFirst } from "./SplitFirst";

const signed = (x: number, d = 1) => `${x > 0 ? "+" : x < 0 ? "-" : ""}${Math.abs(x).toFixed(d)}`;
const NAMES: Record<Clash["kind"], string> = { vocals: "TWO VOICES", bass: "TWO BASS LINES", key: "KEYS" };

const KEYS = { same: "Same key", relative: "Relative keys", adjacent: "One step apart on the wheel", far: "Far apart" };
const barSpan = (c: Clash) => (c.endBar - c.startBar === 1 ? `bar ${c.startBar + 1}` : `bars ${c.startBar + 1} to ${c.endBar}`);

/** Why this place: only what was counted, nothing invented. */
function why(p: MixPlan): string {
  const met = p.reasons.find((r) => r.kind === "boundaries"), alike = p.reasons.find((r) => r.kind === "labels");
  const parts = [];
  if (met?.kind === "boundaries" && met.of) parts.push(`${met.met.length} of ${met.of} section changes meet`);
  if (alike?.kind === "labels" && alike.bars) parts.push(`${alike.bars} of ${alike.of} bars are the same kind of section`);
  return parts.length ? `${parts.join(", and ")}.` : "No section changes meet here.";
}

const say = ({ percent, notes }: Over) => (Math.abs(percent) > STRETCHED ? `Speed ${signed(percent)}%. Will sound stretched` : `${Math.abs(percent) < 0.05 ? "Same speed" : `Speed ${signed(percent)}%`}, ${notes} of 7 notes shared`);

export function StackTray({ open }: { open: boolean }) {
  const s = useStore(stack, (x) => x), a = useStore(deck, (d) => d.analysis), song = useStore(deck, (d) => d.song), split = useStore(deck, (d) => d.phase === "open"), saved = useStore(deck, (d) => d.crate), arrived = useStore(account, (x) => x.arrived);
  const [all, setAll] = useState<Other[]>([]), songs = useMemo(() => (a ? byFit(a, all.filter((x) => x.id !== song?.id)) : []), [a, all, song?.id]);
  useEffect(() => {
    if (open) void others().then(setAll);
  }, [open, saved, arrived]);
  if (!a || !song || !split || song.source === "link") return <SplitFirst>Then a second one can be laid over it here.</SplitFirst>;

  if (!s.guest)
    return (
      <div className="stackpick">
        {s.work ? <p role="status">{s.work.text}{s.work.progress !== null ? ` ${Math.round(s.work.progress * 100)}%` : ""}</p>
          : songs.some((x) => !x.fit || Math.abs(x.fit.percent) <= STRETCHED) || !songs.length ? <p>Pick a second song to lay over {song.title}. Best fit first.</p>
          : <p>No song here is near {Math.round(a.grid.bpm)} BPM. <button type="button" onClick={() => {
            controls.sound("detent");
            deck.set({ tab: "mash" });
          }}>MASH</button> has two that fit each other.</p>}
        <ul className="crate">
          {songs.map((x) => (
            <li key={x.id}><button type="button" disabled={!!s.work} onClick={() => {
              controls.sound("press");
              void bring(x.id);
            }}><b>{x.title}</b><span>{x.artist || "Unknown artist"}</span>{x.fit && <small>{say(x.fit)}</small>}</button></li>
          ))}
        </ul>
      </div>
    );

  const mashed = s.drop !== null, p = s.plans[s.at], home = a.sections.findLast((x) => x.bar <= p.aBar), b = s.guest.analysis;
  const guestTempo = b.grid.bpm * p.tempo.ratio, far = Math.abs(p.tempo.percent) > STRETCHED;
  const locked = p.key.locked, unsure = Math.min(a.key.confidence, b.key.confidence) < 0.5;
  return (
    <div className="exports stack">
      <fieldset>
        <legend>ON TOP</legend>
        <p className="big">{s.guest.title}</p>
        <p>{s.guest.artist || "Unknown artist"}</p>
        {!s.sound && <p className="fine">Its sound is not on this device, so it can be seen and not heard.</p>}
        {s.work && <p role="status">{s.work.text}{s.work.progress !== null ? ` ${Math.round(s.work.progress * 100)}%` : ""}</p>}
        <div className="two">
          <button type="button" className="go" disabled={!s.sound || mashed} onClick={() => {
            controls.sound("press");
            listen();
          }}>HEAR IT COME IN</button>
          <button type="button" className="go" onClick={() => {
            controls.sound("slide");
            takeOff();
          }}>TAKE IT OFF</button>
        </div>
      </fieldset>
      <fieldset>
        <legend>PLACE {s.at + 1} OF {s.plans.length}</legend>
        <p className="big">BAR {p.aBar + 1} <small>{home ? `${sectionName(home.label)}${home.bar === p.aBar ? "" : `, ${p.aBar - home.bar} bars in`}` : ""}</small></p>
        <p>{why(p)}</p>
        {!p.downbeatsMeet && <p className="warn">The two songs count bars differently, so only the landing lines up.</p>}
        {mashed ? <p className="fine">MASH picked this place. FLIP turns the deck over to move it.</p> : <div className="two">
          <button type="button" className="go" onClick={() => place((s.at + s.plans.length - 1) % s.plans.length)} aria-label="Previous place">BACK</button>
          <button type="button" className="go" onClick={() => place((s.at + 1) % s.plans.length)} aria-label="Next place">NEXT</button>
        </div>}
      </fieldset>
      <fieldset>
        <legend>TEMPO AND KEY</legend>
        <p className="big">{signed(p.tempo.percent)}% <small>{b.grid.bpm.toFixed(1)} to {guestTempo.toFixed(1)} BPM{p.tempo.beatsOfA === 2 ? ", counted in half time" : p.tempo.beatsOfA === 0.5 ? ", counted in double time" : ""}</small></p>
        {far && <p className="warn">A big change. Expect it to sound stretched.</p>}
        <p>{locked.a} and {locked.b}. {locked.relation === "far" && locked.sharedNotes === 6 ? "Neighbours" : KEYS[locked.relation]}, {locked.sharedNotes} of 7 notes shared.{s.semitones ? ` The second song is moved ${signed(s.semitones, 0)}.` : ""}</p>
        {unsure && <p className="fine">One of the keys is a guess. Trust your ears here.</p>}
        <label className="pair">Level of the second song, {signed(s.trim)} dB
          <span className="chips"><button type="button" aria-label="Second song quieter" onClick={() => trimGuest(s.trim - 0.5)}>-</button><button type="button" aria-label="Second song louder" onClick={() => trimGuest(s.trim + 0.5)}>+</button></span></label>
      </fieldset>
      <fieldset>
        <legend>CLASHES</legend>
        {s.clashes.length ? (
          <ul className="clashes">
            {s.clashes.map((c) => (
              <li key={`${c.kind}${c.startBar}`}><button type="button" style={{ "--s": c.severity } as React.CSSProperties} onClick={() => {
                controls.sound("press");
                controls.seek(c.start);
              }}><b>{NAMES[c.kind]}</b> {barSpan(c)}</button></li>
            ))}
          </ul>
        ) : <p>None found. The voices and bass lines take turns, and the keys get along.</p>}
      </fieldset>
    </div>
  );
}
