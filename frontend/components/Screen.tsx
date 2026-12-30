"use client";
import { useEffect, useRef, useState } from "react";
import { barTime, nearestBar } from "@/lib/engine/metre";
import type { SongEvent } from "@/lib/engine/types";
import { Display } from "@/lib/screen/display";
import { controls, deck } from "@/lib/state/deck";
import { DEMOS } from "@/lib/state/demos";
import { mash } from "@/lib/state/mash";
import { stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { clock, dryLine, whyLine } from "@/lib/text";
import { setRecordSource } from "@/lib/work/record";
import { MashBar } from "./MashBar";
import { Told } from "./Told";

/** The glass. Holds the display and every gesture made on it. */
export function Screen({ names = false, onTap }: { /** write the layer names where no faders below do it */ names?: boolean; onTap?: () => void } = {}) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), display = useRef<Display | null>(null);
  const [event, setEvent] = useState<SongEvent | null>(null);
  const [fps, setFps] = useState<string | null>(null);
  const view = useStore(deck, (s) => s.view), phase = useStore(deck, (s) => s.phase), song = useStore(deck, (s) => s.song);
  const why = useStore(deck, (s) => s.why), busy = useStore(deck, (s) => s.work), notice = useStore(deck, (s) => s.notice), ask = useStore(deck, (s) => s.ask);
  const fitting = useStore(mash, (s) => s.work), mashed = useStore(mash, (s) => s.stage !== "off" && s.stage !== "loading"), guest = useStore(stack, (s) => s.guest?.id);
  const work = busy ?? (fitting && { ...fitting, eta: null, device: null }), demos = [song?.demo, DEMOS.find((d) => d.id === guest)].filter((d) => !!d), named = useRef(names);
  useEffect(() => {
    // on glass that is not wide the bar lies under the tubes
    const bar = mashed ? host.current?.querySelector<HTMLElement>(".mashbar") : null;
    if (display.current) display.current.foot = bar && getComputedStyle(bar).display !== "none" && getComputedStyle(bar).bottom === "0px" ? bar.offsetHeight : 0;
  }, [mashed, names]);
  useEffect(() => {
    named.current = names;
    if (display.current) display.current.names = names;
  }, [names]);

  useEffect(() => {
    const showFps = new URLSearchParams(location.search).has("fps"), d = (display.current = new Display(host.current!, canvas.current!));
    let shown: SongEvent | null = null, count = 0;
    d.names = named.current;
    setRecordSource(d);
    if (showFps) Object.assign(window, { stage: d, strata: { controls, deck, stack, mash } }); // handles for testing by hand
    d.onFrame = (v) => {
      // the caption: the latest moment, for as long as four bars after it
      const a = deck.get().analysis;
      let e: SongEvent | null = null;
      if (a && deck.get().phase === "open") {
        const hold = (4 * 60 * a.grid.beatsPerBar) / a.grid.bpm;
        for (const x of a.events) if (x.time <= v.play + 0.05 && v.play < x.time + hold && (!e || x.time > e.time || x.kind === "drop")) e = x;
      }
      if (e !== shown) setEvent((shown = e));
      if (showFps && ++count % 20 === 0) setFps(`${d.fps.toFixed(0)} FPS · ${d.cost.toFixed(1)} MS · ${controls.player.gaps ?? "?"} GAPS`);
    };
    return () => {
      d.dispose();
      display.current = null;
      setRecordSource(null);
    };
  }, []);

  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      const close = display.current?.close, dur = deck.get().total;
      if (!close || !dur) return;
      e.preventDefault();
      if (deck.get().view === "deck") return;
      const side = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (side) controls.seek(Math.max(0, Math.min(dur, controls.position + ((e.deltaX || e.deltaY) / el.clientWidth) * close.span)));
      else close.zoom(e.deltaY);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const spot = (e: React.PointerEvent) => {
    const r = host.current!.getBoundingClientRect();
    return display.current!.close.timeAt(e.clientX - r.left, e.clientY - r.top, r.width);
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
  const press = useRef<{ x: number; y: number; t: number; strip: boolean; map: boolean; moved: boolean; from: number } | null>(null);

  return (
    <div
      ref={host}
      className={`glass-inner view-${view}`}
      onPointerDown={(e) => {
        if (!display.current || !song?.duration || e.button !== 0 || (e.target as HTMLElement).closest("a,button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.current.size > 1) {
          // a second finger makes it a pinch, so whatever the first one began is off
          press.current = null;
          display.current.close.select(null);
          pinch.current = fingers.current.size === 2 ? apart() : 0;
          return;
        }
        const at = spot(e), r = host.current!.getBoundingClientRect(), map = view === "deck" ? display.current.mapAt(e.clientX - r.left, e.clientY - r.top) : null;
        press.current = { x: e.clientX, y: e.clientY, t: at.time, strip: view === "section" && at.strip, map: map !== null, moved: false, from: controls.position };
        if (map !== null) controls.seek(map);
        else if (press.current.strip) controls.seek(at.time);
      }}
      onPointerMove={(e) => {
        const p = press.current, d = display.current, o = d?.close;
        if (!d || !o) return;
        if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current) {
          const now = apart(), wheel = -Math.log(now / pinch.current) / 0.0013;
          pinch.current = now;
          return view === "section" ? o.zoom(wheel) : undefined;
        }
        o.point(view === "section" && !spot(e).strip ? e.clientX - host.current!.getBoundingClientRect().left : null);
        if (!p) return;
        if (p.strip) return controls.seek(((e.clientX - host.current!.getBoundingClientRect().left) / host.current!.clientWidth) * deck.get().total);
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 5) p.moved = true;
        if (view === "deck") {
          const r = host.current!.getBoundingClientRect(), total = deck.get().total;
          if (p.map) controls.seek(d.mapTime(e.clientX - r.left));
          // the song is pulled along by the finger, like tape
          else if (p.moved) controls.seek(Math.max(0, Math.min(total, p.from - ((e.clientX - p.x) / r.width) * d.reach)));
          return;
        }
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
        const p = press.current, o = display.current?.close, g = deck.get().analysis?.grid;
        press.current = null;
        if (!p || !o || p.strip || p.map) return;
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
        display.current?.close.select(null);
      }}
      onPointerLeave={() => {
        display.current?.close.point(null);
      }}
      onDoubleClick={() => {
        if (view === "section") display.current?.close.home();
      }}
    >
      <canvas ref={canvas} aria-hidden />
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
      {!work && event && !mashed && (
        <div className="readout caption">
          <b>{dryLine(event)}</b>
          {why && whyLine(event) && <span>{whyLine(event)}</span>}
        </div>
      )}
      {!!demos.length && !work && (
        <p className="readout credit">
          {demos.map((demo) => <span key={demo.id}><a href={demo.sourceUrl} target="_blank" rel="noreferrer">{demo.title}, {demo.artist}</a> <a href={demo.licenceUrl} target="_blank" rel="noreferrer">{demo.licence}</a> </span>)}
        </p>
      )}
      <MashBar />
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
