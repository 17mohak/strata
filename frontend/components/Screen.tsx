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
import { Told } from "./Told";

/** The glass. Holds the WebGL stage, the text overlay, and every gesture made on the picture. */
export function Screen({ lanes = false, names = false, onTap }: { /** four lanes above four faders, for an upright phone */ lanes?: boolean; names?: boolean; onTap?: () => void } = {}) {
  const host = useRef<HTMLDivElement>(null), gl = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | Flat | null>(null), overlay = useRef<Overlay | null>(null);
  const [failed, setFailed] = useState(false);
  const [event, setEvent] = useState<SongEvent | null>(null);
  const [fps, setFps] = useState<string | null>(null);
  const view = useStore(deck, (s) => s.view), phase = useStore(deck, (s) => s.phase), song = useStore(deck, (s) => s.song);
  const why = useStore(deck, (s) => s.why), work = useStore(deck, (s) => s.work), notice = useStore(deck, (s) => s.notice), ask = useStore(deck, (s) => s.ask);
  const look = useStore(deck, (s) => s.look), demo = song?.demo;

  const form = useRef({ lanes, names });
  useEffect(() => {
    form.current = { lanes, names };
    if (stage.current) stage.current.lanes = lanes;
    if (overlay.current) overlay.current.names = names;
  }, [lanes, names]);

  useEffect(() => {
    try {
      if (localStorage.getItem("strata-look") === "glass") deck.set({ look: "glass" });
    } catch {}
  }, []);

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
        // no WebGL: the close-up is the only view there is
        st = new Flat();
        setFailed(true);
        deck.set({ view: "section" });
      }
      stage.current = st;
      st.lanes = form.current.lanes;
      overlay.current!.names = form.current.names;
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

  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      const st = stage.current, dur = deck.get().total;
      if (!st || !dur) return;
      e.preventDefault();
      if (deck.get().view === "deck") return st.dolly(e.deltaY);
      const close = overlay.current!.close, side = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (side) controls.seek(Math.max(0, Math.min(dur, controls.position + ((e.deltaX || e.deltaY) / el.clientWidth) * close.span)));
      else close.zoom(e.deltaY);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const spot = (e: React.PointerEvent) => {
    const r = host.current!.getBoundingClientRect();
    return overlay.current!.close.timeAt(e.clientX - r.left, e.clientY - r.top, r.width);
  };
  /** every finger on the glass, and how far apart two of them were */
  const fingers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef(0);
  const apart = () => {
    const [a, b] = [...fingers.current.values()];
    return Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
  };
  const lift = (id: number) => {
    fingers.current.delete(id);
    pinch.current = 0;
  };
  const press = useRef<{ x: number; y: number; t: number; strip: boolean; moved: boolean; from: number } | null>(null);

  return (
    <div
      ref={host}
      className={`glass-inner view-${view} ${lanes ? "lanes" : ""}`}
      onPointerDown={(e) => {
        if (!stage.current || !song?.duration || e.button !== 0 || (e.target as HTMLElement).closest("a,button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.current.size > 1) {
          // a second finger makes it a pinch, so whatever the first one began is off
          press.current = null;
          stage.current.release();
          overlay.current?.close.select(null);
          pinch.current = fingers.current.size === 2 ? apart() : 0;
          return;
        }
        const at = spot(e);
        press.current = { x: e.clientX, y: e.clientY, t: at.time, strip: view === "section" && at.strip, moved: false, from: controls.position };
        if (view === "deck") stage.current.grab();
        else if (at.strip) controls.seek(at.time);
      }}
      onPointerMove={(e) => {
        const p = press.current, st = stage.current, o = overlay.current?.close;
        if (!st || !o) return;
        const was = fingers.current.get(e.pointerId);
        if (was) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current) {
          const now = apart(), wheel = -Math.log(now / pinch.current) / 0.0013;
          pinch.current = now;
          return view === "deck" ? st.dolly(wheel) : o.zoom(wheel);
        }
        o.point(view === "section" && !spot(e).strip ? e.clientX - host.current!.getBoundingClientRect().left : null);
        if (!p) return;
        if (p.strip) return controls.seek(((e.clientX - host.current!.getBoundingClientRect().left) / host.current!.clientWidth) * deck.get().total);
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 5) p.moved = true;
        if (view === "deck" && lanes) {
          // the road is pulled along by the finger
          if (p.moved) controls.seek(Math.max(0, p.from + ((e.clientY - p.y) / host.current!.clientHeight) * st.reach * 0.8));
          return;
        }
        if (view === "deck") return st.drag(e.clientX - (was?.x ?? e.clientX), e.clientY - (was?.y ?? e.clientY));
        const g = deck.get().analysis?.grid;
        if (p.moved && g) {
          // loops start and end on bar lines, whichever way you drag
          const [a, b] = [p.t, spot(e).time].sort((x, y) => x - y);
          let i = nearestBar(g, a);
          if (barTime(g, i) > a && i > 0) i--;
          const j = Math.max(i + 1, nearestBar(g, b));
          o.select({ a: barTime(g, i), b: barTime(g, j) });
        }
      }}
      onPointerUp={(e) => {
        lift(e.pointerId);
        const p = press.current, o = overlay.current?.close, g = deck.get().analysis?.grid;
        press.current = null;
        stage.current?.release();
        if (!p || !o || p.strip) return;
        if (o.drag && g) {
          const i = nearestBar(g, o.drag.a);
          controls.setLoop({ bar: i, bars: nearestBar(g, o.drag.b) - i });
          o.select(null);
        } else if (!p.moved && view === "section") controls.seek(p.t);
        else if (!p.moved) onTap?.();
      }}
      onPointerCancel={(e) => {
        lift(e.pointerId);
        press.current = null;
        stage.current?.release();
        overlay.current?.close.select(null);
      }}
      onPointerLeave={() => {
        overlay.current?.close.point(null);
      }}
      onDoubleClick={() => {
        const st = stage.current;
        if (!st) return;
        if (view === "deck") st.home();
        else overlay.current!.close.home();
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
          {song?.source === "file" && /^(Fetching the splitter|Setting up|Loading the splitter|Splitting)/.test(work.text) && <Told />}
          {work.progress !== null && <i style={{ transform: `scaleX(${work.progress})` }} />}
        </div>
      )}
      {!work && event && (
        <div className="readout caption">
          <b>{dryLine(event)}</b>
          {why && whyLine(event) && <span>{whyLine(event)}</span>}
        </div>
      )}
      {view === "deck" && !failed && song && !lanes && (
        <div className="look" role="radiogroup" aria-label="What the layers are made of">
          {(["rock", "glass"] as const).map((l) => <button key={l} type="button" role="radio" aria-checked={look === l} onClick={() => {
            controls.sound("detent");
            controls.setLook(l);
          }}>{l.toUpperCase()}</button>)}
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
