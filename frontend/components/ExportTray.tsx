"use client";
import { useState } from "react";
import { STEMS, type Stem } from "@/lib/engine/types";
import type { Fps } from "@/lib/export/timecode";
import { COLOUR, LAYERS } from "@/lib/screen/palette";
import { controls, deck } from "@/lib/state/deck";
import { savePremiere, saveRekordbox, saveResolve, saveSplitVideo, saveStems, shareLink } from "@/lib/state/save";
import { useStore } from "@/lib/state/store";
import { clock } from "@/lib/text";
import { SplitFirst } from "./SplitFirst";

const RATES: Fps[] = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

export function ExportTray() {
  const ready = useStore(deck, (s) => !!s.analysis), loop = useStore(deck, (s) => s.loop), source = useStore(deck, (s) => s.song?.source);
  const [layers, setLayers] = useState<Stem[]>([...STEMS]);
  const [loopOnly, setLoopOnly] = useState(false);
  const [bits, setBits] = useState<16 | 24>(24);
  const [folder, setFolder] = useState("");
  const [fps, setFps] = useState<Fps>(25);
  const [start, setStart] = useState("01:00:00:00");
  const [busy, setBusy] = useState<string | null>(null);

  if (!ready) return <SplitFirst>Then it can be saved and shared from here.</SplitFirst>;
  const run = (name: string, f: () => unknown) => async () => {
    controls.sound("press");
    setBusy(name);
    try {
      await f();
      window.mohakTrack?.("export");
    } catch (e) {
      controls.notice((e as Error).message);
    }
    setBusy(null);
  };
  return (
    <div className="exports">
      <fieldset className="wav">
        <legend>LAYERS AS WAV</legend>
        <div className="chips" role="group" aria-label="Layers to save">
          {LAYERS.map((s) => (
            <button key={s} type="button" aria-pressed={layers.includes(s)} style={{ "--c": COLOUR[s] } as React.CSSProperties} onClick={() => {
              controls.sound("detent");
              setLayers((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
            }}>{s.toUpperCase()}</button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="How much to save">
          <button type="button" aria-pressed={!loopOnly || !loop} onClick={() => setLoopOnly(false)}>WHOLE SONG</button>
          <button type="button" aria-pressed={loopOnly && !!loop} disabled={!loop} title={loop ? undefined : "Set a loop first"} onClick={() => setLoopOnly(true)}>{loop ? `LOOP, ${loop.bars} BAR${loop.bars === 1 ? "" : "S"}` : "LOOP"}</button>
          <button type="button" aria-pressed={bits === 24} onClick={() => setBits(bits === 24 ? 16 : 24)}>{bits} BIT</button>
        </div>
        <button type="button" className="go" disabled={!layers.length || !!busy} onClick={run("wav", () => saveStems({ layers, loopOnly: loopOnly && !!loop, bitDepth: bits }))}>{busy === "wav" ? "SAVING" : "SAVE WAV"}</button>
      </fieldset>
      <fieldset className="desk">
        <legend>REKORDBOX</legend>
        <p>Beat grid, drops as hot cues, sections as memory cues.</p>
        <label>Folder of the song on this computer
          <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="C:\Music" spellCheck={false} /></label>
        <p className="fine">rekordbox needs the folder to find the file. Importing a song again replaces its grid and all its cues, including your own.</p>
        <button type="button" className="go" disabled={!!busy} onClick={run("rb", () => saveRekordbox(folder))}>SAVE XML</button>
      </fieldset>
      <fieldset className="desk">
        <legend>VIDEO MARKERS</legend>
        <p>Drops, vocal entries and sections, so cuts land on them.</p>
        <label className="pair">Frame rate
          <select value={fps} onChange={(e) => setFps(Number(e.target.value) as Fps)}>{RATES.map((r) => <option key={r}>{r}</option>)}</select></label>
        <label className="pair">Resolve timeline starts at
          <input value={start} onChange={(e) => setStart(e.target.value)} spellCheck={false} size={11} /></label>
        <div className="two">
          <button type="button" className="go" disabled={!!busy} onClick={run("pr", () => savePremiere(fps))}>PREMIERE</button>
          <button type="button" className="go" disabled={!!busy} onClick={run("dr", () => saveResolve(fps, start))}>RESOLVE</button>
        </div>
      </fieldset>
      <fieldset className="share">
        <legend>SHARE</legend>
        <p>{source === "demo" ? "The link opens this demo with its sections and drops." : "The link opens the analysis without the sound. Your song stays on this device."}</p>
        <button type="button" className="go" disabled={!!busy} onClick={run("link", async () => {
          const url = await shareLink();
          // A phone has its own way of sharing. Closing that sheet is not a problem worth telling.
          if (matchMedia("(pointer: coarse)").matches && navigator.share) return navigator.share({ title: "Strata", url }).catch((e: Error) => {
            if (e.name !== "AbortError") throw e;
          });
          await navigator.clipboard.writeText(url);
          controls.notice("Link copied.");
        })}>COPY LINK</button>
        <button type="button" className="go" disabled={!!busy} onClick={run("video", () => saveSplitVideo((s) => setBusy(`video ${clock(s)}`)))}>{busy?.startsWith("video") ? (busy.length > 5 ? `RECORDING ${busy.slice(6)}` : "GETTING READY") : "RECORD THE SPLIT"}</button>
      </fieldset>
    </div>
  );
}
