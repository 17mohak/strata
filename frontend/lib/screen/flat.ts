/** The cross-section without WebGL: the same layers and clock, drawn plainly in 2D. Seeking, zooming and loops work as usual. */
import type { Relief } from "../engine/types.ts";
import { audible, controls, deck, taper } from "../state/deck.ts";
import { COLOUR, LAYERS } from "./palette.ts";
import type { View } from "./stage.ts";

export class Flat {
  window: [number, number] | null = null;
  view: View = { t0: 0, t1: 1, play: 0, stack: 0, section: 1, open: 1, fly: 0, project: () => null };
  onFrame: (v: View, dt: number) => void = () => {};
  fps = 60;
  cost = 0;
  private raf = 0;
  private last = 0;
  private g: CanvasRenderingContext2D;
  private readonly canvas: HTMLCanvasElement;

  constructor(host: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    host.prepend(this.canvas);
    this.g = this.canvas.getContext("2d")!;
    this.raf = requestAnimationFrame(this.frame);
  }
  dispose() {
    cancelAnimationFrame(this.raf);
    this.canvas.remove();
  }
  grab() {}
  drag() {}
  release() {}
  dolly() {}
  home() {}

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.016), { canvas: c, g } = this, s = deck.get();
    if (s.view !== "section" || s.fly) deck.set({ view: "section", fly: false }); // the only view there is
    if (now > this.last) this.fps += (1 / dt - this.fps) * 0.05;
    this.last = now;
    const r = Math.min(2, devicePixelRatio), w = c.clientWidth, h = c.clientHeight, [t0, t1] = this.window ?? [0, s.total || 1];
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) [c.width, c.height] = [Math.round(w * r), Math.round(h * r)];
    g.setTransform(r, 0, 0, r, 0, 0);
    g.fillStyle = "#050606";
    g.fillRect(0, 0, w, h);
    if (s.relief) this.layers(s.relief, t0, t1, w, h);
    Object.assign(this.view, { t0, t1, play: controls.position });
    this.onFrame(this.view, dt);
  };

  private layers(relief: Relief, t0: number, t1: number, w: number, h: number) {
    const { g } = this, s = deck.get(), open = s.phase === "open" || s.phase === "cracking", step = 3, n = Math.ceil(w / step) + 1, base = new Float32Array(n), foot = h - 20;
    for (const name of [...LAYERS].reverse()) {
      const l = relief.level[name], on = !open || audible(s.strips, name), gain = open ? (on ? 0.15 + 0.85 * taper(s.strips[name].level) : 0.12) : 1;
      g.beginPath();
      for (let i = 0; i < n; i++) g[i ? "lineTo" : "moveTo"](i * step, foot - base[i]);
      for (let i = n - 1; i >= 0; i--) {
        const from = Math.floor((t0 + ((i * step) / w) * (t1 - t0)) * relief.rate), to = Math.max(from + 1, Math.floor((t0 + (((i + 1) * step) / w) * (t1 - t0)) * relief.rate));
        let v = 0, k = 0;
        for (let x = Math.max(0, from); x < Math.min(l.length, to); x += Math.max(1, (to - from) >> 5), k++) v += l[x];
        base[i] += (3 + (v / Math.max(1, k)) ** 0.62 * h * 0.27) * gain;
        g.lineTo(i * step, foot - base[i]);
      }
      g.closePath();
      g.globalAlpha = on ? 0.82 : 0.3;
      g.fillStyle = open ? COLOUR[name] : "#6f6c66";
      g.fill();
    }
    g.globalAlpha = 1;
  }
}
