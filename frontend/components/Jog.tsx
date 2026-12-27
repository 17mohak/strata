"use client";
import { useEffect, useRef } from "react";
import { barTime, nearestBar } from "@/lib/engine/metre";
import { AMBER, COLOUR, LAYERS } from "@/lib/screen/palette";
import { audible, controls, deck } from "@/lib/state/deck";
import { useTick } from "./tick";

/** One turn of the platter is 1.8 s of song, as at 33 1/3 rpm. */
const TURN = 1.8;
const RIDGES = 60, FRAMES = 12;

export function Jog() {
  const metal = useRef<HTMLCanvasElement>(null), eye = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLImageElement | null>(null);
  const drawn = useRef(-1);
  const hand = useRef<{ angle: number; moved: number; at: number; rate: number } | null>(null);
  const spin = useRef<number | null>(null); // speed left over after a flick
  const notch = useRef(0);
  const levels = useRef([0, 0, 0, 0]);

  useEffect(() => {
    const im = new Image();
    im.src = "/hw/jog.webp";
    im.onload = () => {
      sheet.current = im;
      drawn.current = -1;
    };
    const el = metal.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      controls.sound("detent");
      const a = deck.get().analysis;
      controls.seek(controls.position + Math.sign(e.deltaY || e.deltaX) * (a ? 60 / a.grid.bpm : 0.5));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  function drawMetal(angle: number) {
    const c = metal.current, im = sheet.current;
    if (!c || !im) return;
    const size = Math.round(c.clientWidth * devicePixelRatio);
    if (Math.abs(drawn.current - angle) < 0.0005 && c.width === size) return;
    if (c.width !== size) c.width = c.height = size;
    drawn.current = angle;
    const g = c.getContext("2d")!, w = im.width / 4, ridge = (2 * Math.PI) / RIDGES;
    // clockwise on screen is a negative angle in the render
    const f = (((Math.floor((-angle / ridge) * FRAMES) % FRAMES) + FRAMES) % FRAMES);
    g.clearRect(0, 0, size, size);
    g.drawImage(im, (f % 4) * w, Math.floor(f / 4) * w, w, w, 0, 0, size, size);
    // painted position mark: flat paint does not catch light, so it can simply turn
    const u = size / 310;
    g.save();
    g.translate(size / 2, size / 2);
    g.rotate(angle);
    g.fillStyle = "rgba(0,0,0,.55)";
    g.beginPath();
    g.roundRect(-2.6 * u, -101.5 * u, 5.2 * u, 27 * u, 2.6 * u);
    g.fill();
    g.fillStyle = AMBER;
    g.shadowColor = AMBER;
    g.shadowBlur = 9 * u;
    g.beginPath();
    g.roundRect(-1.7 * u, -100.5 * u, 3.4 * u, 25 * u, 1.7 * u);
    g.fill();
    g.restore();
  }

  /** The glass eye: one ring per layer, like a drilled core, with the bar and beat in the middle. */
  function drawEye(pos: number) {
    const c = eye.current;
    if (!c) return;
    const size = Math.round(c.clientWidth * devicePixelRatio);
    if (c.width !== size) c.width = c.height = size;
    const g = c.getContext("2d")!, s = deck.get(), r = size / 2;
    g.clearRect(0, 0, size, size);
    g.save();
    g.translate(r, r);
    const grid = s.analysis?.grid, open = s.phase === "open" || s.phase === "cracking";
    LAYERS.forEach((name, i) => {
      const m = controls.level(name), v = Math.min(1, Math.max(m.l, m.r) * 3.2);
      levels.current[i] += (v - levels.current[i]) * (v > levels.current[i] ? 0.6 : 0.14);
      const rad = r * (0.86 - i * 0.105), on = audible(s.strips, name);
      g.lineWidth = r * 0.075;
      g.strokeStyle = open ? COLOUR[name] : "#8b8780";
      g.globalAlpha = open && !on ? 0.12 : 0.22 + 0.78 * levels.current[i];
      g.beginPath();
      g.arc(0, 0, rad, 0, 2 * Math.PI);
      g.stroke();
      if (s.song?.duration) {
        g.globalAlpha = 0.9;
        g.lineWidth = r * 0.02;
        g.strokeStyle = "#fff";
        const a = (pos / s.song.duration) * 2 * Math.PI - Math.PI / 2;
        g.beginPath();
        g.moveTo(Math.cos(a) * (rad - r * 0.045), Math.sin(a) * (rad - r * 0.045));
        g.lineTo(Math.cos(a) * (rad + r * 0.045), Math.sin(a) * (rad + r * 0.045));
        g.stroke();
      }
    });
    g.globalAlpha = 1;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = AMBER;
    g.shadowColor = AMBER;
    g.shadowBlur = r * 0.12;
    if (grid?.downbeats.length) {
      let bar = nearestBar(grid, pos);
      if (barTime(grid, bar) > pos + 0.03) bar--;
      const len = barTime(grid, bar + 1) - barTime(grid, bar);
      const beat = Math.min(grid.beatsPerBar - 1, Math.max(0, Math.floor(((pos - barTime(grid, bar) + 0.03) / len) * grid.beatsPerBar)));
      g.font = `700 ${r * 0.4}px ${mono()}`;
      g.fillText(String(Math.max(0, bar + 1)), 0, -r * 0.03);
      const n = grid.beatsPerBar;
      for (let i = 0; i < n; i++) {
        g.globalAlpha = i === beat ? 1 : 0.22;
        g.beginPath();
        g.arc((i - (n - 1) / 2) * r * 0.14, r * 0.27, r * 0.036, 0, 2 * Math.PI);
        g.fill();
      }
    }
    g.restore();
  }

  useTick((now, dt) => {
    const h = hand.current;
    if (h) {
      const rate = h.moved / (2 * Math.PI) / Math.max(0.004, (now - h.at) / 1000) * TURN;
      h.rate += (rate - h.rate) * 0.5;
      h.moved = 0;
      h.at = now;
      controls.player.turn(h.rate);
    } else if (spin.current !== null) {
      const goal = deck.get().playing ? 1 : 0;
      spin.current = goal + (spin.current - goal) * Math.exp(-dt * 3.4);
      if (Math.abs(spin.current - goal) < 0.03) {
        spin.current = null;
        controls.player.touch(false);
      } else controls.player.turn(spin.current);
    }

    const pos = controls.position, angle = ((pos / TURN) * 2 * Math.PI) % (2 * Math.PI);
    // a soft tick as each group of ridges passes under the finger
    const n = Math.floor((angle / (2 * Math.PI)) * 24);
    if (h && n !== notch.current) controls.sound("detent");
    notch.current = n;
    drawMetal(angle);
    drawEye(pos);
  });

  const angleAt = (e: React.PointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect();
    return Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2);
  };
  return (
    <div className="jog">
      <canvas
        ref={metal}
        role="slider"
        tabIndex={0}
        aria-label="Jog wheel: position in the song"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        aria-valuetext="Arrow keys move one beat, with Shift one bar"
        onPointerDown={(e) => {
          if (!deck.get().song) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          spin.current = null;
          hand.current = { angle: angleAt(e), moved: 0, at: performance.now(), rate: controls.rate };
          controls.player.touch(true);
        }}
        onPointerMove={(e) => {
          const h = hand.current;
          if (!h) return;
          const a = angleAt(e), d = Math.atan2(Math.sin(a - h.angle), Math.cos(a - h.angle));
          h.angle = a;
          h.moved += d;
        }}
        onPointerUp={() => {
          spin.current = hand.current?.rate ?? 0;
          hand.current = null;
        }}
        onPointerCancel={() => {
          spin.current = 0;
          hand.current = null;
        }}
        onKeyDown={(e) => {
          const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          if (!dir) return;
          e.preventDefault();
          e.stopPropagation();
          const a = deck.get().analysis;
          controls.sound("detent");
          if (e.shiftKey) controls.jumpBars(dir);
          else controls.seek(controls.position + (dir * 60) / (a?.grid.bpm ?? 120));
        }}
      />
      <canvas ref={eye} className="eye" aria-hidden />
    </div>
  );
}

let family = "";
export const mono = () => (family ||= getComputedStyle(document.documentElement).getPropertyValue("--mono") || "monospace");
