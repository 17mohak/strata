/**
 * Moves the pitch of one stereo layer and leaves its timing alone, or follows a new tempo in the same pass. Works ahead of time, not live.
 *
 * The layer is taken apart first. What starts suddenly (a pick, a hammer, a breath) has no pitch to move, so it is handed on untouched as
 * `struck`. What rings is moved in two steps: a phase vocoder makes it longer or shorter by the pitch factor, and reading that faster or
 * slower brings the length back and moves the pitch. `rings` and `struck` always add up to the source, to the last sample.
 */
import { hann, RealFFT } from "../engine/fft.ts";
import { StemStretcher } from "./stretch.ts";

/** Reads `frames` source frames from `at` into left and right; silence outside the song. */
export type Read = (at: number, frames: number, left: Float32Array, right: Float32Array) => void;

const N = 4096, HOP = N / 4, BINS = N / 2 + 1;
/** Both windows are Hann, and four of their squares that overlap by three quarters add up to this. */
const SUM = 1.5;

// ------------------------------------------------------------ what rings, and what is struck

const RING = 1 << 17, MASK = RING - 1; // 3 s
/** Frames on either side that a tone has to outlast, and bins on either side that a blow has to fill. */
const LONG = 5, WIDE = 12;
/** Only what is clearly a blow counts as one. Taking a tone for a blow would leave its old pitch in the sound. */
const CLEAR = 2.2;

/** A window that slides over numbers and always knows the middle one. */
class Median {
  private readonly sorted: Float32Array;
  private n = 0;
  constructor(size: number) {
    this.sorted = new Float32Array(size);
  }
  clear() {
    this.n = 0;
  }
  add(x: number) {
    const s = this.sorted;
    let i = this.n++;
    for (; i > 0 && s[i - 1] > x; i--) s[i] = s[i - 1];
    s[i] = x;
  }
  drop(x: number) {
    const s = this.sorted, n = --this.n;
    let i = 0;
    while (i < n && s[i] !== x) i++;
    for (; i < n; i++) s[i] = s[i + 1];
  }
  get middle() {
    return this.sorted[this.n >> 1];
  }
}

/** Splits a layer into what rings and what is struck. Reads forwards only, and remembers the last three seconds. */
export class Parts {
  private readonly source: Read;
  private readonly fft = new RealFFT(N);
  private readonly window = hann(N);
  private readonly ringL = new Float32Array(RING);
  private readonly ringR = new Float32Array(RING);
  /** spectra waiting for the frames after them: left re, im, right re, im, and both sides' magnitude */
  private readonly held = Array.from({ length: 2 * LONG + 1 }, () => ({ s: Array.from({ length: 4 }, () => new Float32Array(BINS)), m: new Float32Array(BINS) }));
  private readonly across = new Median(2 * WIDE + 2);
  private readonly along = new Median(2 * LONG + 1);
  private readonly l = new Float32Array(N);
  private readonly r = new Float32Array(N);
  /** next frame to read, and how far the result is finished */
  private at = 0;
  private ready = 0;
  private count = 0;

  constructor(source: Read, from: number) {
    this.source = source;
    this.at = Math.floor(from / HOP) * HOP - 4 * N; // by `from` it knows what is usual here
    this.ready = this.at;
  }

  rings: Read = (at, frames, left, right) => {
    this.fill(at + frames);
    for (let i = 0; i < frames; i++) {
      left[i] = this.ringL[(at + i) & MASK];
      right[i] = this.ringR[(at + i) & MASK];
    }
  };
  struck: Read = (at, frames, left, right) => {
    this.fill(at + frames);
    this.source(at, frames, left, right);
    for (let i = 0; i < frames; i++) {
      left[i] -= this.ringL[(at + i) & MASK];
      right[i] -= this.ringR[(at + i) & MASK];
    }
  };

  private fill(to: number) {
    while (this.ready < to) this.step();
  }

  private step() {
    const { held, fft, window, l, r } = this, span = held.length, now = held[this.count % span];
    this.source(this.at, N, l, r);
    for (let i = 0; i < N; i++) {
      l[i] *= window[i];
      r[i] *= window[i];
    }
    fft.forward(l, now.s[0], now.s[1]);
    fft.forward(r, now.s[2], now.s[3]);
    for (let k = 0; k < BINS; k++) now.m[k] = Math.sqrt(now.s[0][k] ** 2 + now.s[1][k] ** 2 + now.s[2][k] ** 2 + now.s[3][k] ** 2);
    this.at += HOP;
    if (++this.count <= LONG) return;
    // the frame in the middle of what is held now has as many after it as before it
    this.finish(held[(this.count - 1 - LONG) % span], this.at - HOP * (LONG + 1));
  }

  private finish(f: (typeof this.held)[number], at: number) {
    const { across, along, held, fft, window, l, r } = this, seen = Math.min(this.count, held.length), m = f.m;
    across.clear();
    for (let k = 0; k < WIDE; k++) across.add(m[k]);
    const s = this.kept;
    for (let k = 0; k < BINS; k++) {
      if (k + WIDE < BINS) across.add(m[k + WIDE]);
      if (k > WIDE) across.drop(m[k - WIDE - 1]);
      along.clear();
      for (let i = 0; i < seen; i++) along.add(held[i].m[k]);
      // 1 up to where a blow is clear, and gone at twice that
      const blow = across.middle / (along.middle * CLEAR + 1e-9), keep = Math.max(0, Math.min(1, 2 - blow));
      for (let c = 0; c < 4; c++) s[c][k] = f.s[c][k] * keep;
    }
    // room for this frame's own end, which nothing has added to yet
    for (let i = N - HOP; i < N; i++) this.ringL[(at + i) & MASK] = this.ringR[(at + i) & MASK] = 0;
    fft.inverse(s[0], s[1], l);
    fft.inverse(s[2], s[3], r);
    for (let i = 0; i < N; i++) {
      const w = window[i] / SUM, j = (at + i) & MASK;
      this.ringL[j] += l[i] * w;
      this.ringR[j] += r[i] * w;
    }
    this.ready = at + HOP;
  }
  private readonly kept = Array.from({ length: 4 }, () => new Float32Array(BINS));
}

// ------------------------------------------------------------ moving the pitch

/** Reads a signal between its samples: a windowed sinc over 32 of them, from a table. */
const TAPS = 32, STEPS = 512;
function sinc(cutoff: number): Float32Array {
  const table = new Float32Array((STEPS + 1) * TAPS);
  for (let s = 0; s <= STEPS; s++) {
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - TAPS / 2 + 1 - s / STEPS, a = Math.PI * x * cutoff, u = x / (TAPS / 2);
      const v = (Math.abs(x) < 1e-9 ? 1 : Math.sin(a) / a) * (Math.abs(u) < 1 ? 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u) : 0);
      sum += table[s * TAPS + i] = v;
    }
    for (let i = 0; i < TAPS; i++) table[s * TAPS + i] /= sum; // so a level stays a level
  }
  return table;
}

/** Something that makes a signal `factor` times as long: it is asked for frames in order. */
export interface Longer {
  next(frames: number, left: Float32Array, right: Float32Array): void;
}

/** Plays a lengthened signal `factor` times as fast, which brings back its length and moves its pitch. */
export class Faster {
  private readonly from: Longer;
  private readonly factor: number;
  private readonly table: Float32Array;
  private readonly l = new Float32Array(RING);
  private readonly r = new Float32Array(RING);
  private readonly a = new Float32Array(HOP);
  private readonly b = new Float32Array(HOP);
  private have = 0;
  private n = 0;

  /** `from` has to start `Faster.EARLY` frames before the moment wanted. */
  static readonly EARLY = TAPS;
  constructor(from: Longer, factor: number) {
    this.from = from;
    this.factor = factor;
    // read faster, the top of the spectrum would fold back, so it is taken off first
    this.table = sinc(Math.min(1, 0.96 / factor));
  }
  next(frames: number, left: Float32Array, right: Float32Array) {
    const { table, l, r } = this;
    for (let i = 0; i < frames; i++, this.n++) {
      const x = this.n * this.factor + Faster.EARLY, whole = Math.floor(x), row = Math.round((x - whole) * STEPS) * TAPS;
      while (this.have <= whole + TAPS) {
        this.from.next(HOP, this.a, this.b);
        for (let j = 0; j < HOP; j++, this.have++) {
          l[this.have & MASK] = this.a[j];
          r[this.have & MASK] = this.b[j];
        }
      }
      let u = 0, v = 0;
      for (let j = 0, at = whole - TAPS / 2 + 1; j < TAPS; j++, at++) {
        u += l[at & MASK] * table[row + j];
        v += r[at & MASK] * table[row + j];
      }
      left[i] = u;
      right[i] = v;
    }
  }
}

/**
 * A phase vocoder. Each frame is taken from where the source is at that moment, and turned so that every tone carries on from the frame
 * before it. Around each peak of the spectrum all bins turn together, and so do left and right, which keeps the shape of the wave and
 * the place in the stereo picture.
 */
export class Vocoder implements Longer {
  private readonly source: Read;
  private readonly where: (frame: number) => number;
  private readonly fft = new RealFFT(N);
  private readonly window = hann(N);
  private readonly l = new Float32Array(N);
  private readonly r = new Float32Array(N);
  private readonly x = Array.from({ length: 4 }, () => new Float64Array(BINS));
  private readonly before = Array.from({ length: 4 }, () => new Float64Array(BINS));
  private readonly y = Array.from({ length: 4 }, () => new Float64Array(BINS));
  private readonly p = new Float64Array(BINS);
  private readonly outL = new Float32Array(2 * N);
  private readonly outR = new Float32Array(2 * N);
  private frame = -3;
  private first = true;

  /** `where(u)` is the source position that belongs to frame `u` of the result. */
  constructor(source: Read, where: (frame: number) => number) {
    this.source = source;
    this.where = where;
    for (let i = 0; i < 3; i++) this.next(HOP, this.l, this.r); // until four frames overlap
  }

  private spectrum(at: number, to: Float64Array[]) {
    const { l, r, window, fft } = this;
    this.source(at, N, l, r);
    for (let i = 0; i < N; i++) {
      l[i] *= window[i];
      r[i] *= window[i];
    }
    fft.forward(l, to[0], to[1]);
    fft.forward(r, to[2], to[3]);
  }

  /** Always asked for HOP frames. */
  next(_: number, left: Float32Array, right: Float32Array) {
    const { x, before: b, y, p, outL, outR, window, l, r } = this;
    const start = this.frame++ * HOP, at = Math.round(this.where(start + N / 2)) - N / 2;
    // The source a hop earlier shows how far each tone turns in a hop. It comes first, because the parts are read forwards.
    if (!this.first) this.spectrum(at - HOP, b);
    this.spectrum(at, x);
    if (this.first) for (let c = 0; c < 4; c++) y[c].set(x[c]);
    else {
      for (let k = 0; k < BINS; k++) p[k] = x[0][k] ** 2 + x[1][k] ** 2 + x[2][k] ** 2 + x[3][k] ** 2;
      let from = 0;
      for (let peak = this.peak(0); peak < BINS; ) {
        const after = this.peak(peak + 1);
        let to = BINS;
        if (after < BINS) {
          to = peak + 1;
          for (let k = peak + 2; k < after; k++) if (p[k] < p[to]) to = k;
        }
        // how the tone stood in the last frame, against how it stood in the source at that moment
        let re = 0, im = 0, old = 0, now = 0;
        for (let k = Math.max(0, peak - 1); k <= Math.min(BINS - 1, peak + 1); k++) {
          for (let c = 0; c < 4; c += 2) {
            re += y[c][k] * b[c][k] + y[c + 1][k] * b[c + 1][k];
            im += y[c + 1][k] * b[c][k] - y[c][k] * b[c + 1][k];
            old += b[c][k] ** 2 + b[c + 1][k] ** 2;
          }
          now += p[k];
        }
        const size = Math.hypot(re, im);
        // a tone that was not there a moment ago starts as it does in the source
        if (size < 1e-12 || now > 16 * old) [re, im] = [1, 0];
        else {
          re /= size;
          im /= size;
        }
        for (let c = 0; c < 4; c += 2) for (let k = from; k < to; k++) {
          const u = x[c][k], v = x[c + 1][k];
          y[c][k] = u * re - v * im;
          y[c + 1][k] = u * im + v * re;
        }
        from = to;
        peak = after;
      }
      if (from === 0) for (let c = 0; c < 4; c++) y[c].set(x[c]);
    }
    this.first = false;
    this.fft.inverse(y[0], y[1], l);
    this.fft.inverse(y[2], y[3], r);
    for (let i = 0; i < N; i++) {
      const w = window[i] / SUM;
      outL[i] += l[i] * w;
      outR[i] += r[i] * w;
    }
    left.set(outL.subarray(0, HOP));
    right.set(outR.subarray(0, HOP));
    for (const o of [outL, outR]) {
      o.copyWithin(0, HOP, N);
      o.fill(0, N - HOP, N);
    }
  }

  /** The next bin from `k` on that stands above its two neighbours on both sides. */
  private peak(k: number): number {
    const { p } = this;
    for (; k < BINS; k++) {
      const v = p[k];
      if (v > 1e-14 && v >= (p[k - 1] ?? 0) && v > (p[k + 1] ?? 0) && v >= (p[k - 2] ?? 0) && v > (p[k + 2] ?? 0)) return k;
    }
    return BINS;
  }
}

// ------------------------------------------------------------ bass

const BLOCK = 128;
/**
 * Bass, one note at a time. Its waves are too long for the window of the vocoder, which would blur where a note begins. Here whole waves are
 * left out or repeated instead, by the stretcher that the tempo uses. Where notes begin is looked for in the peaks of 30 ms, because the
 * single swings of a low note rise as fast as a new one does, and is told to the stretcher as a click in a channel of its own.
 */
export class Notes implements Longer {
  private readonly stretcher: StemStretcher;
  private readonly where: (frame: number) => number;
  private readonly source: Read;
  /** loudest sample of each block, by block number */
  private readonly peaks = new Float32Array(1 << 12);
  private seen = -Infinity;
  private heard = -Infinity;
  private readonly l = new Float32Array(BLOCK);
  private readonly r = new Float32Array(BLOCK);
  private u = 0;

  constructor(source: Read, where: (frame: number) => number, sampleRate: number) {
    this.source = source;
    this.where = where;
    this.stretcher = new StemStretcher({ channels: 3, sampleRate, onsetChannels: [2], search: 17 }); // one wave at 30 Hz
    this.stretcher.source = (at, frames, into) => {
      source(at, frames, into[0], into[1]);
      into[2].fill(0);
      if (this.begins(Math.floor(at / BLOCK))) into[2][0] = 0.2;
    };
    this.stretcher.seek(where(0));
    this.stretcher.prepare();
  }

  private peak(block: number): number {
    while (this.seen < block) {
      this.seen = Math.max(this.seen + 1, block - 40);
      this.source(this.seen * BLOCK, BLOCK, this.l, this.r);
      let top = 0;
      for (let i = 0; i < BLOCK; i++) top = Math.max(top, Math.abs(this.l[i]), Math.abs(this.r[i]));
      this.peaks[this.seen & 4095] = top;
    }
    return this.peaks[block & 4095];
  }
  /** Does a note begin in this block? */
  private begins(block: number): boolean {
    if (block - this.heard < 20) return false;
    this.peak(block + 12);
    let after = 0, before = 0;
    for (let i = 0; i < 12; i++) {
      after = Math.max(after, this.peak(block + i));
      before = Math.max(before, this.peak(block - 1 - i));
    }
    if (after < 0.01 || after < 2.5 * before || Math.max(this.peak(block), this.peak(block + 1)) < after / 3) return false;
    this.heard = block;
    return true;
  }

  next(frames: number, left: Float32Array, right: Float32Array) {
    const { stretcher } = this;
    for (let i = 0; i < frames; i += BLOCK) {
      this.u += BLOCK;
      stretcher.process([left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK), this.r], BLOCK, (this.where(this.u) - stretcher.position) / BLOCK);
    }
  }
}
