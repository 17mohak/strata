/**
 * The work view. The playhead stands still and the song runs past it, one straight lane per layer. The strip on top is the whole song.
 * With a second song on the deck each lane is shared: the first song stands above the line, the second hangs below it.
 */
import { GUEST, MIX } from "../audio/player.ts";
import { PEAK_RATE } from "../audio/peaks.ts";
import { barTime, nearestBar } from "../engine/metre.ts";
import { STEMS, type Relief, type Stem } from "../engine/types.ts";
import { audible, controls, deck, taper, type DeckState } from "../state/deck.ts";
import { stack } from "../state/stack.ts";
import { clock, sectionName } from "../text.ts";
import { AMBER, LAMP, LAYERS, RED, TEAL } from "./palette.ts";

const DIM = "#7d958f", STRIP = 40, RULER = 26, FOOT = 20, HEAD = 0.36, NAMES: Record<Stem, string> = { vocals: "VOCALS", other: "OTHER", bass: "BASS", drums: "DRUMS" };
export const TOP = STRIP + RULER;
type Write = (s: string, x: number, y: number, colour: string, size?: number, weight?: number, align?: CanvasTextAlign) => void;

export class Closeup {
  /** seconds from edge to edge */
  span = 6;
  drag: { a: number; b: number } | null = null;
  hover: number | null = null;
  private whole = { canvas: null as HTMLCanvasElement | null, of: null as Relief | null, w: 0, solid: false };

  zoom(delta: number) {
    this.span = Math.max(1.5, Math.min(48, this.span * Math.exp(delta * 0.0014)));
  }
  home() {
    this.span = 6;
  }
  point(x: number | null) {
    this.hover = x;
  }
  select(range: { a: number; b: number } | null) {
    this.drag = range;
  }
  /** What a point on the glass means. In the strip the width is the whole song; below it, the stretch around the playhead. */
  timeAt(x: number, y: number, w: number): { time: number; strip: boolean } {
    const total = deck.get().total;
    if (y < STRIP) return { time: Math.max(0, Math.min(total, (x / w) * total)), strip: true };
    return { time: Math.max(0, Math.min(total, controls.position + (x / w - HEAD) * this.span)), strip: false };
  }

  draw(g: CanvasRenderingContext2D, s: DeckState, play: number, w: number, h: number, write: Write) {
    const a = s.analysis, px = w / this.span, x = (t: number) => (t - play) * px + w * HEAD, t0 = play - this.span * HEAD, t1 = t0 + this.span, low = h - FOOT, alpha = g.globalAlpha;
    const both = stack.get(), guest = both.guest && s.phase === "open" ? both : null, solid = s.phase === "solid" || s.phase === "cracking";
    g.fillStyle = "#050807";
    g.fillRect(0, 0, w, h);

    // --- lanes
    const single = solid && !!controls.player.peaks.of(MIX), lanes = single ? 1 : 4, H = (low - TOP) / lanes;
    for (let i = 0; i < lanes; i++) if (i % 2) {
      g.fillStyle = "rgba(255,255,255,.028)";
      g.fillRect(0, TOP + i * H, w, H);
    }
    if (a) this.bars(g, a.grid, x, t0, t1, px, low, write);
    const { peaks } = controls.player;
    let loudest = 1;
    for (let k = 0; k < STEMS.length; k++) loudest = Math.max(loudest, peaks.top(k), peaks.top(GUEST + k));
    if (single) this.lane(g, peaks.of(MIX)!, peaks.top(MIX), TOP + H / 2, H * 0.4, 1, 1, TEAL, 1, x, t0, t1, px, w);
    else LAYERS.forEach((name, i) => {
      const k = STEMS.indexOf(name), mid = TOP + (i + 0.5) * H, half = H / 2 - 5, own = peaks.of(k);
      // a layer that is only a trace stays small, whatever its own loudest moment is
      const top = (slot: number) => Math.max(peaks.top(slot), loudest * 0.3);
      const see = (strips: DeckState["strips"]) => (solid ? 1 : audible(strips, name) ? 0.3 + 0.7 * taper(strips[name].level) : 0.13);
      if (own) this.lane(g, own, top(k), mid, half, 1, guest ? 0 : 1, solid ? TEAL : LAMP[name], see(s.strips), x, t0, t1, px, w);
      else if (s.relief) this.sketch(g, s.relief, name, mid, half, x, t0, t1, w, see(s.strips));
      const second = guest && peaks.of(GUEST + k);
      if (second) {
        const from = guest.span[0]; // its values count from where it begins
        this.lane(g, second, top(GUEST + k), mid, half, 0, 1, LAMP[name], see(guest.strips) * 0.8, (t) => x(t + from), t0 - from, t1 - from, px, w);
      }
      g.globalAlpha = alpha;
      g.fillStyle = "rgba(255,255,255,.16)";
      g.fillRect(0, mid - 0.5, w, 1);
    });
    g.globalAlpha = alpha;
    // the lanes are rows of lamps, like the tubes
    g.fillStyle = "#050807";
    for (let y = TOP + 3; y < low; y += 4) g.fillRect(0, y, w, 1);

    // --- where two songs fight
    if (guest) for (const c of guest.clashes) {
      const i = LAYERS.indexOf(({ vocals: "vocals", bass: "bass", key: "other" } as const)[c.kind]), x0 = Math.max(0, x(c.start)), x1 = Math.min(w, x(c.end));
      if (x1 <= x0 || !audible(s.strips, LAYERS[i]) || !audible(guest.strips, LAYERS[i])) continue;
      g.fillStyle = "rgba(255,40,30,.24)";
      g.fillRect(x0, TOP + i * H, x1 - x0, H);
      write({ vocals: "TWO VOICES", bass: "TWO BASS LINES", key: "KEYS CLASH" }[c.kind], Math.max(82, x0 + 6), TOP + (i + 1) * H - 7, RED, 10);
    }

    // --- landmarks
    if (a) {
      for (const sec of a.sections) {
        const x0 = x(sec.start), x1 = x(sec.end);
        if (x1 < 0 || x0 > w) continue;
        const big = sec.label === "drop" || sec.label === "chorus";
        if (x0 >= 0) {
          g.fillStyle = big ? "rgba(255,138,31,.6)" : "rgba(255,255,255,.3)";
          g.fillRect(Math.round(x0), STRIP, 1, low - STRIP);
        }
        const name = sectionName(sec.label).toUpperCase() + (sec.confidence < 0.4 ? "?" : "");
        if (x1 - Math.max(0, x0) > name.length * 8 + 14) write(name, Math.max(8, x0 + 6), STRIP + 12, big ? AMBER : "#cfe6df", 10.5);
      }
      for (const e of a.events) if (e.kind === "drop") this.flag(g, x(e.time), TOP, `DROP ${e.index}`, low, w, write);
      let free = -99;
      for (const c of a.chords) {
        const cx = x(c.start), ce = x(c.end);
        if (ce < 0 || cx > w || c.label === "N" || ce - cx < 16) continue;
        g.fillStyle = "rgba(255,255,255,.2)";
        if (cx > 0) g.fillRect(cx, low + 4, 1, FOOT - 8);
        const at = Math.max(4, cx + 5);
        if (at > free && ce - at > 14) {
          write(c.label, at, h - 6, c.confidence > 0.45 ? "#b9d2cb" : "#5f746e", 10, 500);
          free = at + c.label.length * 7;
        }
      }
    }
    if (guest?.marks) {
      const start = x(guest.span[0]);
      if (start < w) write(guest.guest!.title.toUpperCase(), Math.max(82, start + 6), TOP + H - 7, "#fff", 10.5);
      if (start > 0 && start < w) {
        g.fillStyle = "rgba(255,255,255,.7)";
        g.fillRect(start, TOP, 1.5, low - TOP);
      }
    }
    const range = this.drag ? ([Math.min(this.drag.a, this.drag.b), Math.max(this.drag.a, this.drag.b)] as const) : s.loop && a ? controls.loopRange(s.loop) : null;
    if (range) this.bracket(g, x(range[0]), x(range[1]), TOP, low, s.loop && !this.drag ? `${s.loop.bars} BAR${s.loop.bars === 1 ? "" : "S"}` : "", write);
    if (s.cue > 0) this.mark(g, x(s.cue), low, 6);
    if (this.hover !== null && !this.drag) {
      g.fillStyle = "rgba(255,255,255,.28)";
      g.fillRect(Math.round(this.hover), TOP, 1, low - TOP);
    }
    if (s.splitUpTo < s.song!.duration - 0.5 && x(s.splitUpTo) < w) {
      g.fillStyle = "rgba(4,5,5,.5)";
      g.fillRect(Math.max(0, x(s.splitUpTo)), TOP, w, low - TOP);
    }
    if (!single) LAYERS.forEach((name, i) => {
      g.fillStyle = "rgba(8,10,10,.78)";
      g.fillRect(0, TOP + i * H + 4, 66, 17);
      write(NAMES[name], 8, TOP + i * H + 16, solid ? "#cfe6df" : LAMP[name], 10.5);
    });

    // --- the needle
    const n = Math.round(w * HEAD);
    g.fillStyle = "#fff";
    g.fillRect(n - 1, STRIP + 2, 2, low - STRIP - 2);
    g.beginPath();
    g.moveTo(n - 6, STRIP + 2);
    g.lineTo(n + 6, STRIP + 2);
    g.lineTo(n, STRIP + 10);
    g.fill();
    write(clock(play), n + 8, low - 7, "#fff", 10.5);
    this.strip(g, s, play, w, solid, write);
  }

  /** One layer. `up` and `down` say which side of the line it may use. */
  private lane(g: CanvasRenderingContext2D, p: Uint8Array, top: number, mid: number, half: number, up: number, down: number, colour: string, see: number, x: (t: number) => number, t0: number, t1: number, px: number, w: number) {
    // whole numbers of values per bar, counted from the start of the song: the bars travel with the music instead of shimmering
    const n = Math.max(1, Math.ceil((3 * PEAK_RATE) / px)), wide = (n / PEAK_RATE) * px, thick = Math.max(1, wide - (wide > 2.6 ? 1 : 0)), base = g.globalAlpha, needle = w * HEAD;
    const past = new Path2D(), next = new Path2D();
    for (let b = Math.max(0, Math.floor((t0 * PEAK_RATE) / n)); b * n < Math.min(p.length, t1 * PEAK_RATE); b++) {
      let v = 0;
      for (let i = b * n; i < Math.min(p.length, (b + 1) * n); i++) if (p[i] > v) v = p[i];
      if (v < 2) continue;
      const r = Math.min(1, v / top) ** 0.85 * half, at = x((b * n) / PEAK_RATE);
      (at < needle ? past : next).rect(at, mid - r * up, thick, r * (up + down));
    }
    g.fillStyle = colour;
    g.globalAlpha = base * see * 0.5;
    g.fill(past);
    g.globalAlpha = base * see;
    g.fill(next);
    g.globalAlpha = base;
  }

  /** A shared link has no sound to look at, only the rough outline that came with it. */
  private sketch(g: CanvasRenderingContext2D, r: Relief, name: Stem, mid: number, half: number, x: (t: number) => number, t0: number, t1: number, w: number, see: number) {
    const l = r.level[name], base = g.globalAlpha;
    g.fillStyle = LAMP[name];
    g.globalAlpha = base * see * 0.7;
    for (let i = Math.max(0, Math.floor(t0 * r.rate)); i < Math.min(l.length, t1 * r.rate); i++) {
      const v = l[i] ** 0.6 * half;
      g.fillRect(x(i / r.rate), mid - v, Math.max(1, x(1 / r.rate) - x(0) - 1), v * 2);
    }
    g.globalAlpha = base;
  }

  private bars(g: CanvasRenderingContext2D, grid: Parameters<typeof barTime>[0], x: (t: number) => number, t0: number, t1: number, px: number, low: number, write: Write) {
    const bar = ((60 * grid.beatsPerBar) / grid.bpm) * px, every = [1, 2, 4, 8, 16].find((n) => n * bar >= 44) ?? 32;
    const first = Math.max(0, nearestBar(grid, t0) - 1), last = Math.min(grid.downbeats.length - 1, nearestBar(grid, t1) + 1);
    for (let b = first; b <= last; b++) {
      const at = x(barTime(grid, b)), main = b % every === 0;
      if (main || bar > 12) {
        g.fillStyle = `rgba(255,255,255,${main ? 0.24 : 0.1})`;
        g.fillRect(Math.round(at), TOP - (main ? 9 : 5), 1, low - TOP + 9);
      }
      if (main) write(String(b + 1), at + 4, TOP - 3, DIM, 9.5, 500);
      if (bar > 70) for (let k = 1, i = grid.downbeats[b]; k < grid.beatsPerBar; k++) {
        const t = grid.beats[i + k];
        if (t === undefined) break;
        g.fillStyle = "rgba(255,255,255,.075)";
        g.fillRect(Math.round(x(t)), TOP, 1, low - TOP);
      }
    }
  }

  private flag(g: CanvasRenderingContext2D, x: number, top: number, name: string, low: number, w: number, write: Write) {
    if (x < -70 || x > w) return;
    g.fillStyle = AMBER;
    g.fillRect(Math.round(x), top, 2, low - top);
    g.fillRect(x, top, 54, 17);
    g.fillStyle = "#1a0d02";
    write(name, x + 7, top + 12, "#ffe9d2", 10);
  }

  private mark(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
    g.fillStyle = AMBER;
    g.beginPath();
    g.moveTo(x - r, y);
    g.lineTo(x + r, y);
    g.lineTo(x, y - r * 1.5);
    g.fill();
  }

  private bracket(g: CanvasRenderingContext2D, x0: number, x1: number, top: number, low: number, name: string, write: Write) {
    g.fillStyle = "rgba(255,255,255,.10)";
    g.fillRect(x0, top, x1 - x0, low - top);
    g.fillStyle = "#fff";
    for (const [x, d] of [[x0, 1], [x1, -1]] as const) {
      g.fillRect(x - (d < 0 ? 2 : 0), top, 2, low - top);
      for (const y of [top, low - 2]) g.fillRect(x + (d < 0 ? -9 : 0), y, 9, 2);
    }
    if (name && x1 - x0 > 50) write(name, Math.max(82, x0 + 8), low - 7, "#fff", 10);
  }

  /** The whole song in one line per layer. Drawn once per song and kept. */
  private strip(g: CanvasRenderingContext2D, s: DeckState, play: number, w: number, solid: boolean, write: Write) {
    const total = s.total || 1, k = this.whole, own = s.song!.duration / total, wide = Math.max(1, Math.round(w * own));
    if (s.relief && (k.of !== s.relief || k.w !== wide || k.solid !== solid)) {
      const c = (k.canvas ??= document.createElement("canvas")), r = Math.min(2, devicePixelRatio);
      c.width = wide * r;
      c.height = STRIP * r;
      const q = c.getContext("2d")!, row = (STRIP - 8) / 4;
      q.scale(r, r);
      LAYERS.forEach((name, i) => {
        const l = s.relief!.level[name], step = 2;
        q.fillStyle = solid ? TEAL : LAMP[name];
        for (let x = 0; x < wide; x += step) {
          let v = 0;
          for (let j = Math.floor((x / wide) * l.length); j < Math.min(l.length, ((x + step) / wide) * l.length); j++) if (l[j] > v) v = l[j];
          const y = Math.max(v > 0.004 ? 0.8 : 0, v ** 0.55 * (row - 1));
          q.fillRect(x, 4 + (i + 0.5) * row - y / 2, step - 0.4, y);
        }
      });
      Object.assign(k, { of: s.relief, w: wide, solid });
    }
    const x = (t: number) => (t / total) * w;
    g.fillStyle = "#030605";
    g.fillRect(0, 0, w, STRIP);
    if (s.relief && k.canvas) g.drawImage(k.canvas, 0, 0, wide, STRIP);
    g.fillStyle = "rgba(3,4,4,.5)";
    g.fillRect(0, 0, x(play), STRIP);
    for (const e of s.analysis?.events ?? []) if (e.kind === "drop") {
      g.fillStyle = AMBER;
      g.fillRect(x(e.time), 0, 1.5, STRIP);
    }
    const guest = stack.get();
    if (guest.guest) {
      g.fillStyle = "rgba(255,255,255,.14)";
      g.fillRect(x(guest.span[0]), 0, x(guest.span[1]) - x(guest.span[0]), STRIP);
      write(guest.guest.title.toUpperCase(), Math.min(w - 120, x(guest.span[0]) + 5), 12, "#fff", 9);
    }
    if (s.loop && s.analysis) {
      const [a, b] = controls.loopRange(s.loop);
      g.fillStyle = "rgba(255,255,255,.3)";
      g.fillRect(x(a), 0, Math.max(2, x(b) - x(a)), STRIP);
    }
    if (s.cue > 0) this.mark(g, x(s.cue), STRIP, 4);
    // the stretch that is shown large below
    g.strokeStyle = "rgba(255,255,255,.55)";
    g.lineWidth = 1;
    g.strokeRect(x(play - this.span * HEAD) + 0.5, 1.5, Math.max(4, x(this.span)), STRIP - 3);
    g.fillStyle = "#fff";
    g.fillRect(x(play) - 1, 0, 2, STRIP);
    g.fillStyle = "rgba(255,255,255,.14)";
    g.fillRect(0, STRIP, w, 1);
  }
}
