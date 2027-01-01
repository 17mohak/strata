"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { STEMS, type Stem } from "@/lib/engine/types";
import { AMBER, COLOUR, LAYERS } from "@/lib/screen/palette";
import { controls, deck } from "@/lib/state/deck";
import { allSongs, asShown } from "@/lib/state/library";
import { parseLibrary, placeOnMap, project, soundsLike, whatMixes, type Library, type Match, type Mine, type Reason, type Tune } from "@/lib/state/matches";
import { bring } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { mono } from "./Jog";
import { SplitFirst } from "./SplitFirst";

let library: Promise<Library> | null = null;
const fetchLibrary = () =>
  (library ??= Promise.all([fetch("/library/songs.json"), fetch("/library/vectors.bin"), fetch("/library/basis.bin")]).then(async ([s, v, b]) => {
    if (!s.ok || !v.ok || !b.ok) throw new Error("The library did not load.");
    return parseLibrary(await s.json(), await v.arrayBuffer(), await b.arrayBuffer());
  }).catch((e) => {
    library = null;
    throw e;
  }));

const signed = (x: number) => `${x > 0.05 ? "+" : x < -0.05 ? "-" : ""}${Math.abs(x).toFixed(1)}%`;
const RELATION = { same: "same key", relative: "relative key", adjacent: "one step on the wheel", far: "6 of 7 notes shared" };
function say(r: Reason): string {
  if (r.kind === "tempo") return `${(Math.round(r.bpm * 10) / 10).toString()} BPM, ${signed(r.percent)}${r.times === 2 ? ", half time" : r.times === 0.5 ? ", double time" : ""}`;
  if (r.kind === "key") return `${r.camelot}${r.sure ? "" : "?"}, ${RELATION[r.relation.relation]}`;
  return `${r.stem === "other" ? "melody" : r.stem} closer than ${Math.min(99.9, Math.floor(r.closer * 1000) / 10)}%`;
}

type Mode = "mixes" | "sounds" | "map";

export function MatchTray({ open }: { open: boolean }) {
  const song = useStore(deck, (s) => s.song), analysis = useStore(deck, (s) => s.analysis), split = useStore(deck, (s) => s.phase === "open"), saved = useStore(deck, (s) => s.crate);
  const [mode, setMode] = useState<Mode>("mixes"), [layers, setLayers] = useState<Stem[]>(["drums"]);
  const [lib, setLib] = useState<Library | null>(null), [crate, setCrate] = useState<Tune[]>([]);
  const [raw, setRaw] = useState<{ id: string; v: Float32Array } | null>(null), [work, setWork] = useState<{ text: string; p: number | null } | null>(null), [failed, setFailed] = useState<string | null>(null);
  const id = song?.id, ready = open && split && !!analysis && song?.source !== "link";

  useEffect(() => {
    if (!ready || !id || raw?.id === id) return;
    let live = true;
    void (async () => {
      try {
        setFailed(null);
        setWork({ text: "Opening the library", p: null });
        const l = await fetchLibrary();
        if (!live) return;
        setLib(l);
        const v = await controls.fingerprint((text, p) => live && setWork({ text, p }));
        if (live && v) setRaw({ id, v });
        if (live && !v) setFailed("This song has no fingerprint yet.");
      } catch (e) {
        if (live) setFailed((e as Error).message);
      }
      if (live) setWork(null);
    })();
    return () => {
      live = false;
    };
  }, [ready, id, raw?.id]);

  useEffect(() => {
    if (!open || !lib) return;
    void allSongs().then((all) => setCrate(all.filter((s) => s.dna).map((s) => {
      const p = project(s.dna!, lib.basis), a = asShown(s).analysis, t: Tune = { id: s.id, title: s.title, artist: s.artist || "Unknown artist", page: null, bpm: a.grid.bpm, steady: true, key: a.key, x: 0, y: 0, ...p };
      return { ...t, ...placeOnMap({ id: s.id, bpm: t.bpm, key: a.key, ...p }, lib.tunes) };
    })), () => {});
  }, [open, lib, saved]);

  const mine: Mine | null = useMemo(() => (lib && raw && raw.id === id && analysis ? { id: raw.id, bpm: analysis.grid.bpm, key: analysis.key, ...project(raw.v, lib.basis) } : null), [lib, raw, id, analysis]);
  const all = useMemo(() => (lib ? [...crate, ...lib.tunes] : []), [lib, crate]);
  const found: Match[] = useMemo(() => (!mine ? [] : mode === "mixes" ? whatMixes(mine, all) : mode === "sounds" ? soundsLike(mine, all, layers) : []), [mine, all, mode, layers]);
  const [pick, setPick] = useState<Tune | null>(null);

  if (!song || !analysis || !split || song.source === "link") return <SplitFirst>Its layers are what gets matched.</SplitFirst>;
  return (
    <div className="match">
      <div className="ask">
        <div className="modes" role="radiogroup" aria-label="Kind of match">
          {([["mixes", "WHAT MIXES WITH IT"], ["sounds", "WHAT SOUNDS LIKE IT"], ["map", "THE MAP"]] as const).map(([m, name]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => {
              controls.sound("detent");
              setMode(m);
            }}>{name}</button>
          ))}
        </div>
        {mode === "sounds" && (
          <div className="chips" role="group" aria-label="Layers to compare">
            {LAYERS.map((s) => {
              const missing = mine && !mine.has[STEMS.indexOf(s)];
              return (
                <button key={s} type="button" aria-pressed={layers.includes(s) && !missing} disabled={!!missing} title={missing ? "This song has no such layer" : undefined} style={{ "--c": COLOUR[s] } as React.CSSProperties} onClick={() => {
                  controls.sound("detent");
                  setLayers((l) => (l.includes(s) ? (l.length > 1 ? l.filter((x) => x !== s) : l) : [...l, s]));
                }}>{s.toUpperCase()}</button>
              );
            })}
          </div>
        )}
        <p>{mode === "mixes" ? "Within 6% of the tempo and in a key that agrees. Then the closest drums and bass first. 98% means that 98% of the library sits further away." : mode === "sounds" ? "Compared by a listening model on the layers you light. 98% means that 98% of the library sits further away." : "Songs that sound alike sit together. Yours is the bright one."}</p>
        <p className="fine">{lib ? `${lib.tunes.length.toLocaleString("en")} openly licensed songs, each heard from a 22 second clip. So this is about the whole track, never about which parts to blend.${crate.length > 1 ? " Your crate is in here too, with full songs." : ""}` : ""}</p>
      </div>
      <div className="answers">
        {work ? <p role="status">{work.text}{work.p !== null ? ` ${Math.round(work.p * 100)}%` : ""}</p>
          : failed ? <p role="alert">{failed}</p>
          : mode === "map" ? (lib && mine && <SongMap tunes={all} mine={mine} title={song.title} onPick={setPick} />)
          : found.length ? (
            <ul className="crate">
              {found.map((m) => (
                <li key={m.tune.id}><Card m={m} /></li>
              ))}
            </ul>
          ) : mine && <p>{mode === "mixes" ? "Nothing in the library fits this tempo and key." : "No song has these layers in common."}</p>}
        {mode === "map" && pick && (
          <div className="picked">
            <b>{pick.title}</b><span>{pick.artist}</span>
            <small>{pick.page ? `${pick.page.genre}, ${pick.page.licence}` : "In your crate"}</small>
            {pick.page && <a href={pick.page.url} target="_blank" rel="noreferrer">Open its page</a>}
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ m }: { m: Match }) {
  const { tune } = m;
  return (
    <div className="card">
      <b title={tune.title}>{tune.title}</b><span>{tune.artist}{tune.page ? `, ${tune.page.genre}` : ", your crate"}</span>
      <p>{m.reasons.slice(0, 4).map((r, i) => <i key={i} style={r.kind === "layer" ? ({ "--c": COLOUR[r.stem] } as React.CSSProperties) : undefined}>{say(r)}</i>)}</p>
      {tune.page ? <a href={tune.page.url} target="_blank" rel="noreferrer" title={tune.page.licence}>Open its page</a> : (
        <button type="button" onClick={() => {
          controls.sound("press");
          deck.set({ tab: "stack" });
          void bring(tune.id);
        }}>Lay it on top</button>
      )}
    </div>
  );
}

/** The library as points. Stem colours are spoken for, so the map is drawn in the readout's amber and greys. */
function SongMap({ tunes, mine, title, onPick }: { tunes: Tune[]; mine: Mine; title: string; onPick: (t: Tune | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 0.5, y: 0.5, z: 1 }), over = useRef<Tune | null>(null), drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const me = useMemo(() => placeOnMap(mine, tunes), [mine, tunes]);
  const areas = useMemo(() => {
    const g = new Map<string, Tune[]>();
    for (const t of tunes) if (t.page) g.set(t.page.genre, [...(g.get(t.page.genre) ?? []), t]);
    const mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
    return [...g].filter(([, l]) => l.length > 24).sort((a, b) => b[1].length - a[1].length).slice(0, 16).map(([name, l]) => ({ name, x: mid(l.map((t) => t.x)), y: mid(l.map((t) => t.y)) }));
  }, [tunes]);

  useEffect(() => {
    const c = ref.current!, g = c.getContext("2d")!, font = mono();
    view.current = { x: me.x, y: me.y, z: 1.25 };
    let raf = 0;
    const at = (t: { x: number; y: number }): [number, number] => {
      const v = view.current, w = c.clientWidth, h = c.clientHeight, s = Math.max(w, h * 2.2) * v.z;
      return [w / 2 + (t.x - v.x) * s, h / 2 + (t.y - v.y) * s * 0.5];
    };
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const r = Math.min(2, devicePixelRatio), w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) [c.width, c.height] = [Math.round(w * r), Math.round(h * r)];
      g.setTransform(r, 0, 0, r, 0, 0);
      g.clearRect(0, 0, w, h);
      for (const t of tunes) {
        const [x, y] = at(t);
        if (x < -4 || y < -4 || x > w + 4 || y > h + 4) continue;
        g.fillStyle = t.page ? "rgba(214,207,192,.62)" : "#fff";
        const s = (t.page ? 2 : 3.4) * Math.min(2, Math.sqrt(view.current.z));
        g.fillRect(x - s / 2, y - s / 2, s, s);
      }
      g.textAlign = "center";
      g.font = `500 10px ${font}`;
      g.fillStyle = "rgba(255,255,255,.72)";
      const put: [number, number][] = [];
      for (const a of areas) {
        const [x, y] = at(a);
        if (put.some(([p, q]) => Math.abs(p - x) < 80 && Math.abs(q - y) < 14)) continue;
        put.push([x, y]);
        g.fillText(a.name.toUpperCase(), x, y);
      }
      const [x, y] = at(me), beat = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : (now / 1400) % 1;
      g.strokeStyle = AMBER;
      g.globalAlpha = 1 - beat;
      g.beginPath();
      g.arc(x, y, 5 + beat * 16, 0, 7);
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = AMBER;
      g.beginPath();
      g.arc(x, y, 4.5, 0, 7);
      g.fill();
      g.font = `700 11px ${font}`;
      g.textAlign = "left";
      g.fillText(title.toUpperCase(), x + 11, y + 4);
      const o = over.current;
      if (o) {
        const [p, q] = at(o), s = `${o.title}, ${o.artist}`, tw = g.measureText(s).width, left = Math.min(p + 8, w - tw - 14);
        g.fillStyle = "rgba(5,5,5,.86)";
        g.fillRect(left - 5, q - 21, tw + 10, 17);
        g.fillStyle = "#f3efe5";
        g.fillText(s, left, q - 9);
        g.strokeStyle = "#fff";
        g.strokeRect(p - 4, q - 4, 8, 8);
      }
    };
    raf = requestAnimationFrame(draw);
    const find = (e: PointerEvent | WheelEvent) => {
      const b = c.getBoundingClientRect(), mx = ((e.clientX - b.left) / b.width) * c.clientWidth, my = ((e.clientY - b.top) / b.height) * c.clientHeight;
      let best: Tune | null = null, d = 14;
      for (const t of tunes) {
        const [p, q] = at(t), k = Math.hypot(p - mx, q - my);
        if (k < d) [best, d] = [t, k];
      }
      return best;
    };
    const move = (e: PointerEvent) => {
      const p = drag.current;
      if (p) {
        const s = Math.max(c.clientWidth, c.clientHeight * 2.2) * view.current.z, dx = e.clientX - p.x, dy = e.clientY - p.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true;
        if (p.moved) {
          view.current.x -= dx / s;
          view.current.y -= dy / (s * 0.5);
          [p.x, p.y] = [e.clientX, e.clientY];
        }
      }
      over.current = find(e);
      c.style.cursor = over.current ? "pointer" : "grab";
    };
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, moved: false };
    };
    const up = (e: PointerEvent) => {
      if (drag.current && !drag.current.moved) onPick(find(e));
      drag.current = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.current.z = Math.max(0.8, Math.min(14, view.current.z * Math.exp(-e.deltaY * 0.0015)));
    };
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointerup", up);
    c.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("wheel", wheel);
    };
  }, [tunes, me, areas, title, onPick]);
  return <canvas ref={ref} className="map" role="img" aria-label={`Map of ${tunes.length} songs. ${title} sits among its nearest neighbours.`} />;
}
