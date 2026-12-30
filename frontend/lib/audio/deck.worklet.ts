/**
 * The deck. Plays every layer from one position counter, so layers cannot drift apart.
 *
 * - At normal speed samples are copied exactly; no resampling touches the sound.
 * - A jump (seek, cue, loop) starts a new voice and fades the old one over 6 ms, so nothing clicks.
 * - Touching the jog wheel hands the speed over to the hand. Letting go gives it back with inertia,
 *   like a platter returning to the motor.
 */
import { Limiter } from "./limiter.ts";
import { GUEST, HEADROOM, METER, SLOTS, type FromDeck, type ToDeck } from "./protocol.ts";

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const FADE = 256;
const FROM_PCM = HEADROOM / 32768;

class Deck extends AudioWorkletProcessor {
  private left: (Int16Array | null)[] = Array(SLOTS).fill(null);
  private right: (Int16Array | null)[] = Array(SLOTS).fill(null);
  /** where on the deck's clock each slot begins */
  private base = new Int32Array(SLOTS);
  private frames = 0;
  private pos = 0;
  private playing = false;
  private rate = 0;
  private touch = false;
  private hand = 0;
  private loop: [number, number] | null = null;
  private wraps = 0;
  private gain = new Float32Array(SLOTS);
  private goal = new Float32Array(SLOTS);
  private glide = new Float32Array(SLOTS).fill(0.004);
  private master = 0.9;
  private masterGoal = 0.9;
  /** the voice being faded out after a jump */
  private ghost = { pos: 0, rate: 0, left: 0, shift: 0 };
  /** how much later than it was laid the second song is heard, and a move of it that waits for its frame */
  private shift = 0;
  private turn: { shift: number; at: number } | null = null;
  private fadeIn = 0;
  /** a split under way: the platter is stopping */
  private brake: { left: number; total: number; to: number; thud: number } | null = null;
  /** levels waiting for the music to reach them */
  private due: { slot: number; at: number; value: number }[] = [];
  private thud = { left: 0, level: 0, phase: 0 };
  private sq = new Float64Array(SLOTS * 2);
  private peak = new Float32Array(SLOTS);
  private count = 0;
  private shared: Float32Array | null = null;
  private busL = new Float32Array(128);
  private busR = new Float32Array(128);
  private limiter = new Limiter(128, sampleRate);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToDeck>) => this.receive(e.data);
  }

  private receive(m: ToDeck) {
    switch (m.type) {
      case "load":
        this.left.fill(null);
        this.right.fill(null);
        this.base.fill(0);
        this.frames = m.frames;
        this.pos = this.rate = this.wraps = 0;
        this.playing = false;
        this.loop = this.brake = this.turn = null;
        this.shift = 0;
        this.due = [];
        break;
      case "shift":
        this.turn = { shift: m.frames, at: m.at ?? -Infinity };
        break;
      case "extend":
        this.frames = m.frames;
        if (this.pos >= m.frames) this.jump(Math.max(0, m.frames - 1));
        break;
      case "clear":
        for (const s of m.slots) this.left[s] = this.right[s] = null;
        break;
      case "unload":
        this.left.fill(null);
        this.right.fill(null);
        this.frames = 0;
        this.playing = false;
        break;
      case "audio": {
        // all of it at once: taken as it is. It may be memory that a worker is still filling.
        if (m.at === (m.room?.[0] ?? 0) && m.left.length === (m.room?.[1] ?? this.frames)) {
          this.base[m.slot] = m.at;
          this.left[m.slot] = m.left;
          this.right[m.slot] = m.right;
          break;
        }
        if (!this.left[m.slot]) {
          const [from, length] = m.room ?? [0, this.frames];
          this.left[m.slot] = new Int16Array(length);
          this.right[m.slot] = new Int16Array(length);
          this.base[m.slot] = from;
        }
        const L = this.left[m.slot]!, at = m.at - this.base[m.slot], n = Math.min(m.left.length, L.length - at);
        if (n <= 0) break;
        L.set(m.left.subarray(0, n), at);
        this.right[m.slot]!.set(m.right.subarray(0, n), at);
        break;
      }
      case "play":
        this.playing = m.on;
        this.brake = null;
        break;
      case "split":
        this.jump(Math.max(0, m.from));
        this.loop = null;
        this.rate = 1;
        this.due = m.enter;
        this.brake = { left: m.brake, total: m.brake, to: m.to, thud: m.thud };
        break;
      case "seek":
        this.brake = null;
        this.admit(true);
        this.jump(Math.max(0, Math.min(this.frames - 1, m.frame)));
        break;
      case "loop":
        this.loop = m.range && m.range[1] - m.range[0] > FADE * 2 ? m.range : null;
        break;
      case "gain":
        this.due = this.due.filter((d) => d.slot !== m.slot);
        this.goal[m.slot] = m.value;
        this.glide[m.slot] = 1 / Math.max(1, ((m.ms ?? 8) / 1000) * sampleRate * 0.35);
        break;
      case "due":
        this.due = m.enter;
        break;
      case "master":
        this.masterGoal = m.value;
        break;
      case "touch":
        this.touch = m.on;
        this.hand = 0;
        break;
      case "turn":
        this.hand = m.rate;
        break;
      case "read": {
        const base = this.base[m.slot], cut = (x: Int16Array | null) => {
          const out = new Int16Array(m.to - m.from), first = Math.max(m.from, base);
          if (x && m.to > first) out.set(x.subarray(first - base, m.to - base), first - m.from);
          return out;
        };
        const left = cut(this.left[m.slot]), right = cut(this.right[m.slot]);
        this.port.postMessage({ type: "audio", id: m.id, left, right } satisfies FromDeck, [left.buffer, right.buffer]);
        break;
      }
      case "meters":
        this.shared = new Float32Array(m.buffer);
        break;
    }
  }

  private jump(to: number) {
    this.ghost = { pos: this.pos, rate: this.rate, left: FADE, shift: this.shift };
    this.fadeIn = FADE;
    this.pos = to;
  }
  /** The second song goes to another place under the first one. The old one fades out as after a jump, and what stays put adds up to itself. */
  private move(shift: number) {
    this.turn = null;
    if (shift === this.shift) return;
    if (this.rate !== 0) this.jump(this.pos);
    this.shift = shift;
  }

  /** Mix `n` frames of every layer into the bus, from `pos` at `rate`, under a linear ramp of gain. */
  private render(pos: number, rate: number, n: number, at: number, from: number, to: number, meter: boolean, shift = this.shift): number {
    const { busL, busR } = this;
    const exact = rate === 1 && Number.isInteger(pos);
    for (let s = 0; s < SLOTS; s++) {
      const L = this.left[s], R = this.right[s];
      if (!L || !R) continue;
      const g1 = this.goal[s], frames = L.length;
      let g = this.gain[s];
      if (g < 1e-5 && g1 < 1e-5) continue;
      const k = this.glide[s];
      let p = pos - this.base[s] - (s >= GUEST ? shift : 0), ramp = from, peak = this.peak[s], sl = 0, sr = 0;
      const step = (to - from) / n;
      for (let i = 0; i < n; i++, p += rate, ramp += step) {
        g += (g1 - g) * k;
        let l: number, r: number;
        if (exact) {
          if (p < 0 || p >= frames) continue;
          l = L[p];
          r = R[p];
        } else {
          const j = Math.floor(p);
          if (j < 1 || j + 2 >= frames) continue;
          const f = p - j;
          l = hermite(L[j - 1], L[j], L[j + 1], L[j + 2], f);
          r = hermite(R[j - 1], R[j], R[j + 1], R[j + 2], f);
        }
        const a = g * ramp * FROM_PCM;
        l *= a;
        r *= a;
        busL[at + i] += l;
        busR[at + i] += r;
        sl += l * l;
        sr += r * r;
        const m = Math.abs(l) > Math.abs(r) ? Math.abs(l) : Math.abs(r);
        if (m > peak) peak = m;
      }
      if (meter) {
        this.gain[s] = g;
        this.peak[s] = peak;
        this.sq[2 * s] += sl;
        this.sq[2 * s + 1] += sr;
      }
    }
    return pos + rate * n;
  }

  process(_: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [L, R] = outputs[0], n = L.length;
    this.busL.fill(0);
    this.busR.fill(0);
    if (this.brake) this.stopping(this.brake, n);
    else if (this.frames) {
      this.admit();
      // Speed: the hand when touched, otherwise the motor. Different weights make it feel like metal.
      const target = this.touch ? this.hand : this.playing ? 1 : 0;
      const weight = this.touch ? 0.28 : this.playing ? 0.055 : 0.09;
      const stepped = this.rate + (target - this.rate) * weight;
      // Started or stopped from the button (no hand involved): switch at once, the fade hides the edge.
      if (!this.touch && this.rate === 0 && target === 1) {
        this.rate = 1;
        this.fadeIn = FADE;
      } else if (!this.touch && this.rate === 1 && target === 0) {
        this.ghost = { pos: this.pos, rate: 1, left: FADE, shift: this.shift };
        this.rate = 0;
      } else this.rate = Math.abs(target - stepped) < 0.002 ? target : stepped;
      if (this.rate === 1 && !Number.isInteger(this.pos)) this.pos = Math.round(this.pos);

      let done = 0;
      while (done < n) {
        let run = n - done;
        if (this.turn) {
          if (this.pos >= this.turn.at) this.move(this.turn.shift);
          else if (this.rate > 0) run = Math.min(run, Math.ceil((this.turn.at - this.pos) / this.rate));
        }
        if (this.fadeIn > 0) run = Math.min(run, this.fadeIn);
        const loop = this.loop;
        if (loop && this.rate > 0 && this.pos < loop[1]) {
          const left = Math.ceil((loop[1] - this.pos) / this.rate);
          if (left <= 0) {
            this.wraps++;
            this.jump(loop[0] + (this.pos - loop[1]));
            continue;
          }
          run = Math.min(run, left);
        }
        if (this.rate !== 0) {
          const a = 1 - this.fadeIn / FADE, b = 1 - Math.max(0, this.fadeIn - run) / FADE;
          this.pos = this.render(this.pos, this.rate, run, done, a, b, true);
        } else for (let s = 0; s < SLOTS; s++) this.gain[s] += (this.goal[s] - this.gain[s]) * Math.min(1, this.glide[s] * run);
        this.fadeIn = Math.max(0, this.fadeIn - run);
        done += run;
        if (loop && this.pos >= loop[1] && this.pos < loop[1] + 4 && this.rate > 0) {
          this.wraps++;
          this.jump(loop[0] + (this.pos - loop[1]));
        }
      }
      const g = this.ghost;
      if (g.left > 0 && g.rate !== 0) {
        const run = Math.min(n, g.left);
        g.pos = this.render(g.pos, g.rate, run, 0, g.left / FADE, (g.left - run) / FADE, false, g.shift);
        g.left -= run;
      }
      if (this.pos >= this.frames && this.rate > 0) {
        this.pos = this.frames - 1;
        this.playing = false;
        this.rate = 0;
        this.port.postMessage({ type: "ended" } satisfies FromDeck);
      }
      if (this.pos < 0) this.pos = 0;
    }
    if (this.thud.left > 0) this.weight(n);
    for (let i = 0; i < n; i++) {
      this.master += (this.masterGoal - this.master) * 0.003;
      this.busL[i] *= this.master;
      this.busR[i] *= this.master;
    }
    this.limiter.run(this.busL, this.busR, L, R);
    this.count += n;
    if (this.count >= 512) this.report();
    return true;
  }

  /** One block of the platter coming to a stop, and the new start when it has. */
  private stopping(b: NonNullable<Deck["brake"]>, n: number) {
    const run = Math.min(n, b.left), level = (left: number) => Math.min(1, (left / b.total) * 2.5);
    this.rate = 0.04 + 0.96 * (b.left / b.total) ** 1.6;
    const from = level(b.left) * (1 - this.fadeIn / FADE), after = Math.max(0, this.fadeIn - run);
    if (this.pos >= 0) this.pos = this.render(this.pos, this.rate, run, 0, from, level(b.left - run) * (1 - after / FADE), true);
    this.fadeIn = after;
    b.left -= run;
    if (b.left > 0) return;
    this.brake = null;
    this.pos = b.to;
    this.rate = 1;
    this.playing = true;
    this.ghost.left = this.fadeIn = 0;
    for (const d of this.due) this.gain[d.slot] = this.goal[d.slot] = 0;
    if (b.thud) this.thud = { left: Math.round(sampleRate * 0.6), level: b.thud, phase: 0 };
    this.admit();
  }
  /** Let in the layers whose moment has come, or all of them when the music goes elsewhere. */
  private admit(all = false) {
    if (!this.due.length) return;
    this.due = this.due.filter((d) => {
      if (!all && this.pos < d.at) return true;
      this.goal[d.slot] = d.value;
      this.glide[d.slot] = 0.012; // about 2 ms: the attack of a drum survives it
      return false;
    });
  }
  /** Something heavy coming to rest under the break. */
  private weight(n: number) {
    const total = sampleRate * 0.6, t = this.thud;
    for (let i = 0; i < n && t.left > 0; i++, t.left--) {
      const age = 1 - t.left / total;
      t.phase += (2 * Math.PI * (34 + 60 * Math.exp(-age * 9))) / sampleRate;
      const v = Math.sin(t.phase) * t.level * Math.exp(-age * 5.5) * Math.min(1, age * 150) * (1 - age);
      this.busL[i] += v;
      this.busR[i] += v;
    }
  }

  private report() {
    const out = this.shared ?? new Float32Array(METER.size);
    out[METER.position] = this.pos;
    out[METER.rate] = this.rate;
    out[METER.playing] = this.playing ? 1 : 0;
    out[METER.wraps] = this.wraps;
    for (let s = 0; s < SLOTS; s++) {
      const at = METER.stems + 3 * s;
      out[at] = Math.sqrt(this.sq[2 * s] / this.count);
      out[at + 1] = Math.sqrt(this.sq[2 * s + 1] / this.count);
      out[at + 2] = this.peak[s];
    }
    this.sq.fill(0);
    this.peak.fill(0);
    this.count = 0;
    if (!this.shared) this.port.postMessage({ type: "meters", data: out } satisfies FromDeck);
  }
}

function hermite(a: number, b: number, c: number, d: number, f: number): number {
  const m = (c - a) / 2, k = b - c, v = m + k, w = v + (d - b) / 2 + k;
  return ((w * f - (v + w)) * f + m) * f + b;
}

registerProcessor("strata-deck", Deck);
