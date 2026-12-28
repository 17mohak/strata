/** Text and rulers over the main screen, drawn crisply in 2D on top of the glass picture. */
import type { SongEvent } from "../engine/types.ts";
import { deck, type DeckState } from "../state/deck.ts";
import { stack } from "../state/stack.ts";
import { Closeup } from "./closeup.ts";
import { AMBER, COLOUR, LAYERS } from "./palette.ts";
import type { View } from "./stage.ts";

const DIM = "#9a958b";
const LABEL: Record<string, string> = { vocals: "VOCALS", other: "OTHER", bass: "BASS", drums: "DRUMS" };

export class Overlay {
  private g: CanvasRenderingContext2D;
  readonly close = new Closeup();
  /** on lanes: write the layer names, when no faders below do it */
  names = false;
  /** fixed size while recording, and how much larger its text is drawn */
  film: { w: number; h: number; text: number } | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly font: string;

  constructor(canvas: HTMLCanvasElement, font: string) {
    this.canvas = canvas;
    this.font = font;
    this.g = canvas.getContext("2d")!;
  }

  private text = (s: string, x: number, y: number, colour: string, size = 10, weight = 700, align: CanvasTextAlign = "left") => {
    const { g } = this;
    g.font = `${weight} ${size * (this.film?.text ?? 1)}px ${this.font}`;
    g.textAlign = align;
    g.fillStyle = "rgba(0,0,0,.75)";
    g.fillText(s, x + 1, y + 1);
    g.fillStyle = colour;
    g.fillText(s, x, y);
  };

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
    if (v.section < 0.4 && v.open > 0.35) {
      g.globalAlpha = (1 - v.section / 0.4) * Math.min(1, (v.open - 0.35) * 2.4);
      this.deck(v, s, w, h);
    }
    if (v.section > 0.02) {
      g.globalAlpha = Math.min(1, v.section * 1.05);
      this.close.draw(g, s, v.play, w, h, this.text);
    }
    g.globalAlpha = 1;
  }

  // ------------------------------------------------------------ deck
  private deck(v: View, s: DeckState, w: number, h: number) {
    if (v.lanes) return this.road(v, s, w, h);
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

  /** Lanes: what is coming stands across the road and grows as it comes nearer. */
  private road(v: View, s: DeckState, w: number, h: number) {
    const a = s.analysis, { g } = this, alpha = g.globalAlpha;
    if (this.names) LAYERS.forEach((name, i) => this.text(LABEL[name], ((i + 0.5) * w) / 4, h - 9, "#fff", 10, 700, "center"));
    if (!a) return;
    const drops = a.events.filter((e) => e.kind === "drop").map((e) => ({ t: e.time, text: `DROP ${e.index}`, drop: true }));
    const names = [...drops, ...a.sections.slice(1).filter((x) => !drops.some((d) => Math.abs(d.t - x.start) < 1)).map((x) => ({ t: x.start, text: x.label.toUpperCase(), drop: false }))]
      .filter((n) => n.t > v.play - 0.1).sort((x, y) => y.t - x.t);
    for (const n of names) {
      const p = v.project(n.t, -1, n.drop ? 1.1 : 0.5);
      if (!p) continue;
      const k = (n.t - v.play) / (v.t1 - v.play), size = Math.max(10, Math.min(24, 11 + 12 * (1 - k) ** 2)), wide = n.text.length * size * 0.62 + 14;
      g.globalAlpha = alpha * Math.min(1, (1 - k) * 6, 0.25 + (n.t - v.play + 0.1) * 3);
      g.fillStyle = n.drop ? "rgba(255,138,31,.94)" : "rgba(8,9,9,.78)";
      g.beginPath();
      g.roundRect(p.x - wide / 2, p.y - size * 0.98, wide, size * 1.36, 3);
      g.fill();
      g.font = `700 ${size}px ${this.font}`;
      g.textAlign = "center";
      g.fillStyle = n.drop ? "#1a0d02" : "#e8e3d8";
      g.fillText(n.text, p.x, p.y + size * 0.06);
    }
    g.globalAlpha = alpha;
    const next = drops.find((d) => d.t > v.play + 0.05);
    if (!next) return;
    const bars = Math.ceil((next.t - v.play) / ((60 * a.grid.beatsPerBar) / a.grid.bpm));
    if (bars > 16) return;
    this.text(String(bars), w - 12, 30, AMBER, 24, 700, "right");
    this.text(`${bars === 1 ? "BAR" : "BARS"} TO ${next.text}`, w - 12, 43, AMBER, 9, 700, "right");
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
