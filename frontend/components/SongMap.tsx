"use client";
import { useRef } from "react";
import type { Relief } from "@/lib/engine/types";
import { AMBER, COLOUR, LAYERS } from "@/lib/screen/palette";
import { audible, controls, deck } from "@/lib/state/deck";
import { stack } from "@/lib/state/stack";
import { useTick } from "./tick";

/** The whole song in a finger's width: one line per layer, drops and sections marked, what has been played lit up. */
export function SongMap() {
  const ref = useRef<HTMLCanvasElement>(null), was = useRef(""), of = useRef<Relief | null>(null), full = useRef<HTMLCanvasElement | null>(null);
  useTick(() => {
    const c = ref.current;
    if (!c) return;
    // turned over, it shows the second song where it lies on the first one's clock
    const both = stack.get(), s = both.hand === "b" && both.guest ? { ...deck.get(), relief: both.relief, analysis: both.marks, strips: both.strips } : deck.get(), r = Math.min(3, devicePixelRatio), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r), total = s.total || 1;
    const open = s.phase === "open" || s.phase === "cracking", on = LAYERS.map((l) => !open || audible(s.strips, l)), at = Math.round((controls.position / total) * w);
    const shape = `${w}x${h},${open},${on},${s.splitUpTo === total},${s.analysis?.events.length}`, key = `${shape},${at},${s.loop?.bar},${s.loop?.bars}`;
    if (key === was.current && of.current === s.relief) return;
    const redraw = !full.current || of.current !== s.relief || !was.current.startsWith(shape + ",");
    was.current = key;
    of.current = s.relief;
    if (redraw) {
      const f = (full.current ??= document.createElement("canvas")), row = h / 4, step = Math.max(2, Math.round(r));
      [f.width, f.height] = [w, h];
      const g = f.getContext("2d")!;
      const x = (t: number) => Math.round((t / total) * w);
      if (s.relief) LAYERS.forEach((name, i) => {
        const l = s.relief!.level[name], n = l.length, wide = x(l.length / s.relief!.rate);
        g.fillStyle = open ? COLOUR[name] : AMBER;
        g.globalAlpha = on[i] ? 1 : 0.16;
        for (let px = 0; px < wide; px += step) {
          let v = 0;
          for (let j = Math.floor((px / wide) * n); j < Math.min(n, ((px + step) / wide) * n); j++) if (l[j] > v) v = l[j];
          const y = v > 0.004 ? Math.max(r * 0.7, v ** 0.6 * (row - r * 0.6)) : 0;
          g.fillRect(px, (i + 0.5) * row - y / 2, step - r * 0.35, y);
        }
      });
      g.globalAlpha = 1;
      for (const q of s.analysis?.sections.slice(1) ?? []) {
        g.fillStyle = "#0b0704";
        g.fillRect(x(q.start) - r * 0.5, 0, r, h);
      }
      for (const e of s.analysis?.events ?? []) if (e.kind === "drop") {
        g.fillStyle = "#fff3e0";
        g.fillRect(x(e.time) - r * 0.6, 0, r * 1.2, h);
      }
    }
    if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    g.globalAlpha = 0.6;
    g.drawImage(full.current!, 0, 0);
    g.globalAlpha = 1;
    if (at > 0) g.drawImage(full.current!, 0, 0, at, h, 0, 0, at, h);
    if (s.loop && s.analysis) {
      const [a, b] = controls.loopRange(s.loop).map((t) => (t / total) * w);
      g.fillStyle = "#ff8a1f55";
      g.fillRect(a, 0, Math.max(2, b - a), h);
    }
    g.fillStyle = "#fff";
    g.fillRect(Math.max(0, at - r), 0, r * 2, h);
  });
  return <canvas ref={ref} className="songmap" aria-hidden />;
}
