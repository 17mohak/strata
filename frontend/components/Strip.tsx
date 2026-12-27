"use client";
import { useRef } from "react";
import type { Stem } from "@/lib/engine/types";
import { COLOUR } from "@/lib/screen/palette";
import { controls, deck } from "@/lib/state/deck";
import { setGuestStrip, stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { Fader } from "./Fader";
import { Key } from "./Key";
import { useTick } from "./tick";

const SEGMENTS = 16;
/** dBFS at the foot of each segment, closer together near the top as on a real bridge */
const SCALE = [-48, -42, -36, -31, -27, -23, -20, -17, -14, -11.5, -9, -7, -5, -3, -1.5, -0.3];

/** Stereo segmented meter fed by the audio thread, after the fader. */
function Vu({ stem }: { stem: Stem }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useRef({ v: [-90, -90], hold: [-90, -90], since: [0, 0], key: "" });
  useTick((now, dt) => {
    const c = ref.current;
    if (!c) return;
    const guest = stack.get().hand === "b", m = guest ? controls.guestLevel(stem) : controls.level(stem), s = st.current;
    // RMS plus a crest allowance reads like a peak programme meter
    [m.l, m.r].forEach((x, i) => {
      const db = x > 1e-5 ? 20 * Math.log10(x) + 9 : -90;
      s.v[i] = db > s.v[i] ? s.v[i] + (db - s.v[i]) * 0.6 : Math.max(db, s.v[i] - 38 * dt);
      if (s.v[i] >= s.hold[i]) [s.hold[i], s.since[i]] = [s.v[i], now];
      else if (now - s.since[i] > 900) s.hold[i] -= 30 * dt;
    });
    const w = Math.round(c.clientWidth * devicePixelRatio), h = Math.round(c.clientHeight * devicePixelRatio);
    const lit = (db: number) => SCALE.filter((x) => db >= x).length;
    const key = `${w}${lit(s.v[0])},${lit(s.v[1])},${lit(s.hold[0])},${lit(s.hold[1])}`;
    if (key === s.key) return;
    s.key = key;
    if (c.width !== w) [c.width, c.height] = [w, h];
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    const gap = h * 0.012, sh = (h - gap * (SEGMENTS + 1)) / SEGMENTS, cw = w * 0.38, colour = COLOUR[stem];
    for (let ch = 0; ch < 2; ch++) {
      const x = ch ? w - cw - w * 0.06 : w * 0.06, n = lit(s.v[ch]), top = lit(s.hold[ch]);
      for (let i = 0; i < SEGMENTS; i++) {
        const y = h - (i + 1) * (sh + gap), on = i < n || i === top - 1, hot = i >= SEGMENTS - 2;
        g.shadowBlur = on ? sh * 0.9 : 0;
        g.shadowColor = hot ? "#ff3b30" : colour;
        g.globalAlpha = on ? 1 : 0.13;
        g.fillStyle = hot ? "#ff3b30" : colour;
        g.fillRect(x, y, cw, sh);
        if (on) {
          g.shadowBlur = 0;
          g.globalAlpha = 0.45;
          g.fillStyle = "#fff";
          g.fillRect(x + cw * 0.12, y + sh * 0.16, cw * 0.76, sh * 0.26);
        }
      }
    }
    g.globalAlpha = 1;
    g.shadowBlur = 0;
  });
  return <canvas ref={ref} className="vu" aria-hidden />;
}

export function Strip({ stem, index }: { stem: Stem; index: number }) {
  const guest = useStore(stack, (s) => s.hand === "b"), theirs = useStore(stack, (s) => s.strips[stem]), ours = useStore(deck, (s) => s.strips[stem]);
  const strip = guest ? theirs : ours;
  const open = useStore(deck, (s) => s.phase === "open" || s.phase === "cracking");
  const name = stem.toUpperCase();
  return (
    <section className={`strip ${open ? "" : "asleep"}`} aria-label={`${name} channel`} style={{ "--c": COLOUR[stem] } as React.CSSProperties}>
      <h2>{name}</h2>
      <div className="well"><Vu stem={stem} /></div>
      <Fader value={strip.level} onChange={(v) => (guest ? setGuestStrip(stem, { level: v }) : controls.setLevel(stem, v))} label={`${name} level`} art={stem} disabled={!open} />
      <div className="keys">
        <Key size="s" tone={stem} lit={strip.solo} disabled={!open} aria-pressed={strip.solo} aria-label={`Solo ${name}`} title={`Solo (${index})`} onClick={(e) => (guest ? setGuestStrip(stem, { solo: !strip.solo }) : controls.solo(stem, e.altKey))}>S</Key>
        <Key size="s" tone="red" lit={strip.mute} disabled={!open} aria-pressed={strip.mute} aria-label={`Mute ${name}`} title={`Mute (Shift ${index})`} onClick={() => (guest ? setGuestStrip(stem, { mute: !strip.mute }) : controls.mute(stem))}>M</Key>
      </div>
    </section>
  );
}
