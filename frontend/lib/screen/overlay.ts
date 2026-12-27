/** Text and rulers over the main screen, drawn crisply in 2D on top of the glass picture. */
import { barTime, nearestBar } from "../engine/metre.ts";
import type { SongEvent } from "../engine/types.ts";
import { controls, deck, type DeckState } from "../state/deck.ts";
import { stack } from "../state/stack.ts";
import { clock } from "../text.ts";
import { AMBER, COLOUR, LAYERS, RED } from "./palette.ts";
import type { View } from "./stage.ts";

const DIM = "#9a958b";
const LABEL: Record<string, string> = { vocals: "VOCALS", other: "OTHER", bass: "BASS", drums: "DRUMS" };

export interface Drag {
  a: number;
  b: number;
}

export class Overlay {
  private g: CanvasRenderingContext2D;
  drag: Drag | null = null;
  hover: number | null = null;
  /** fixed size while recording, and how much larger its text is drawn */
  film: { w: number; h: number; text: number } | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly font: string;

  constructor(canvas: HTMLCanvasElement, font: string) {
    this.canvas = canvas;
    this.font = font;
    this.g = canvas.getContext("2d")!;
  }

  private text(s: string, x: number, y: number, colour: string, size = 10, weight = 700, align: CanvasTextAlign = "left") {
    const { g } = this;
    g.font = `${weight} ${size * (this.film?.text ?? 1)}px ${this.font}`;
    g.textAlign = align;
    g.fillStyle = "rgba(0,0,0,.75)";
    g.fillText(s, x + 1, y + 1);
    g.fillStyle = colour;
    g.fillText(s, x, y);
  }

  draw(v: View) {
    const { canvas, g, film } = this, r = film ? 1 : Math.min(2, devicePixelRatio), w = film?.w ?? canvas.clientWidth, h = film?.h ?? canvas.clientHeight;
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    g.textBaseline = "alphabetic";
    const s = deck.get();
    if (!s.song?.duration) return;
    if (v.section > 0.6) {
      g.globalAlpha = (v.section - 0.6) / 0.4;
      this.section(v, s, w, h);
    }
    if (v.section < 0.4 && v.open > 0.35) {
      g.globalAlpha = (1 - v.section / 0.4) * Math.min(1, (v.open - 0.35) * 2.4);
      this.deck(v, s, w, h);
    }
    g.globalAlpha = 1;
  }

  // ------------------------------------------------------------ cross-section
  private section(v: View, s: DeckState, w: number, h: number) {
    const { g } = this, a = s.analysis, x = (t: number) => ((t - v.t0) / (v.t1 - v.t0)) * w;
    const top = 34;
    g.fillStyle = "rgba(4,5,5,.72)";
    g.fillRect(0, 0, w, top);
    g.fillStyle = "rgba(255,255,255,.10)";
    g.fillRect(0, top, w, 1);
    if (a) {
      const grid = a.grid, barPx = x(barTime(grid, 1)) - x(barTime(grid, 0));
      const every = [1, 2, 4, 8, 16, 32].find((n) => n * barPx >= 40) ?? 64;
      const first = Math.max(0, nearestBar(grid, v.t0) - 1), last = Math.min(grid.downbeats.length - 1, nearestBar(grid, v.t1) + 1);
      for (let b = first; b <= last; b++) {
        const px = x(barTime(grid, b)), main = b % every === 0;
        if (barPx < 5 && !main) continue;
        g.fillStyle = main ? "rgba(255,255,255,.34)" : "rgba(255,255,255,.14)";
        g.fillRect(Math.round(px), main ? top - 9 : top - 5, 1, main ? 9 : 5);
        if (barPx > 14) {
          g.fillStyle = `rgba(255,255,255,${main ? 0.1 : 0.045})`;
          g.fillRect(Math.round(px), top, 1, h - top);
        }
        if (main) this.text(String(b + 1), px + 3, top - 3, DIM, 9, 500);
      }
      // section names sit on the ruler; a boundary is a fault line through the ground
      a.sections.forEach((sec) => {
        const x0 = x(sec.start), x1 = x(sec.end);
        if (x1 < 0 || x0 > w) return;
        const drop = sec.label === "drop" || sec.label === "chorus";
        g.fillStyle = drop ? "rgba(255,138,31,.55)" : "rgba(255,255,255,.22)";
        g.fillRect(Math.round(x0), 0, 1, h);
        const name = sec.label.toUpperCase() + (sec.confidence < 0.4 ? "?" : "");
        g.save();
        g.beginPath();
        g.rect(Math.max(0, x0), 0, Math.max(0, x1 - Math.max(0, x0) - 4), top);
        g.clip();
        this.text(name, Math.max(4, x0 + 5), 14, drop ? AMBER : "#d8d3c8", 10.5);
        g.restore();
      });
      for (const e of a.events) if (e.kind === "drop") this.flag(x(e.time), top, `DROP ${e.index}`, h);
      // chords along the bedrock, once there is room to read them
      let lastX = -99;
      for (const c of a.chords) {
        const cx = x(c.start), ce = x(c.end);
        if (ce < 0 || cx > w || c.label === "N" || ce - cx < 16) continue;
        g.fillStyle = "rgba(255,255,255,.18)";
        g.fillRect(cx, h - 17, 1, 12);
        if (cx > lastX) {
          this.text(c.label, cx + 4, h - 7, c.confidence > 0.45 ? "#cfc9bd" : "#77736b", 9.5, 500);
          lastX = cx + 6 + c.label.length * 6;
        }
      }
    }
    const { guest, marks, clashes, span } = stack.get();
    if (guest && marks && v.stack > 0.5) {
      // the second song's sections hang from its own edge, just under the ruler
      for (const sec of marks.sections) {
        const x0 = x(sec.start), x1 = x(sec.end);
        if (x1 < 0 || x0 > w || sec.end < span[0]) continue;
        g.fillStyle = "rgba(255,255,255,.28)";
        g.fillRect(Math.round(x0), top, 1, 32);
        if (x1 - x0 > 46) this.text(sec.label.toUpperCase(), Math.max(4, x0 + 5), top + 30, "#d8d3c8", 9.5);
      }
      const start = x(span[0]);
      this.text(guest.title.toUpperCase(), Math.max(6, start + 6), top + 45, "#fff", 10.5);
      let free = -99;
      for (const c of clashes) {
        const x0 = Math.max(4, x(c.start) + 4);
        if (x(c.end) - x(c.start) < 60 || x0 < free || x0 > w) continue;
        this.text({ vocals: "TWO VOICES", bass: "TWO BASS LINES", key: "KEYS CLASH" }[c.kind], x0, top + (h - top) * 0.46 + { vocals: -14, bass: 0, key: 14 }[c.kind], RED, 10);
        free = x0;
      }
    }
    const range = this.drag ? ([Math.min(this.drag.a, this.drag.b), Math.max(this.drag.a, this.drag.b)] as const) : s.loop && a ? controls.loopRange(s.loop) : null;
    if (range) this.bracket(x(range[0]), x(range[1]), top, h, a && s.loop && !this.drag ? `${s.loop.bars} BAR${s.loop.bars === 1 ? "" : "S"}` : "");
    if (s.cue > 0) {
      const cx = x(s.cue);
      g.fillStyle = AMBER;
      g.beginPath();
      g.moveTo(cx - 5, h);
      g.lineTo(cx + 5, h);
      g.lineTo(cx, h - 8);
      g.fill();
    }
    if (this.hover !== null && !this.drag) {
      g.fillStyle = "rgba(255,255,255,.28)";
      g.fillRect(Math.round(this.hover), top, 1, h - top);
    }
    this.playhead(x(v.play), top, h, v.play, w);
    if (s.splitUpTo < s.song!.duration - 0.5) {
      const sx = x(s.splitUpTo);
      g.fillStyle = "rgba(4,5,5,.45)";
      g.fillRect(sx, top, w - sx, h - top);
    }
  }

  private flag(x: number, top: number, name: string, h: number) {
    const { g } = this;
    g.fillStyle = "rgba(255,138,31,.9)";
    g.fillRect(Math.round(x), top, 1.5, h - top);
    g.font = `700 10px ${this.font}`;
    const w = g.measureText(name).width + 10;
    g.beginPath();
    g.moveTo(x, top + 1);
    g.lineTo(x + w, top + 1);
    g.lineTo(x + w - 5, top + 8.5);
    g.lineTo(x + w, top + 16);
    g.lineTo(x, top + 16);
    g.fill();
    g.fillStyle = "#1a0d02";
    g.textAlign = "left";
    g.fillText(name, x + 4, top + 12);
  }

  private bracket(x0: number, x1: number, top: number, h: number, name: string) {
    const { g } = this;
    g.fillStyle = "rgba(255,255,255,.10)";
    g.fillRect(x0, top, x1 - x0, h - top);
    g.fillStyle = "#fff";
    for (const [x, d] of [[x0, 1], [x1, -1]] as const) {
      g.fillRect(x - (d < 0 ? 2 : 0), top, 2, h - top);
      g.fillRect(x + (d < 0 ? -8 : 0), top, 8, 2);
      g.fillRect(x + (d < 0 ? -8 : 0), h - 2, 8, 2);
    }
    if (name && x1 - x0 > 40) this.text(name, (x0 + x1) / 2, h - 8, "#fff", 10, 700, "center");
  }

  private playhead(x: number, top: number, h: number, t: number, w: number) {
    const { g } = this;
    if (x < -2 || x > w + 2) return;
    g.save();
    g.shadowColor = "#fff";
    g.shadowBlur = 8;
    g.fillStyle = "#fff";
    g.fillRect(x - 0.75, top - 6, 1.5, h - top + 6);
    g.restore();
    const right = x > w - 60;
    this.text(clock(t), x + (right ? -6 : 6), h - 24, "#fff", 10, 700, right ? "right" : "left");
  }

  // ------------------------------------------------------------ deck
  private deck(v: View, s: DeckState, w: number, h: number) {
    const { g } = this;
    LAYERS.forEach((name, i) => {
      const t = v.fly > 0.5 ? v.play + 0.6 : Math.max(0, v.t0) + 0.004 * (v.t1 - v.t0);
      const p = v.project(t, i, -0.43);
      if (!p) return;
      this.text(LABEL[name], Math.max(8, p.x + (v.fly > 0.5 ? 0 : 6)), p.y + 4, COLOUR[name], 10.5);
    });
    const guest = stack.get().guest;
    if (guest && v.stack > 0.5) {
      const p = v.project(Math.max(v.t0, stack.get().span[0]) + 0.004 * (v.t1 - v.t0), 0, -0.43, false, true);
      if (p) this.text(guest.title.toUpperCase(), Math.max(8, p.x + 6), p.y + 4, "#fff", 10.5);
    }
    const a = s.analysis;
    if (!a) return;
    const alpha = g.globalAlpha;
    let lastX = -99;
    const names: { t: number; text: string; e?: SongEvent }[] = [
      ...a.events.filter((e) => e.kind === "drop").map((e) => ({ t: e.time, text: `DROP ${e.index}`, e })),
      ...a.sections.filter((x) => !a.events.some((e) => e.kind === "drop" && Math.abs(e.time - x.start) < 1)).map((x) => ({ t: x.start, text: x.label.toUpperCase() })),
    ].sort((x, y) => x.t - y.t);
    for (const n of names) {
      const p = v.project(n.t, 0, n.e ? 1.75 : v.fly > 0.5 ? 0.95 : 0.9, v.fly < 0.5);
      if (!p || (v.fly > 0.5 && n.t < v.play - 0.5)) continue;
      const size = v.fly > 0.5 ? Math.max(9, Math.min(30, 190 / p.near)) : n.e ? 11 : 9.5;
      if (p.x < lastX && !n.e) continue;
      if (p.y < 12 || p.y > h - 8 || p.x > w - 10) continue;
      g.globalAlpha = alpha * (n.e ? 1 : 0.72);
      this.text(n.text, p.x, p.y, n.e ? AMBER : "#cfc9bd", size);
      lastX = p.x + n.text.length * size * (this.film?.text ?? 1) * 0.62 + 8;
    }
    g.globalAlpha = alpha;
    if (v.fly > 0.4) this.ahead(v, s, w, alpha * (v.fly - 0.4) / 0.6);
  }

  /** In flight: what is coming, counted down in bars. */
  private ahead(v: View, s: DeckState, w: number, alpha: number) {
    const a = s.analysis!, g = this.g;
    const drops = a.events.filter((e) => e.kind === "drop").map((e) => ({ t: e.time, name: `DROP ${e.index}` }));
    const next = [...drops, ...a.sections.slice(1).filter((x) => !drops.some((d) => Math.abs(d.t - x.start) < 1)).map((x) => ({ t: x.start, name: x.label.toUpperCase() }))]
      .sort((x, y) => x.t - y.t).find((x) => x.t > v.play + 0.05);
    if (!next) return;
    const bars = (next.t - v.play) / ((60 * a.grid.beatsPerBar) / a.grid.bpm), drop = next.name.startsWith("DROP");
    g.globalAlpha = alpha;
    const size = Math.max(26, Math.min(64, w * 0.042));
    this.text(String(Math.max(1, Math.ceil(bars))), w - 28, 30 + size, drop ? AMBER : "#d8d3c8", size, 700, "right");
    this.text(`BARS TO ${next.name}`, w - 28, 48 + size, drop ? AMBER : DIM, 11, 700, "right");
    g.globalAlpha = 1;
  }
}
