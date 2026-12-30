/**
 * The main screen: a fluorescent display made of four glass tubes that sit against each other. A whole song is one teal spectrum across all
 * four. SPLIT unlocks them: the supply is drawn down, the seams glow, on a beat the tubes are thrown apart and the inside of the machine
 * shows, and then each layer lights its own tube. Everything lit is measured from the song. SECTION is the close-up, see closeup.ts.
 * React never touches this per frame; it reads the deck store and the player directly.
 */
import { BREAK, stepOf } from "../audio/breakup.ts";
import type { Relief, SectionLabel, Stem } from "../engine/types.ts";
import { audible, controls, deck, type DeckState } from "../state/deck.ts";
import { queue } from "../state/queue.ts";
import { arrived, stack, type StackState } from "../state/stack.ts";
import { Closeup } from "./closeup.ts";
import { AMBER, LAMP, LAYERS, RED, TEAL } from "./palette.ts";
import { digits } from "./segments.ts";

type G = CanvasRenderingContext2D;
/** what the lamps are fed with: 27 bands, low to high, as the engine measures them */
const BANDS = 27, FIVE = 5;
/** the order in which the sound brings the layers back, as places in LAYERS: drums, bass, other, voice */
const ORDER = [3, 2, 1, 0];
const OFF = "#12211e", OFF_TEXT = "#0f1c1a", PRINT = "#1b322d", GLASS = "#050807";
const NAMES: [SectionLabel, string][] = [["intro", "INTRO"], ["verse", "VERSE"], ["build", "BUILD"], ["drop", "DROP"], ["breakdown", "BREAK"], ["chorus", "CHORUS"], ["bridge", "BRIDGE"], ["inst", "INST"], ["solo", "SOLO"], ["outro", "OUTRO"]];

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const hex = (v: number[]) => "#" + v.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
const mix = (a: string, b: string, k: number) => {
  const q = rgb(b);
  return hex(rgb(a).map((v, i) => v + (q[i] - v) * Math.max(0, Math.min(1, k))));
};
const see = (c: string, a: number) => `rgba(${rgb(c)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const layer = () => document.createElement("canvas").getContext("2d")!;

export interface View {
  play: number;
  /** 0 = tubes, 1 = close-up */
  section: number;
}

export class Display {
  readonly canvas: HTMLCanvasElement;
  readonly close = new Closeup();
  /** write the layer names under the tubes even where the faders below already carry them */
  names = false;
  /** pixels at the foot of the glass that belong to something else */
  foot = 0;
  view: View = { play: 0, section: 0 };
  onFrame: (v: View) => void = () => {};
  /** milliseconds of page work per frame, smoothed; shown by the ?fps switch */
  cost = 0;
  fps = 60;

  /** null for a picture that is on no page, see `still` */
  private readonly host: HTMLElement | null;
  private readonly mono: string;
  private readonly label: string;
  private g: G;
  /** only what glows; it is blurred and laid over itself */
  private lit = layer();
  /** one tube with every lamp out */
  private blank = layer();
  private small = [layer(), layer(), layer(), layer(), layer()];
  private back = [layer(), layer(), layer()];
  private spill: G | null;
  private dark: HTMLElement | null;
  private chassis: HTMLElement | null;
  private raf = 0;
  private last = 0;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private observer: ResizeObserver | null = null;
  private film: [number, number] | null = null;
  private taps = new Set<() => void>();
  private a!: ReturnType<typeof layout>;
  private shape = "";

  /** brightness and colour of every lamp */
  private glow = new Float32Array(0);
  private tint: string[] = [];
  private peaks = new Map<string, number>();
  private map: { of: Relief | null; and: Relief | null; total: number; who: string; v: number[][] } = { of: null, and: null, total: 0, who: "", v: [] };

  // ---- where the split stands
  private open = false;
  private own = [false, false, false, false];
  private pressed = -99;
  private wait = 0.5;
  private loose = -99;
  private apart = false;
  private shutAt = -99;
  private met = true;
  /** the moment at which each layer lights, in ORDER; null when the sound says when, see `enter` */
  private land: number[] | null = null;
  private filled = [-9, -9, -9, -9];
  private flare = [0, 0, 0, 0];
  private heat = 0;
  private jolt = 0;
  private flash = 0;
  /** how far each tube is shared by two songs, 0 to 1 */
  private pair = [0, 0, 0, 0];
  /** the second song, as it lies on the first one */
  private both: StackState = stack.get();
  /** how much of a song that is being split is done, as a share of all the lamps */
  private done = 0;
  private wasAt = 0;

  constructor(host: HTMLElement | null, canvas: HTMLCanvasElement) {
    const css = getComputedStyle(document.documentElement);
    this.host = host;
    this.canvas = canvas;
    this.g = canvas.getContext("2d")!;
    this.mono = css.getPropertyValue("--mono") || "monospace";
    this.label = css.getPropertyValue("--label");
    if (!host) {
      this.open = this.apart = this.met = true;
      this.own.fill(true);
      this.chassis = this.dark = this.spill = null;
      return;
    }
    this.chassis = host.closest(".chassis");
    this.spill = this.chassis?.querySelector<HTMLCanvasElement>("canvas.spill")?.getContext("2d") ?? null;
    this.dark = host.closest(".table")?.querySelector<HTMLElement>(".dark") ?? null;
    this.open = this.apart = isOpen(deck.get());
    this.own = this.own.map(() => this.open);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    void document.fonts.ready.then(() => (this.shape = ""));
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    if (this.chassis) this.chassis.style.transform = "";
    if (this.dark) this.dark.style.opacity = "0";
  }

  /** Run something right after each frame is drawn. */
  tap(f: () => void): () => void {
    this.taps.add(f);
    return () => void this.taps.delete(f);
  }
  /** Draw at a fixed size for recording. null goes back to the glass. */
  shoot(size: [number, number] | null) {
    this.film = size;
    this.resize();
  }
  /** The next picture of a film that is made without playing it: these songs at this moment, `dt` seconds after the last one. */
  still(size: [number, number], s: DeckState, both: StackState, play: number, dt: number) {
    this.film = size;
    this.both = both;
    this.last += dt;
    this.measure();
    this.split(s, play, this.last, dt, false);
    this.tubes(s, play, this.last, dt, false);
  }
  /** Seconds of music that a finger pulls past from one edge of the glass to the other. */
  get reach() {
    const g = deck.get().analysis?.grid;
    return g ? (8 * 60 * g.beatsPerBar) / g.bpm : 16;
  }
  /** The moment under a point on the song map, or nothing beside it. */
  mapAt(x: number, y: number): number | null {
    const { a } = this, m = a.map;
    return m && y > m.y - 8 && y < m.y + m.h + 8 && x > a.m - 6 && x < a.m + a.aw + 6 ? this.mapTime(x) : null;
  }
  mapTime(x: number) {
    return Math.max(0, Math.min(1, (x - this.a.m) / this.a.aw)) * deck.get().total;
  }
  private resize() {
    this.shape = "";
  }
  private measure() {
    const [w, h] = this.film ?? [Math.max(2, this.host!.clientWidth), Math.max(2, this.host!.clientHeight)], names = this.names || !!this.film, foot = this.film ? 0 : this.foot;
    const shape = `${w}x${h},${names},${foot},${devicePixelRatio}`;
    if (shape === this.shape) return;
    this.shape = shape;
    const ratio = this.film ? 1 : Math.min(devicePixelRatio, 2, Math.sqrt(2.2e6 / (w * h)));
    const a = (this.a = layout(w, h, names, foot)), n = a.cols * a.rows;
    if (this.glow.length !== n) {
      this.glow = new Float32Array(n);
      this.tint = Array(n).fill(TEAL);
      this.peaks.clear();
    }
    for (const c of [this.g, this.lit]) {
      c.canvas.width = Math.round(w * ratio);
      c.canvas.height = Math.round(h * ratio);
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.small.forEach((c, i) => ([c.canvas.width, c.canvas.height] = [w, h].map((v) => Math.max(2, Math.ceil(v / 2 ** (i + (this.film ? 1 : 0)))))));
    this.back.forEach((c, i) => ([c.canvas.width, c.canvas.height] = [this.small[i + 1].canvas.width, this.small[i + 1].canvas.height]));
    // the unlit lamps never change, so they are drawn once
    const b = this.blank, wide = a.bank * a.cw, tall = a.rows * a.rh;
    b.canvas.width = Math.ceil(wide * ratio);
    b.canvas.height = Math.ceil(tall * ratio);
    b.setTransform(ratio, 0, 0, ratio, 0, 0);
    b.fillStyle = OFF;
    b.beginPath();
    for (let c = 0; c < a.bank; c++) for (let r = 0; r < a.rows; r++) b.roundRect(c * a.cw + a.cw * 0.08, tall - (r + 1) * a.rh + a.rh * 0.15, a.cw * 0.84, a.rh * 0.7, 1.2);
    b.fill();
    if (this.film || !this.host) return;
    this.host.style.setProperty("--k", `${a.k}px`);
    const glass = this.host.getBoundingClientRect();
    if (this.dark) Object.assign(this.dark.style, { left: `${glass.left}px`, top: `${glass.top}px`, width: `${w}px`, height: `${h}px` });
    if (this.spill && this.chassis) {
      const box = this.chassis.getBoundingClientRect(), top = glass.bottom + 3 - box.top, c = this.spill.canvas;
      c.style.top = `${top}px`;
      c.style.height = `${Math.max(0, box.height - top)}px`;
      // it is only soft light, so half the size will do
      c.width = Math.max(2, Math.round(box.width / 2));
      c.height = Math.max(2, Math.round((box.height - top) / 2));
    }
  }

  // ------------------------------------------------------------ the clockwork of a frame

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // The splitter needs the graphics chip. While it works, a calm picture leaves it most of the chip.
    if ((deck.get().work?.device?.kind === "gpu" || queue.get().gpu) && now - this.last < 1000 / 24) return;
    const begun = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000 || 0.016), { view, g } = this;
    if (now - this.last > 1) this.fps += (1000 / (now - this.last) - this.fps) * 0.05;
    this.last = now;
    this.measure();
    this.both = stack.get();
    const s = deck.get(), calm = this.reduced.matches, goal = s.view === "section" ? 1 : 0;
    view.play = controls.position;
    view.section += (goal - view.section) * (1 - Math.exp(-dt * (calm ? 30 : 13)));
    if (Math.abs(goal - view.section) < 0.004) view.section = goal;
    this.split(s, view.play, now / 1000, dt, calm);
    if (view.section < 1) this.tubes(s, view.play, now / 1000, dt, calm);
    else this.outside(0, 0, 0);
    if (view.section > 0 && s.song?.duration) {
      g.globalAlpha = view.section;
      this.close.draw(g, s, view.play, this.a.w, this.a.h - (this.a.wide ? 0 : this.foot), this.write);
      g.globalAlpha = 1;
    }
    this.onFrame(view);
    for (const f of this.taps) f();
    this.cost += (performance.now() - begun - this.cost) * 0.05;
  };

  /** Follow the deck: when the tubes let go, and when each layer lights. */
  private split(s: DeckState, play: number, now: number, dt: number, calm: boolean) {
    const open = isOpen(s);
    if (open !== this.open) {
      this.open = open;
      if (open) {
        this.pressed = now;
        this.wait = calm ? 0 : BREAK;
        this.land = null;
        if (!controls.enter) {
          // the music plays on, so the glass goes on a beat, and a layer follows on each beat after it
          const grid = s.analysis?.grid, step = grid ? stepOf(grid) : 0.5, next = s.playing ? grid?.beats.find((b) => b >= play + 0.5) : undefined;
          if (!calm && next !== undefined && next - play < 2) this.wait = next - play;
          this.land = ORDER.map((_, n) => now + this.wait + (calm ? 0 : (n + 1) * step));
        }
        this.loose = now + this.wait;
        this.apart = false;
      } else {
        this.shutAt = now;
        this.apart = this.met = false;
      }
    }
    // from a stopped song it goes at the very moment the drums are heard again, wherever the sound card puts that
    const first = this.land ? undefined : controls.enter?.[0], ready = first === undefined || calm ? now >= this.loose : (now > this.pressed + 0.4 && play >= first && play < first + 0.5) || now > this.pressed + BREAK + 0.3;
    if (open && !this.apart && ready) {
      this.apart = true;
      this.loose = now;
      if (!calm) {
        this.heat = this.jolt = 1;
        // a wall that has just been filled goes off as a whole
        if (this.done > 0.5) for (let c = 0; c < this.a.cols; c++) for (let r = 0; r < this.a.rows; r++) this.lamp(c, r, AMBER, 1);
        for (let i = 0; i < this.glow.length; i++) if (this.glow[i] > 0.3) this.glow[i] = 1.45;
      }
    }
    if (open && this.apart) ORDER.forEach((li, n) => {
      const due = this.land ? now >= this.land[n] : !controls.enter || play >= controls.enter[n] || now > this.pressed + 4.5 || (!s.playing && now > this.pressed + 1); // stopped half way, they are all there
      if (this.own[li] || !due || (n > 0 && !this.own[ORDER[n - 1]])) return;
      this.own[li] = true;
      if (!calm) [this.flare[li], this.filled[li]] = [1, now];
      for (let c = 0; c < this.a.bank; c++) this.peaks.delete(`${li}:${c}`);
    });
    if (!open && now > this.shutAt + 0.05) this.own.fill(false);
    // the tubes meet again
    if (!open && !this.met && now >= this.shutAt + 0.2) {
      this.met = true;
      if (!calm) {
        this.jolt = 0.6;
        this.heat = 0.5;
        const { bank, cols, rows } = this.a;
        for (let c = 0; c < cols; c++) if (Math.abs(((c + bank / 2) % bank) - bank / 2 + 0.5) < 2) for (let r = 0; r < rows; r++) this.lamp(c, r, "#d8fff2", 1.3);
      }
    }
    this.heat *= Math.exp(-dt * 2.6);
    this.jolt *= Math.exp(-dt * 9);
    this.flash *= Math.exp(-dt * 3);
    this.flare = this.flare.map((v) => v * Math.exp(-dt * 3.2));
  }

  /** How far apart the tubes stand: 0 locked, 1 open. They hit their stops and bounce once. */
  private gap(now: number, calm: boolean) {
    const u = now - (this.open ? this.loose : this.shutAt);
    if (calm) return this.open ? Math.max(0, Math.min(1, u / 0.25)) : Math.max(0, 1 - u / 0.2);
    if (this.open) return this.apart ? 1 - Math.abs(Math.exp(-7.5 * u) * Math.cos(8.6 * u)) : 0;
    return u < 0.2 ? 1 - (u / 0.2) ** 2 : Math.abs(Math.exp(-9 * (u - 0.2)) * Math.sin(13 * (u - 0.2))) * 0.1;
  }

  private lamp(c: number, r: number, colour: string, b = 1) {
    const { cols, rows } = this.a, i = r * cols + c;
    if (r < 0 || r >= rows || (b < this.glow[i] * 0.9 && this.tint[i] !== colour)) return;
    this.glow[i] = Math.max(this.glow[i], b);
    this.tint[i] = colour;
  }
  /** One column of lamps with the cap that falls behind it. Two songs share a tube: the second hangs from the top. It is red from `hot` on, a share of its room. */
  private column(c: number, h: number, colour: string, key: string, dt: number, room: number, hang = false, hot = 1) {
    const row = (r: number) => (hang ? this.a.rows - 1 - r : r), paint = (r: number) => (r >= room * hot ? RED : colour);
    for (let r = 0; r < h; r++) this.lamp(c, row(r), paint(r));
    const p = Math.max(h, (this.peaks.get(key) ?? 0) - dt * room * 0.55), cap = Math.min(room, Math.round(p)) - 1;
    this.peaks.set(key, p);
    if (cap > 0) this.lamp(c, row(cap), paint(cap), 0.95);
  }

  // ------------------------------------------------------------ the tubes

  private tubes(s: DeckState, t: number, now: number, dt: number, calm: boolean) {
    const { a, g, lit: L } = this, { k, bank, bw, cols, rows, cw, rh, low, w: W, h: H } = a, grid = s.analysis?.grid, { both } = this, there = both.drop === null || !!this.film || arrived(t), guest = both.guest && both.relief && this.open && there ? both : null;
    for (let i = 0; i < this.glow.length; i++) this.glow[i] *= Math.exp(-dt * (this.glow[i] > 1 ? 14 : 10.5)); // the glow of a lamp that has just gone out

    // ---- what is sounding
    const gain = (strips: DeckState["strips"], n: Stem) => (!this.open ? 1 : audible(strips, n) ? 0.15 + 0.85 * strips[n].level : 0);
    const heard = s.playing && (!s.relief || t > s.splitUpTo - 0.3) ? controls.player.spectrum(BANDS) : null; // past what is split already: straight from the sound
    const v = LAYERS.map((n, li) => bands(s.relief, n, t).map((x) => x * (this.own[li] ? gain(s.strips, n) : 1)));
    // Where two songs lie over each other they share the tubes. In a mashup each tube ends up with one of them, and that one gets all of it.
    const mashed = !!guest && guest.drop !== null, alone = LAYERS.map((n) => mashed && !(audible(s.strips, n) && audible(guest.strips, n)));
    this.pair = this.pair.map((p, li) => p + ((guest && !alone[li] ? 1 : 0) - p) * (1 - Math.exp(-dt * (calm ? 30 : mashed ? 16 : 7))));
    const rooms = this.pair.map((p) => rows - Math.round((p * rows) / 2)), height = (x: number, r: number) => Math.min(r, Math.round(Math.min(1, x ** 1.22 * 1.04) * r));
    const charge = this.open && !this.apart && !calm ? Math.min(1, (now - this.pressed) / this.wait) ** 2 : 0;
    const left = LAYERS.map((_, li) => li).filter((li) => !this.own[li]), white = mix(TEAL, "#ffffff", charge * 0.55);
    // a tube that has not got its layer yet shows its part of what is still whole
    if (left.length) for (let c = 0; c < cols; c++) {
      if (this.own[Math.floor(c / bank)]) continue;
      const j = Math.floor(c / bw), room = rooms[Math.floor(c / bank)], x = heard ? pick(heard, 4 * FIVE, j) : Math.max(...left.map((li) => pick(v[li], 4 * FIVE, j)));
      this.column(c, height(x, room), white, `w${c}`, dt, room);
    }
    const theirs = guest && LAYERS.map((n) => bands(guest.relief, n, t).map((x) => x * gain(guest.strips, n)));
    // Red where the two get in each other's way. A mashup has room for one song in each tube, so there it is red wherever both sound at once.
    const fight = LAYERS.map((n, li) => !!guest && audible(s.strips, n) && audible(guest.strips, n) && (mashed ? sounds(v[li]) && sounds(theirs![li]) : guest.clashes.some((c) => t >= c.start && t < c.end && ({ vocals: "vocals", bass: "bass", key: "other" } as const)[c.kind] === n)));
    LAYERS.forEach((n, li) => {
      if (!this.own[li]) return;
      const room = rooms[li], own = mashed && !audible(s.strips, n) && audible(guest.strips, n), pale = mix(LAMP[n], "#ffffff", 0.6), hot = fight[li] ? (mashed ? 0 : 0.45) : 1;
      for (let c = 0; c < bank; c++) {
        this.column(li * bank + c, height(pick(own ? theirs![li] : v[li], FIVE, Math.floor(c / bw)), room), LAMP[n], `${li}:${c}`, dt, room, false, hot);
        if (theirs && !alone[li]) this.column(li * bank + c, height(pick(theirs[li], FIVE, Math.floor(c / bw)), rows >> 1), pale, `${li}g${c}`, dt, rows >> 1, true, hot);
      }
      // its colour fills the tube from the foot up as it arrives
      const f = (now - this.filled[li]) / 0.13;
      if (f < 1.25) for (let r = Math.floor(Math.max(0, f - 0.5) * rows); r < Math.min(rows, f * rows); r++) for (let c = 0; c < bank; c++) this.lamp(li * bank + c, r, LAMP[n], 1.4);
    });
    // the drop hits every lamp there is
    if (!calm && s.playing && t > this.wasAt && t - this.wasAt < 0.3 && this.drops(s).some((at) => this.wasAt < at && t >= at)) {
      this.flash = 1;
      this.flare = [1, 1, 1, 1];
      for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
        const li = Math.floor(c / bank);
        this.lamp(c, r, this.own[li] ? LAMP[LAYERS[li]] : AMBER, 1.25);
      }
    }
    this.wasAt = t;

    // ---- where the four tubes stand
    const gap = this.gap(now, calm), wide = gap * a.room + charge * 3.4 * k, shiver = charge * Math.sin(now * 95) * 1.1 * k, start = a.m + (a.aw - cols * cw - 3 * wide) / 2;
    const X = LAYERS.map((_, li) => start + li * (bank * cw + wide) + (li % 2 ? shiver : -shiver));
    const kick = LAYERS.map((_, li) => (calm ? 0 : this.flare[li] * Math.sin(Math.min(1, (now - this.filled[li]) / 0.22) * Math.PI) * 5 * k));
    g.fillStyle = GLASS;
    g.fillRect(0, 0, W, H);
    L.clearRect(0, 0, W, H);
    for (let i = 0; i < 3; i++) this.inside(i, X[i] + bank * cw, X[i + 1], gap, charge);
    LAYERS.forEach((_, li) => this.tube(X[li], a.y0 - kick[li], wide));

    // ---- the lamps, all of one brightness and colour in one stroke
    const sag = this.open && !calm && now - this.pressed < 0.07 ? 0.35 : 1, fill = [0, 0, 0, 0], strokes = new Map<string, Path2D>();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, b = this.glow[i], li = Math.floor(c / bank);
      if (b < 0.035) continue;
      fill[li] += Math.min(1.3, b);
      const key = `${this.tint[i]}${Math.round(b * 24)}`;
      let p = strokes.get(key);
      if (!p) strokes.set(key, (p = new Path2D()));
      p.roundRect(X[li] + (c % bank) * cw + cw * 0.08, low - (r + 1) * rh + rh * 0.15 - kick[li], cw * 0.84, rh * 0.7, 1.2);
    }
    this.wall(s, X, now, dt, charge, calm);
    LAYERS.forEach((_, li) => g.drawImage(this.blank.canvas, X[li], low - rows * rh - kick[li], bank * cw, rows * rh));
    for (const [key, p] of strokes) {
      const b = +key.slice(7) / 24, c = key.slice(0, 7);
      L.globalAlpha = Math.min(1, b) * sag;
      L.fillStyle = b > 1.02 ? mix(c, "#ffffff", Math.min(0.62, (b - 1) * 1.7)) : c;
      L.fill(p);
    }
    L.globalAlpha = 1;

    // ---- what is printed around them
    if (a.names) LAYERS.forEach((n, li) => {
      const x = X[li] + (bank * cw) / 2, y = low + (a.wide ? 21 : 15) * k - kick[li], size = (a.wide ? 12.5 : 10) * k;
      this.print(g, n.toUpperCase(), x, y, size, PRINT, "center");
      if (this.own[li] && (gain(s.strips, n) || (mashed && gain(guest.strips, n)))) this.print(L, n.toUpperCase(), x, y, size, fight[li] ? RED : LAMP[n], "center");
    });
    this.furniture(s, t, grid);
    this.shine(0.8, 0.55 + 0.35 * Math.max(this.flash, this.heat, charge * 0.7));
    g.fillStyle = "rgba(0,0,0,.17)";
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
    this.outside(charge, wide, 1 - this.view.section, X, fill, now);
  }

  /**
   * A song that is being split fills the display: every lamp stands for an equal piece of it, and burns amber once that piece is done.
   * When the wall is full it cracks open.
   */
  private wall(s: DeckState, X: number[], now: number, dt: number, charge: number, calm: boolean) {
    const { cols, rows, bank, cw, rh, low } = this.a, L = this.lit, all = cols * rows, ready = s.song ? Math.min(1, s.splitUpTo / (s.song.duration || 1)) : 0;
    const busy = s.phase === "solid" && !s.analysis && (!!s.work || ready > 0.99);
    if (busy) this.done += (ready - this.done) * (1 - Math.exp(-dt * 2.2)); // so they come on one after another, not in blocks
    else if (!this.open || this.apart) this.done *= Math.exp(-dt * 12);
    const n = Math.min(all, Math.round(this.done * all + 0.3));
    if (n < 1) return;
    const lamps = (from: number, to: number, colour: string, alpha: number) => {
      if (to <= from || alpha < 0.02) return;
      L.fillStyle = see(colour, alpha);
      L.beginPath();
      for (let i = from; i < to; i++) {
        const c = Math.floor(i / rows), r = i % rows;
        L.roundRect(X[Math.floor(c / bank)] + (c % bank) * cw + cw * 0.08, low - (r + 1) * rh + rh * 0.15, cw * 0.84, rh * 0.7, 1.2);
      }
      L.fill();
    };
    const base = 0.42 + 0.5 * charge, edge = busy && n < all ? Math.min(n, rows) : 0;
    if (busy && n >= all && !calm) {
      // split, and now it is listening: a slow light walks over the full wall
      for (let c = 0; c < cols; c++) lamps(c * rows, (c + 1) * rows, AMBER, base + 0.4 * Math.max(0, Math.cos((c / cols) * 6.28 - now * 2.6)) ** 6);
      return;
    }
    lamps(0, n - edge, AMBER, base);
    // the newest ones are still hot
    for (let i = n - edge; i < n; i++) lamps(i, i + 1, mix(AMBER, "#fff3dc", 1 - (n - i) / 9), base + (1 - base) * (1 - (n - i) / (edge + 1)));
  }

  /** Between two tubes: the inside of the machine, its rails and the wire that glows at the back. */
  private inside(i: number, from: number, to: number, gap: number, charge: number) {
    const { a, g, lit: L } = this, { k, y0, y1, pad } = a, x0 = from + pad, x1 = to - pad, w = x1 - x0, c = (x0 + x1) / 2, h = y1 - y0;
    if (w > 1) {
      const warm = Math.min(1, 0.3 * gap + this.heat + charge * 0.6 + Math.max(...this.flare) * 0.3), f = g.createLinearGradient(0, y0, 0, y1);
      f.addColorStop(0, "#0b0603");
      f.addColorStop(0.5, "#1c0f06");
      f.addColorStop(1, "#0b0603");
      g.fillStyle = f;
      g.fillRect(x0, y0, w, h);
      g.fillStyle = "rgba(0,0,0,.45)";
      for (let y = y0 + 5 * k; y < y1; y += 7 * k) g.fillRect(x0, y, w, 2.4 * k);
      for (const at of [0.16, 0.84]) {
        const y = y0 + h * at, t = (a.wide ? 8 : 4) * k, m = g.createLinearGradient(0, y - t / 2, 0, y + t / 2);
        m.addColorStop(0, "#2b2622");
        m.addColorStop(0.3, "#d9cfc4");
        m.addColorStop(0.5, "#85796d");
        m.addColorStop(1, "#1a1512");
        g.fillStyle = "rgba(0,0,0,.55)";
        g.fillRect(x0, y + t * 0.5, w, t * 0.6);
        g.fillStyle = m;
        g.fillRect(x0, y - t / 2, w, t);
      }
      const r = g.createRadialGradient(c, (y0 + y1) / 2, 0, c, (y0 + y1) / 2, h * 0.55);
      r.addColorStop(0, `rgba(255,146,48,${0.75 * warm})`);
      r.addColorStop(1, `rgba(255,96,20,${0.16 * warm})`);
      g.fillStyle = r;
      g.fillRect(x0, y0, w, h);
      for (const li of [i, i + 1]) if (this.flare[li] > 0.02) {
        g.fillStyle = see(LAMP[LAYERS[li]], this.flare[li] * 0.5);
        g.fillRect(x0, y0, w, h);
      }
      L.strokeStyle = `rgba(255,150,60,${Math.min(1, 0.25 + warm)})`;
      L.lineWidth = Math.max(1, 1.3 * k);
      L.beginPath();
      L.moveTo(c, y0 + 4 * k);
      L.lineTo(c, y1 - 4 * k);
      L.stroke();
      const deep = Math.min(w / 2, 12 * k);
      for (const [x, d] of [[x0, deep], [x1, -deep]]) {
        const sh = g.createLinearGradient(x, 0, x + d, 0);
        sh.addColorStop(0, "rgba(0,0,0,.8)");
        sh.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = sh;
        g.fillRect(Math.min(x, x + d), y0, deep, h);
      }
    }
    const burst = Math.max(charge * 0.9, this.heat ** 1.4);
    if (burst < 0.02) return;
    const b = Math.max(1.4 * k, Math.min(Math.max(0, w), 26 * k) * burst);
    L.fillStyle = see(mix(AMBER, "#fff3dc", burst * 1.1), burst * 1.3);
    L.fillRect(c - b / 2, y0, b, h);
  }

  /** The body of one tube: dark glass with light along its edges. */
  private tube(at: number, y: number, wide: number) {
    const { g, lit: L, a } = this, { k, pad } = a, x = at - pad, w = a.bank * a.cw + 2 * pad, h = a.y1 - a.y0, near = Math.min(1, wide / (6 * k)), edge = 0.1 + 0.5 * near + 0.3 * this.heat;
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, 5 * k * near);
    g.fillStyle = "#050908";
    g.fill();
    g.clip();
    for (const [from, d] of [[x, pad * 1.1], [x + w, -pad * 1.1]]) {
      const f = g.createLinearGradient(from, 0, from + d, 0);
      f.addColorStop(0, `rgba(190,225,218,${edge})`);
      f.addColorStop(0.25, `rgba(120,160,152,${edge * 0.28})`);
      f.addColorStop(1, "rgba(120,160,152,0)");
      g.fillStyle = f;
      g.fillRect(Math.min(from, from + d), y, Math.abs(d), h);
    }
    const f = g.createLinearGradient(0, y, 0, y + 6 * k);
    f.addColorStop(0, `rgba(200,235,228,${0.38 * near})`);
    f.addColorStop(1, "rgba(200,235,228,0)");
    g.fillStyle = f;
    g.fillRect(x, y, w, 6 * k);
    g.restore();
    if (this.heat < 0.03 || near < 0.5) return;
    L.strokeStyle = `rgba(255,170,90,${this.heat * 0.8})`;
    L.lineWidth = 1.2 * k;
    L.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  /** Section, countdown, beat, bar and the map of the song. */
  private furniture(s: DeckState, t: number, grid: NonNullable<DeckState["analysis"]>["grid"] | undefined) {
    const { a, g, lit: L } = this, { k, m, aw, w: W } = a, an = s.analysis;
    const sec = an?.sections.findLast((x) => x.start <= t + 0.05) ?? an?.sections[0], colour = sec?.label === "drop" ? AMBER : TEAL;
    if (a.wide) {
      let x = m;
      for (const [label, name] of NAMES) {
        const w = this.print(g, name, x, 34 * k, 13 * k, PRINT);
        if (sec?.label === label) this.print(L, name, x, 34 * k, 13 * k, see(colour, sec.confidence < 0.4 ? 0.6 : 1));
        x += w + 28 * k;
      }
    } else if (sec) this.print(L, NAMES.find(([l]) => l === sec.label)![1], m + a.inset, 32 * k, 15 * k, see(colour, sec.confidence < 0.4 ? 0.6 : 1));

    const drop = this.drops(s).find((at) => at > t + 0.05), per = grid?.beatsPerBar ?? 4, bars = drop !== undefined && grid ? Math.min(99, Math.max(1, Math.ceil(((drop - t) * grid.bpm) / (60 * per)))) : null;
    const count = bars === null ? null : String(bars).padStart(2, " ");
    if (!a.wide) {
      const h = 26 * k, x = W - m - h * 1.55;
      digits(g, "88", x, 14 * k, h, OFF_TEXT, OFF_TEXT);
      if (count) digits(L, count, x, 14 * k, h, AMBER, null);
    } else {
      const x = m + aw + 46 * k, y = 66 * k, b = (188 * k) / per;
      digits(g, "88", x, y + 8 * k, 118 * k, OFF_TEXT, OFF_TEXT);
      this.print(g, "BARS TO DROP", x, y + 160 * k, 14 * k, PRINT);
      if (count) {
        digits(L, count, x, y + 8 * k, 118 * k, bars! <= 2 ? "#ff4d22" : AMBER, null);
        this.print(L, "BARS TO DROP", x, y + 160 * k, 14 * k, AMBER);
      }
      let i = -1;
      if (grid) while (i + 1 < grid.downbeats.length && grid.beats[grid.downbeats[i + 1]] <= t + 0.02) i++;
      const from = i >= 0 ? grid!.downbeats[i] : 0;
      let beat = 0;
      if (i >= 0) while (beat + 1 < per && grid!.beats[from + beat + 1] <= t + 0.02) beat++;
      for (let n = 0; n < per; n++) for (const c of n === beat && i >= 0 ? [g, L] : [g]) {
        c.fillStyle = c === g ? OFF : n ? TEAL : "#ffffff";
        c.beginPath();
        c.roundRect(x + n * b, y + 186 * k, b * 0.84, 22 * k, 2);
        c.fill();
      }
      digits(g, "888-8", x, y + 232 * k, 30 * k, OFF_TEXT, OFF_TEXT);
      if (i >= 0) {
        digits(L, `${String(i + 1).padStart(3, " ")}-${beat + 1}`, x, y + 232 * k, 30 * k, TEAL, null);
        this.print(L, "BAR", x + 132 * k, y + 262 * k, 14 * k, TEAL);
      }
    }
    if (!a.map) return;
    // the whole song along the foot, one row for each layer
    const { n, y, h } = a.map, mw = aw / n, mh = h / 4, total = s.total || 1, cells = this.whole(s, n), here = Math.floor((t / total) * n), loop = s.loop && an ? controls.loopRange(s.loop) : null;
    const clash = this.both.guest && this.open && this.both.drop === null ? this.both.clashes : [];
    for (let c = 0; c < n; c++) {
      const from = (c / n) * total, to = ((c + 1) / n) * total, inLoop = !loop || (to > loop[0] && from < loop[1]);
      LAYERS.forEach((name, li) => {
        const x = m + c * mw, top = y + li * mh, now = c === here && !!s.song;
        g.fillStyle = OFF;
        g.fillRect(x, top, mw * 0.74, mh * 0.66);
        if (!now && cells[li][c] <= 0.12) return;
        const red = clash.some((q) => q.start < to && q.end > from && ({ vocals: 0, key: 1, bass: 2 } as const)[q.kind] === li);
        L.fillStyle = now ? "#ffffff" : see(red ? RED : this.own[li] ? LAMP[name] : TEAL, (c < here || red ? 1 : 0.3) * (inLoop ? 1 : 0.3));
        L.fillRect(x, top, mw * 0.74, mh * 0.66);
      });
    }
  }

  /** When the drums and the bass that are heard drop. In a mashup those are the second song's. */
  private drops(s: DeckState): number[] {
    const { guest, drop, marks } = this.both, of = (a: DeckState["analysis"]) => a?.events.filter((e) => e.kind === "drop").map((e) => e.time) ?? [];
    return guest && drop !== null ? [drop, ...of(marks).filter((x) => x > drop + 1)] : of(s.analysis);
  }

  /** Loudness of every layer in n steps over the song, worked out once. */
  private whole(s: DeckState, n: number): number[][] {
    const k = this.map, { relief: guest, drop, strips } = this.both, total = s.total || 1;
    // in a mashup only what can be heard, otherwise both
    const own = LAYERS.map((name) => drop === null || audible(s.strips, name)), other = LAYERS.map((name) => drop === null || audible(strips, name)), who = `${own}${other}`;
    if (k.of === s.relief && k.and === guest && k.total === total && k.who === who && k.v[0]?.length === n) return k.v;
    const loud = (r: Relief | null, name: Stem, c: number) => {
      let v = 0;
      if (r) for (let l = r.level[name], i = Math.floor((c / n) * total * r.rate); i < Math.min(l.length, ((c + 1) / n) * total * r.rate); i++) if (l[i] > v) v = l[i];
      return v;
    };
    this.map = { of: s.relief, and: guest, total, who, v: LAYERS.map((name, li) => Array.from({ length: n }, (_, c) => Math.max(own[li] ? loud(s.relief, name, c) : 0, other[li] ? loud(guest, name, c) : 0))) };
    return this.map.v;
  }

  /** Lay the lit parts over the glass, with their glow. Halving and doubling the picture blurs it in every browser. */
  private shine(a1: number, a2: number) {
    const { g, small, back } = this, { w, h } = this.a;
    let from: HTMLCanvasElement = this.lit.canvas;
    for (const c of small) {
      c.globalCompositeOperation = "copy";
      c.imageSmoothingQuality = "medium";
      c.drawImage(from, 0, 0, c.canvas.width, c.canvas.height);
      from = c.canvas;
    }
    const up = (to: G, what: G) => {
      to.globalCompositeOperation = "copy";
      to.drawImage(what.canvas, 0, 0, to.canvas.width, to.canvas.height);
    };
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = a1;
    up(back[0], small[2]);
    g.drawImage(back[0].canvas, 0, 0, w, h);
    g.globalAlpha = a2;
    up(back[2], small[4]);
    up(back[1], back[2]);
    up(back[0], back[1]);
    g.drawImage(back[0].canvas, 0, 0, w, h);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.drawImage(this.lit.canvas, 0, 0, w, h);
  }

  /** The rest of the machine: its lights give way while the tubes charge, the case takes the knock, and light falls on the metal below. */
  private outside(charge: number, wide: number, show: number, X: number[] = [], fill: number[] = [], now = 0) {
    if (this.film || !this.host) return;
    if (this.dark) this.dark.style.opacity = (charge * 0.62 * show).toFixed(3);
    if (this.chassis) this.chassis.style.transform = this.jolt * show > 0.02 ? `translate(${(Math.sin(now * 88) * this.jolt * 1.6).toFixed(2)}px,${(Math.cos(now * 71) * this.jolt * 2.6).toFixed(2)}px)` : "";
    const g = this.spill;
    if (!g || !this.chassis) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    if (!show) return;
    const { a } = this, glass = this.host.getBoundingClientRect(), box = this.chassis.getBoundingClientRect(), x0 = glass.left - box.left, half = (a.bank * a.cw) / 2;
    g.setTransform(0.5, 0, 0, 0.5, 0, 0);
    const pool = (x: number, y: number, rx: number, ry: number, colour: string, alpha: number) => {
      if (alpha * show < 0.01) return;
      g.save();
      g.translate(x, y);
      g.scale(rx, ry);
      const f = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      f.addColorStop(0, see(colour, alpha * show));
      f.addColorStop(0.45, see(colour, alpha * show * 0.38));
      f.addColorStop(1, see(colour, 0));
      g.fillStyle = f;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    };
    const strips = Math.max(...this.flare) > 0.02 ? [...this.chassis.querySelectorAll(".strip")] : [];
    LAYERS.forEach((n, li) => {
      const f = this.flare[li];
      pool(x0 + X[li] + half, 0, half * 1.9, (a.wide ? 74 : 46) * (1 + f * 0.7), this.own[li] ? LAMP[n] : TEAL, Math.min(1, fill[li] / (a.bank * a.rows)) * 0.2 + f * 0.5);
      const e = f > 0.02 && strips[li]?.getBoundingClientRect();
      if (e) pool(e.left - box.left + e.width * 0.42, e.top - glass.bottom + e.height * 0.5, e.width * 0.85, e.height * 0.72, LAMP[n], f * 0.75);
    });
    const crack = Math.max(charge * 0.55, this.heat);
    if (crack > 0.02) for (let i = 0; i < 3; i++) pool(x0 + X[i] + half * 2 + wide / 2, 0, (a.wide ? 60 : 26) * (1 + this.heat), (a.wide ? 210 : 120) * crack, "#ff9a3c", crack * 0.8);
  }

  // ------------------------------------------------------------ lettering

  /** Wide capitals, as printed on the glass. Returns their width. */
  private print(g: G, s: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = "left") {
    g.font = `800 expanded ${size}px ${this.label}, Arial`;
    if ("letterSpacing" in g) g.letterSpacing = `${size * 0.09}px`;
    g.textAlign = align;
    g.fillStyle = colour;
    g.fillText(s, x, y);
    const w = g.measureText(s).width;
    if ("letterSpacing" in g) g.letterSpacing = "0px";
    return w;
  }
  /** Small figures and names in the close-up. */
  private write = (s: string, x: number, y: number, colour: string, size = 10, weight = 700, align: CanvasTextAlign = "left") => {
    const { g } = this;
    g.font = `${weight} ${size}px ${this.mono}`;
    g.textAlign = align;
    g.fillStyle = "rgba(0,0,0,.75)";
    g.fillText(s, x + 1, y + 1);
    g.fillStyle = colour;
    g.fillText(s, x, y);
  };
}

const isOpen = (s: DeckState) => s.phase === "open" || s.phase === "cracking";

/** The bands of one layer at a moment, 0 to 1. Nothing sounds before or after the song. */
function bands(r: Relief | null, n: Stem, t: number): number[] {
  if (!r) return Array(BANDS).fill(0);
  const x = Math.round(t * r.rate) * r.bands;
  return Array.from({ length: BANDS }, (_, i) => (r.bandLevel[n][x + Math.floor((i * r.bands) / BANDS)] ?? 0) / 255);
}
const sounds = (v: number[]) => v.some((x) => x > 0.12);
/** The loudest band in part j of n. */
function pick(v: number[], n: number, j: number): number {
  const a = Math.floor((j / n) * v.length), z = Math.max(a + 1, Math.floor(((j + 1) / n) * v.length));
  let u = 0;
  for (let x = a; x < z; x++) if (v[x] > u) u = v[x];
  return u;
}

/** Everything that follows from the size of the glass. Wide glass has the counters and the song map beside and below the tubes. */
function layout(w: number, h: number, named: boolean, foot = 0) {
  const wide = w / h >= 2.4, k = wide ? h / 400 : Math.min(w / 520, h / 230), names = wide || named, m = (wide ? 24 : 14) * k, aw = w - 2 * m - (wide ? 262 * k : 0);
  const bw = wide ? 3 : 2, bank = FIVE * bw, cols = 4 * bank, room = (wide ? 62 : 28) * k, cw = (aw - 3 * room) / cols;
  const top = (wide ? 62 : 46) * k, low = h - (wide ? 92 * k : foot + (names ? 34 : 13) * k), rows = Math.max(4, Math.round((low - top) / ((wide ? 13 : 11) * k)));
  return {
    w, h, wide, k, names, m, aw, bw, bank, cols, room, cw, low, rows, rh: (low - top) / rows,
    y0: top - (wide ? 11 : 4) * k, y1: low + (wide ? 30 : names ? 24 : 5) * k, pad: Math.min(6 * k, room * 0.16),
    /** room for the button that makes a phone's picture bigger */
    inset: wide ? 0 : 34, map: wide ? { n: 115, y: h - 46 * k, h: 26.4 * k } : null,
  };
}
