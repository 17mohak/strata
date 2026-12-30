/**
 * Tempo change without pitch change for the preview, for several stems at once.
 *
 * The song is played in short pieces at its own speed, and pieces are repeated or skipped to change the tempo (WSOLA).
 * Where one piece hands over to the next is decided from the sum of all channels and shared by every channel, so the
 * stems stay aligned with each other to the sample. Each handover looks for the spot where the waveform best carries on.
 * Sound that is exactly opposite in the left and right channel cancels in that sum, so it gets no say.
 *
 * Attacks are protected. They are looked for in the sum too, or only in the channels the caller names. An onset is
 * played once, unbroken, and at exactly its moment on the new timeline: a handover is forced just before it, and no
 * other piece may run into it or go back over it.
 *
 * Runs inside an AudioWorklet: `process` allocates nothing. That is also why working values with fractions are fields
 * here and not arguments. A JavaScript engine puts a fractional number on the heap to hand it from function to function.
 */

const FETCH = 128;                 // frames read at a time, on fixed positions so that a seek finds the same onsets
const SIZE = 1 << 15;              // ring buffer, 0.74 s at 44.1 kHz
const MASK = SIZE - 1;
const COARSE = 4;                  // the first search pass compares every fourth frame of an averaged signal
const ONSETS = 64;                 // onsets waiting to be played

const silence = (_at: number, _frames: number, into: Float32Array[]): void => {
  for (const channel of into) channel.fill(0);
};

export interface StretcherOptions {
  channels: number;
  sampleRate: number;
  /**
   * Channels that onsets are read from, such as [0, 1] for the drums. Without it, all of them, and then a loud bass or
   * voice hides many drum hits. The splice points are shared by all channels either way.
   */
  onsetChannels?: readonly number[];
  /** How far a handover may look to either side, in ms. Twice this has to hold one wave of the lowest note. Default 13, for 40 Hz. */
  search?: number;
}

export class StemStretcher {
  /** Read `frames` source frames starting at `at` into `into`; silence outside the song. */
  source: (at: number, frames: number, into: Float32Array[]) => void = silence;

  readonly #channels: number;
  // All lengths are frames, set from milliseconds in the constructor.
  readonly #piece: number;         // length of a piece
  readonly #fade: number;          // handover between pieces
  readonly #search: number;        // how far a handover may look to either side
  readonly #lockFade: number;      // handover just before an onset, short because the onset hides it
  readonly #lead: number;          // from the start of that handover to the onset
  readonly #attack: number;        // played unbroken after an onset
  readonly #clear: number;         // no other piece comes closer to an onset than this
  readonly #loose: number;         // drift that is left alone
  readonly #ahead: number;         // how far onsets must be known in advance
  readonly #minGap: number;        // between onsets

  readonly #ring: Float32Array[];
  readonly #sum = new Float32Array(SIZE);
  readonly #onsetChannels: readonly number[];
  readonly #hits: Float32Array;    // where onsets are looked for: the sum of the onset channels
  readonly #sudden: number;        // how many times the usual energy makes an onset
  readonly #low = new Float32Array(SIZE / COARSE);
  readonly #scratch: Float32Array[];
  readonly #slope: Float32Array;   // fade curve for #fade
  readonly #lockSlope: Float32Array;

  #filled = 0;                     // source frames read so far
  #ideal = 0;                      // where the playhead belongs
  #read = 0;                       // where the current piece reads
  #old = 0;                        // where the piece being faded out reads
  #slopeNow: Float32Array;
  #faded = 0;                      // progress of the handover; equal to its length when none is running
  #hold = 0;                       // output frames before the next look at the drift

  // Working values of one #decide.
  #speed = 1;
  #onset = Infinity;               // the next onset
  #wait = Infinity;                // output frames until it is due
  #centre = 0;                     // where a handover would like to start

  readonly #onsets = new Float64Array(ONSETS);
  #firstOnset = 0;
  #lastOnset = 0;                  // counts of onsets played and found
  #played = -Infinity;             // position of the onset played last
  #found = -Infinity;              // position of the onset found last
  readonly #energy = new Float64Array(12);   // of the last blocks, as the measure of what counts as sudden
  readonly #edge = new Float64Array(12);
  #loud = 0;                       // energy of the whole mix, falling slowly after a loud moment
  #block = 0;

  constructor({ channels, sampleRate, onsetChannels = [], search = 13 }: StretcherOptions) {
    const ms = (t: number): number => Math.round(t * sampleRate / 1000);
    if (onsetChannels.some((c) => !Number.isInteger(c) || c < 0 || c >= channels)) throw new RangeError("No such onset channel");
    this.#channels = channels;
    this.#onsetChannels = onsetChannels;
    this.#hits = onsetChannels.length ? new Float32Array(SIZE) : this.#sum;
    // One cycle of a bass note rises and falls by itself, so a full mix needs a coarser measure than drums do.
    this.#sudden = onsetChannels.length ? 2.5 : 6;
    this.#piece = ms(40);
    this.#fade = ms(10);
    this.#search = ms(search);
    this.#lockFade = ms(3);
    this.#lead = ms(4);
    this.#attack = ms(10);
    this.#clear = ms(1);
    this.#loose = ms(4);
    this.#minGap = ms(30);
    this.#ahead = 2 * (this.#piece + this.#lead) + this.#search + this.#fade + FETCH;
    if (2 * (this.#ahead + this.#piece + this.#search) > SIZE) throw new RangeError("Sample rate is too high");
    this.#ring = Array.from({ length: channels }, () => new Float32Array(SIZE));
    this.#scratch = Array.from({ length: channels }, () => new Float32Array(FETCH));
    // Raised cosine. Old and new always add up to one, so audio that lines up passes through unchanged.
    const slope = (n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / n));
    this.#slope = slope(this.#fade);
    this.#lockSlope = slope(this.#lockFade);
    this.#slopeNow = this.#slope;
    this.seek(0);
  }

  /** Source position currently heard. The piece being played may sit a few milliseconds to either side of it. */
  get position(): number {
    return this.#ideal;
  }

  /** Continue from a source frame. Starts without a fade, so the caller decides how a jump sounds. */
  seek(frame: number): void {
    this.#ideal = frame;
    this.#read = Math.round(frame);
    this.#old = this.#read;
    this.#slopeNow = this.#slope;
    this.#faded = this.#fade;
    this.#hold = 0;
    this.#firstOnset = this.#lastOnset = 0;
    this.#played = this.#found = -Infinity;
    this.#energy.fill(0);
    this.#edge.fill(0);
    this.#loud = 0;
    // Start early enough for the first search and for the onset detector to know what is normal here.
    this.#filled = (Math.floor((frame - this.#piece - 2 * this.#search) / FETCH) - this.#energy.length) * FETCH;
  }

  /**
   * Reads ahead after a seek, at most `blocks` blocks of 128 frames per call, and returns true when there is nothing
   * left to read. Without it the first `process` reads about 75 blocks at once, which can take longer than it has.
   */
  prepare(blocks = Infinity): boolean {
    for (let i = 0; i < blocks && this.#short; i++) this.#fetch();
    return !this.#short;
  }

  get #short(): boolean {
    return this.#filled < Math.max(this.#ideal, this.#read) + this.#ahead;
  }

  /** Write `frames` frames to every channel of `out`. `ratio` > 1 plays faster, from 0.5 to 2. */
  process(out: Float32Array[], frames: number, ratio: number): void {
    this.#speed = Number.isNaN(ratio) ? 1 : Math.min(2, Math.max(0.5, ratio));
    for (let done = 0; done < frames;) {
      while (this.#short) this.#fetch();
      const fading = this.#slopeNow.length - this.#faded;
      const until = fading > 0 ? fading : this.#decide();
      const count = Math.min(frames - done, FETCH, until);
      this.#render(out, done, count);
      this.#read += count;
      this.#ideal += count * this.#speed;
      this.#hold -= count;
      done += count;
    }
  }

  /** Starts a handover if one is due. Returns the number of frames before anything can be due again. */
  #decide(): number {
    // An onset that the playhead has already passed, after a jump in speed, cannot be placed any more.
    while (this.#firstOnset < this.#lastOnset && this.#onsets[this.#firstOnset % ONSETS] < Math.max(this.#ideal, this.#read)) {
      this.#played = this.#onsets[this.#firstOnset++ % ONSETS];
    }
    this.#onset = this.#firstOnset < this.#lastOnset ? this.#onsets[this.#firstOnset % ONSETS] : Infinity;
    this.#wait = (this.#onset - this.#ideal) / this.#speed;
    const room = this.#onset - this.#clear - this.#fade - this.#read;    // until this piece would run into it
    if (this.#wait <= this.#lead) return this.#lock();

    if (this.#hold <= 0 || room <= 0) {
      // Too close for a full handover before the forced one: go straight to the piece that carries the onset.
      if (this.#wait - this.#lead < this.#fade) return this.#lock();
      const drift = this.#read - this.#ideal + this.#piece * (1 - this.#speed);
      if (room <= 0 || Math.abs(drift) > this.#loose) return this.#splice();
      this.#hold = this.#piece;
    }
    return Math.max(1, Math.ceil(Math.min(this.#hold, room, this.#wait - this.#lead)));
  }

  /** Lines the reading position up with an onset so that it sounds exactly when it is due. */
  #lock(): number {
    const start = Math.round(this.#onset - this.#wait);
    this.#played = this.#onset;
    this.#firstOnset++;
    this.#hold = Math.ceil(this.#wait) + this.#attack;
    // Half a millisecond is not heard, and leaving it alone keeps untouched audio untouched.
    if (Math.abs(start - this.#read) * 2 <= this.#clear) return Math.max(1, this.#hold);
    return this.#handOver(start, this.#lockSlope);
  }

  /** Moves the reading position back towards the playhead, to where the waveform carries on best. */
  #splice(): number {
    // After an onset nothing may go back over its attack, and before the next one the piece has to end.
    const earliest = this.#played + this.#attack;
    const limit = this.#onset - this.#clear - this.#fade;
    // Starting half the coming drift off centre spreads the error to both sides of the playhead.
    this.#centre = this.#ideal + this.#piece * (this.#speed - 1) / 2 + 0.25;
    let from = Math.max(earliest, Math.ceil(this.#centre - this.#search));
    const length = Math.max(this.#clear, Math.min(this.#piece, this.#wait - this.#lead, limit - from));
    const to = Math.max(from, Math.min(from + 2 * this.#search, Math.floor(limit - length)));
    from = Math.min(from, Math.max(earliest, to - 2 * this.#search));
    this.#hold = Math.ceil(length);
    return this.#handOver(this.#bestStart(from, to), this.#slope);
  }

  #handOver(start: number, slope: Float32Array): number {
    this.#old = this.#read;
    this.#read = start;
    this.#slopeNow = slope;
    this.#faded = 0;
    return slope.length;
  }

  /**
   * Position in [from, to] whose next few milliseconds look most like the way the current piece would go on.
   * Two passes: every fourth frame on an averaged signal, then single frames around the best of those.
   */
  #bestStart(from: number, to: number): number {
    const n = this.#fade, centre = this.#centre, span = 2 * this.#search;
    let best = from, bestScore = -Infinity;
    const goal = Math.round(this.#read / COARSE);
    for (let at = Math.ceil(from / COARSE); at * COARSE <= to; at++) {
      const score = similarity(this.#low, MASK >> 2, goal, at, n / COARSE) - nearness(at * COARSE, centre, span);
      if (score > bestScore) { bestScore = score; best = at * COARSE; }
    }
    const low = Math.max(from, best - COARSE), high = Math.min(to, best + COARSE);
    bestScore = -Infinity;
    for (let at = low; at <= high; at++) {
      const score = similarity(this.#sum, MASK, this.#read, at, n) - nearness(at, centre, span);
      if (score > bestScore) { bestScore = score; best = at; }
    }
    return best;
  }

  #render(out: Float32Array[], offset: number, count: number): void {
    const slope = this.#slopeNow, faded = this.#faded, read = this.#read;
    const fading = faded < slope.length;
    const old = fading ? this.#old : 0;
    for (let c = 0; c < this.#channels; c++) {
      const ring = this.#ring[c], to = out[c];
      if (fading) {
        for (let i = 0; i < count; i++) {
          const before = ring[(old + i) & MASK];
          to[offset + i] = before + (ring[(read + i) & MASK] - before) * slope[faded + i];
        }
      } else {
        for (let i = 0; i < count; i++) to[offset + i] = ring[(read + i) & MASK];
      }
    }
    if (fading) {
      this.#old += count;
      this.#faded += count;
    }
  }

  /** Reads the next block of the song, adds up its channels and looks for an onset in it. */
  #fetch(): void {
    const at = this.#filled, start = at & MASK;
    const scratch = this.#scratch, sum = this.#sum;
    this.source(at, FETCH, scratch);
    for (let i = 0; i < FETCH; i++) sum[start + i] = 0;
    for (let c = 0; c < this.#channels; c++) {
      const from = scratch[c], ring = this.#ring[c];
      for (let i = 0; i < FETCH; i++) {
        ring[start + i] = from[i];
        sum[start + i] += from[i];
      }
    }
    let loud = 0;
    for (let i = 0; i < FETCH; i++) loud += sum[start + i] * sum[start + i];
    this.#loud = Math.max(loud, 0.98 * this.#loud);
    if (this.#hits !== sum) {
      for (let i = 0; i < FETCH; i++) this.#hits[start + i] = 0;
      for (let c = 0; c < this.#onsetChannels.length; c++) {
        const from = scratch[this.#onsetChannels[c]];
        for (let i = 0; i < FETCH; i++) this.#hits[start + i] += from[i];
      }
    }
    for (let i = 0; i < FETCH; i += COARSE) {
      this.#low[(start + i) / COARSE] = sum[start + i] + sum[start + i + 1] + sum[start + i + 2] + sum[start + i + 3];
    }
    this.#filled += FETCH;
    this.#detect(at);
  }

  /** An onset is a block with far more energy than the 35 ms before it, in the signal or in its high end. */
  #detect(at: number): void {
    const hits = this.#hits, blocks = this.#energy.length;
    let energy = 0, edge = 0, peak = 0;
    let last = hits[(at - 1) & MASK];
    for (let i = 0; i < FETCH; i++) {
      const x = hits[(at + i) & MASK], step = x - last;
      energy += x * x;
      edge += step * step;
      peak = Math.max(peak, Math.abs(step));
      last = x;
    }
    let usual = 0, usualEdge = 0;
    for (let i = 0; i < blocks; i++) { usual += this.#energy[i]; usualEdge += this.#edge[i]; }
    this.#energy[this.#block] = energy;
    this.#edge[this.#block] = edge;
    this.#block = (this.#block + 1) % blocks;
    // Below -60 dB of full scale nothing counts as an attack, nor does anything 40 dB below the mix. That is what a
    // separator leaves in the drums of a song without drums.
    const floor = FETCH * 1e-6;
    if (energy < 1e-4 * this.#loud) return;
    if (energy < this.#sudden * usual / blocks + floor && edge < this.#sudden * usualEdge / blocks + floor) return;

    // The attack begins where the signal first moves at a good part of the block's fastest pace.
    let i = 0;
    for (last = hits[(at - 1) & MASK]; i < FETCH - 1; i++) {
      const x = hits[(at + i) & MASK];
      if (Math.abs(x - last) >= peak / 4) break;
      last = x;
    }
    if (at + i - this.#found < this.#minGap || at + i < this.#ideal || this.#lastOnset - this.#firstOnset >= ONSETS) return;
    this.#found = at + i;
    this.#onsets[this.#lastOnset++ % ONSETS] = this.#found;
  }
}

/** Correlation of two stretches, from -1 to 1. Zero when either is silent. */
function similarity(signal: Float32Array, mask: number, a: number, b: number, length: number): number {
  let ab = 0, aa = 1e-12, bb = 1e-12;
  for (let i = 0; i < length; i++) {
    const x = signal[(a + i) & mask], y = signal[(b + i) & mask];
    ab += x * y; aa += x * x; bb += y * y;
  }
  return ab / Math.sqrt(aa * bb);
}

/** A steady tone fits equally well one wave earlier or later. This small charge settles it in favour of the nearer one. */
const nearness = (at: number, centre: number, span: number): number => 0.05 * Math.abs(at - centre) / span;
