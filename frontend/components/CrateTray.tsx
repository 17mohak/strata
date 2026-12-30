"use client";
import { useEffect, useState } from "react";
import { account } from "@/lib/state/account";
import { controls, deck } from "@/lib/state/deck";
import { DEMOS } from "@/lib/state/demos";
import { drive } from "@/lib/state/drive";
import { listCrate, type CrateEntry } from "@/lib/state/library";
import { sound } from "@/lib/state/sound";
import { queue } from "@/lib/state/queue";
import { useStore } from "@/lib/state/store";
import { clock } from "@/lib/text";
import { Told } from "./Told";

/** Songs split on this device, newest first, then the demos. Without `onLoad`, on a phone, songs can be played and not added. */
export function CrateTray({ onLoad, open }: { onLoad?: () => void; open: boolean }) {
  const song = useStore(deck, (s) => s.song), saved = useStore(deck, (s) => s.crate), arrived = useStore(account, (s) => s.arrived);
  const stored = useStore(sound, (s) => s.have), sending = useStore(sound, (s) => s.sending);
  const mineIn = useStore(drive, (s) => s.have), lost = useStore(drive, (s) => s.lost), going = useStore(drive, (s) => s.sending);
  const line = useStore(queue, (q) => q.songs), waiting = line.filter((s) => s.state === "waiting").length;
  const user = useStore(account, (s) => s.user);
  const [mine, setMine] = useState<CrateEntry[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => {
    if (open) void listCrate().then(setMine, () => setMine([]));
  }, [open, saved, arrived]);
  const where = (c: CrateEntry) => {
    if (going === c.id) return ". Saving to your Google Drive";
    if (sending === c.id) return ". Saving to your account";
    if (c.id in lost) return c.audio ? ". No longer in your Google Drive" : ". No longer in your Google Drive. Drop the file again to hear it";
    return c.audio ? "" : mineIn[c.id]?.split ? ". In your Google Drive" : c.id in stored ? ". In your account" : ". Drop the file again to hear it";
  };
  const load = (f: () => Promise<void>) => () => {
    controls.sound("press");
    deck.set({ drawer: false });
    void f();
  };
  return (
    <ul className="crate">
      {!onLoad && !user && <li><button type="button" className="add" onClick={() => {
        controls.sound("press");
        deck.set({ tab: "account" });
      }}><b>Sign in to get your songs</b><span>The ones you split on your computer</span><small>They play here, already split.</small></button></li>}
      {!onLoad && user && !mine.length && <li className="inline"><div><b>No songs yet</b><small>Add one to Strata on your computer and it appears here.</small></div></li>}
      {onLoad && <li><button type="button" className="add" onClick={onLoad}><b>Add songs</b><span>One, many or a folder</span></button><Told /></li>}
      {line.map((s) => (
        <li key={`line-${s.key}`} className={`inline ${s.state}`}>
          <div><b>{s.name}</b><small>{s.text}{s.progress !== null ? ` ${Math.round(s.progress * 100)}%` : ""}</small><i style={{ transform: `scaleX(${s.state === "done" ? 1 : (s.progress ?? 0)})` }} /></div>
        </li>
      ))}
      {waiting > 1 && <li><button type="button" className="add" onClick={() => {
        controls.sound("detent");
        controls.line.clear();
      }}><b>Clear the line</b><span>{waiting} songs have not started</span></button></li>}
      {mine.map((c) => (
        <li key={c.id}>
          <button type="button" aria-current={song?.id === c.id} onClick={load(() => controls.openCrate(c.id))}>
            <b>{c.title}</b><span>{c.artist || "Unknown artist"}</span>
            <small>{Math.round(c.bpm * 10) / 10} BPM, {c.camelot}, {clock(c.duration)}{where(c)}</small>
          </button>
          <button type="button" className="remove" aria-label={asking === c.id ? `Yes, remove ${c.title}` : `Remove ${c.title}`} onBlur={() => setAsking(null)} onClick={() => {
            controls.sound("detent");
            if (asking !== c.id) return setAsking(c.id);
            setAsking(null);
            void controls.forget(c.id).then(listCrate).then(setMine);
          }}>{asking === c.id ? "REMOVE?" : "\u00d7"}</button>
        </li>
      ))}
      {DEMOS.map((d) => (
        <li key={d.id}>
          <button type="button" aria-current={song?.id === d.id} onClick={load(() => controls.openDemo(d.id))}><b>{d.title}</b><span>{d.artist}</span><small>Demo, {d.licence}</small></button>
        </li>
      ))}
    </ul>
  );
}
