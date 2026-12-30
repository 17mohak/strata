"use client";
import { useEffect, useMemo, useState } from "react";
import { planMash } from "@/lib/mix/mash";
import { account } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { choose, chosen, end, gather, go, mash, options, type Choice, type Fit } from "@/lib/state/mash";
import { sound } from "@/lib/state/sound";
import { useStore } from "@/lib/state/store";
import { SwapKey, VideoKey } from "./MashBar";

const signed = (x: number, d = 0) => `${x > 0 ? "+" : x < 0 ? "-" : ""}${Math.abs(x).toFixed(d)}`;
const speed = (percent: number) => (Math.abs(percent) < 0.05 ? "Same speed" : `Speed ${signed(percent, 1)}%`);
const pitch = (semitones: number) => (semitones ? `key ${signed(semitones)}` : "same pitch");
const line = (f: Fit) => `${speed(f.percent)}, ${pitch(f.semitones)}`;

/** Pick a singer, pick a beat, one key. */
export function MashTray({ open }: { open: boolean }) {
  const s = useStore(mash, (x) => x), saved = useStore(deck, (d) => d.crate), arrived = useStore(account, (x) => x.arrived), stored = useStore(sound, (x) => x.have);
  const [pick, setPick] = useState<"voice" | "beat" | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (open) void gather().then(() => setFailed(false), () => setFailed(true));
  }, [open, saved, arrived, stored]);
  const voice = chosen(s, "voice"), beat = chosen(s, "beat"), plan = useMemo(() => voice && beat && planMash(voice, beat), [voice, beat]);
  if (!s.songs.length) return <p className="hint">{failed ? "The songs did not load. Check the connection and open this again." : "Looking through the songs."}</p>;

  if (pick)
    return (
      <div className="stackpick">
        <p>{pick === "voice" ? "Pick the song whose singer stays." : `Pick the beat to go under ${voice?.title ?? "it"}. Best fit first.`}</p>
        <ul className="crate">
          {options(s, pick).map(({ song, fit }) => (
            <li key={song.id}><button type="button" aria-current={song.id === s[pick]} onClick={() => {
              controls.sound("press");
              choose(pick, song.id);
              setPick(null);
            }}><b>{song.title}</b><span>{fit ? line(fit) : song.artist || "Unknown artist"}</span></button></li>
          ))}
        </ul>
      </div>
    );

  const slot = (part: "voice" | "beat", song: Choice | null, what: string) => (
    <fieldset>
      <legend>{part.toUpperCase()}</legend>
      <button type="button" className="slot-song" aria-label={`${part === "voice" ? "Voice" : "Beat"}: ${song ? `${song.title}, ${song.artist || "unknown artist"}` : "none"}. Change it`} onClick={() => {
        controls.sound("detent");
        setPick(part);
      }}><b>{song?.title ?? "PICK A SONG"}</b><span>{song ? `${song.artist || "Unknown artist"}, ${Math.round(song.analysis.grid.bpm)} BPM` : ""}</span><i>CHANGE</i></button>
      <p className="fine">{what}</p>
    </fieldset>
  );
  const on = s.stage !== "off" && s.stage !== "loading", same = on && deck.get().song?.id === voice?.id, unsure = voice && beat && Math.min(voice.analysis.key.confidence, beat.analysis.key.confidence) < 0.5;
  return (
    <div className="exports mash">
      {slot("voice", voice, "The singer stays as recorded. The rest of the song drops out.")}
      {slot("beat", beat, "Drums, bass and music. They move to the singer's speed and key.")}
      <fieldset className="run">
        <legend>MASHUP</legend>
        {voice && beat && (plan ? <p>{speed(plan.plan.tempo.percent)}, {pitch(plan.semitones)}. {plan.key.sharedNotes} of 7 notes shared.{unsure ? " One key is a guess." : ""}{Math.abs(plan.plan.tempo.percent) > 6 ? " A big change of speed. Expect it to sound stretched." : ""}</p> : <p className="warn">These two do not lie over each other. Pick another beat.</p>)}
        <button type="button" className="go mashkey" disabled={!plan || s.stage === "loading"} onClick={() => {
          controls.sound("press");
          deck.set({ drawer: false });
          void go();
        }}>{s.stage === "loading" ? "GETTING READY" : same ? "MASH AGAIN" : "MASH"}</button>
        {on && <div className="two">
          <SwapKey className="go" />
          <button type="button" className="go" onClick={() => {
            controls.sound("slide");
            end();
          }}>TAKE IT OFF</button>
        </div>}
        {on && <VideoKey className="go" />}
        {on && <p className="fine">FLIP turns the deck over to the beat: its layers, its parts, its key.</p>}
      </fieldset>
    </div>
  );
}
