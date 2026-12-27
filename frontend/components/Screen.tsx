"use client";
import { useEffect, useRef, useState } from "react";
import { barTime, nearestBar } from "@/lib/engine/metre";
import type { SongEvent } from "@/lib/engine/types";
import { Overlay } from "@/lib/screen/overlay";
import { Flat } from "@/lib/screen/flat";
import type { Stage } from "@/lib/screen/stage";
import { controls, deck } from "@/lib/state/deck";
import { useStore } from "@/lib/state/store";
import { clock, dryLine, whyLine } from "@/lib/text";
import { setRecordSource } from "@/lib/work/record";
import { mono } from "./Jog";

/** The glass. Holds the WebGL stage, the text overlay, and every gesture made on the picture. */
export function Screen() {
  const host = useRef<HTMLDivElement>(null), gl = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | Flat | null>(null), overlay = useRef<Overlay | null>(null);
  const [failed, setFailed] = useState(false);
  const [event, setEvent] = useState<SongEvent | null>(null);
  const [fps, setFps] = useState<string | null>(null);
  const view = useStore(deck, (s) => s.view), phase = useStore(deck, (s) => s.phase), song = useStore(deck, (s) => s.song);
  const why = useStore(deck, (s) => s.why), work = useStore(deck, (s) => s.work), notice = useStore(deck, (s) => s.notice), ask = useStore(deck, (s) => s.ask);
  const demo = song?.demo;

  useEffect(() => {
    let live = true, st: Stage | Flat | null = null;
    const ask = new URLSearchParams(location.search), showFps = ask.has("fps");
    overlay.current = new Overlay(over.current!, mono());
    let shown: SongEvent | null = null, count = 0;
    void import("@/lib/screen/stage").then(({ Stage }) => {
      if (!live) return;
      try {
        if (ask.get("gl") === "off") throw new Error("asked for the plain picture");
        const real = new Stage(host.current!, gl.current!);
        st = real;
        setRecordSource({ stage: real, overlay: overlay.current!, text: over.current! });
      } catch {
        // no WebGL: the flat view still shows where everything is, and the cross-section is the only view there is
        st = new Flat(host.current!);
        setFailed(true);
        deck.set({ view: "section" });
      }
      stage.current = st;
      if (showFps) Object.assign(window, { stage: st, strata: { controls, deck } }); // handles for testing by hand
      st.onFrame = (v) => {
        overlay.current!.draw(v);
        // the caption: the latest moment, for as long as four bars after it
        const a = deck.get().analysis;
        let e: SongEvent | null = null;
        if (a && deck.get().phase === "open") {
          const hold = (4 * 60 * a.grid.beatsPerBar) / a.grid.bpm;
          for (const x of a.events) if (x.time <= v.play + 0.05 && v.play < x.time + hold && (!e || x.time > e.time || x.kind === "drop")) e = x;
        }
        if (e !== shown) setEvent((shown = e));
        if (showFps && ++count % 20 === 0) setFps(`${st!.fps.toFixed(0)} FPS · ${st!.cost.toFixed(1)} MS · ${controls.player.gaps ?? "?"} GAPS`);
      };
    });
    return () => {
      live = false;
      st?.dispose();
      stage.current = null;
      setRecordSource(null);
    };
  }, []);

  // A new song starts with the whole of it in view.
  useEffect(() => {
    if (stage.current) stage.current.window = null;
  }, [song?.id]);

  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      const st = stage.current, dur = deck.get().total;
      if (!st || !dur) return;
      e.preventDefault();
      if (deck.get().view === "deck") return st.dolly(e.deltaY);
      const [a, b] = st.window ?? [0, dur], span = b - a, r = el.getBoundingClientRect();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const move = ((e.deltaX || e.deltaY) / r.width) * span;
        const a2 = Math.max(0, Math.min(dur - span, a + move));
        st.window = [a2, a2 + span];
        return;
      }
      const at = a + ((e.clientX - r.left) / r.width) * span;
      const next = Math.max(4, Math.min(dur, span * Math.exp(e.deltaY * 0.0014)));
      const a2 = Math.max(0, Math.min(dur - next, at - ((at - a) / span) * next));
      st.window = next >= dur - 0.01 ? null : [a2, a2 + next];
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const timeAt = (e: React.PointerEvent) => {
    const r = host.current!.getBoundingClientRect(), v = stage.current!.view;
    return v.t0 + ((e.clientX - r.left) / r.width) * (v.t1 - v.t0);
  };
  const press = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null);

  return (
    <div
      ref={host}
      className={`glass-inner view-${view}`}
      onPointerDown={(e) => {
        if (!stage.current || !song?.duration || e.button !== 0 || (e.target as HTMLElement).closest("a,button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, y: e.clientY, t: timeAt(e), moved: false };
        if (view === "deck") stage.current.grab();
      }}
      onPointerMove={(e) => {
        const p = press.current, st = stage.current, o = overlay.current;
        if (!st || !o) return;
        if (view === "section") o.hover = e.clientX - host.current!.getBoundingClientRect().left;
        if (!p) return;
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 5) p.moved = true;
        if (view === "deck") return st.drag(e.movementX, e.movementY);
        const g = deck.get().analysis?.grid;
        if (p.moved && g) {
          // loops start and end on bar lines, whichever way you drag
          const [a, b] = [p.t, timeAt(e)].sort((x, y) => x - y);
          let i = nearestBar(g, a);
          if (barTime(g, i) > a && i > 0) i--;
          const j = Math.max(i + 1, nearestBar(g, b));
          o.drag = { a: barTime(g, i), b: barTime(g, j) };
        }
      }}
      onPointerUp={() => {
        const p = press.current, o = overlay.current, g = deck.get().analysis?.grid;
        press.current = null;
        stage.current?.release();
        if (!p || !o) return;
        if (o.drag && g) {
          const i = nearestBar(g, o.drag.a);
          controls.setLoop({ bar: i, bars: nearestBar(g, o.drag.b) - i });
          o.drag = null;
        } else if (!p.moved && view === "section") controls.seek(p.t);
      }}
      onPointerCancel={() => {
        press.current = null;
        stage.current?.release();
        if (overlay.current) overlay.current.drag = null;
      }}
      onPointerLeave={() => {
        if (overlay.current) overlay.current.hover = null;
      }}
      onDoubleClick={() => {
        const st = stage.current;
        if (!st) return;
        if (view === "deck") st.home();
        else st.window = null;
      }}
    >
      <canvas ref={gl} className="gl" aria-hidden />
      <canvas ref={over} className="over" aria-hidden />
      {failed && <p className="readout plain">3D graphics are turned off in this browser, so this is the plain view. Everything else works.</p>}
      {phase === "empty" && <p className="readout centre">Drop a song on the deck, or open the crate.</p>}
      {work && (
        <div className="readout work" role="status">
          <b>{work.text.toUpperCase()}{work.progress !== null && !work.text.includes("MB") ? ` ${Math.round(work.progress * 100)}%` : ""}</b>
          {work.eta !== null && work.eta > 1 && <span>{clock(work.eta)} left</span>}
          {work.device && <span>{work.device.kind === "gpu" ? `on your graphics chip${work.device.name ? ` (${work.device.name})` : ""}` : `on your processor, ${work.device.threads} threads. A browser with WebGPU is several times faster.`}</span>}
          {work.progress !== null && <i style={{ transform: `scaleX(${work.progress})` }} />}
        </div>
      )}
      {!work && event && (
        <div className="readout caption">
          <b>{dryLine(event)}</b>
          {why && whyLine(event) && <span>{whyLine(event)}</span>}
        </div>
      )}
      {demo && !work && (
        <p className="readout credit">
          <a href={demo.sourceUrl} target="_blank" rel="noreferrer">{demo.title}, {demo.artist}</a> <a href={demo.licenceUrl} target="_blank" rel="noreferrer">{demo.licence}</a>
        </p>
      )}
      {ask && (
        <div className="readout ask-box" role="alertdialog" aria-label="A question">
          <p>{ask.text}</p>
          <div>{ask.keys.map((k) => <button key={k.name} type="button" className="flatkey" onClick={() => {
            controls.sound("press");
            k.go();
          }}>{k.name}</button>)}</div>
        </div>
      )}
      {notice && <p className="readout notice" role="alert">{notice}</p>}
      {fps && <p className="readout fps">{fps}</p>}
    </div>
  );
}
