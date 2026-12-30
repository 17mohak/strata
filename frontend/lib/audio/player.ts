import { fromPcm, GUEST, METER, MIX, SLOTS, toPcm, type FromDeck, type ToDeck } from "./protocol.ts";
import { Flow } from "./clock.ts";
import { Peaks } from "./peaks.ts";
import { SAMPLE_RATE, STEMS, type Stem, type Stereo } from "../engine/types.ts";

/** Page-side handle on the audio thread. Reads are cheap enough to call every frame. */
export class Player {
  readonly ctx: AudioContext;
  /** for the short sounds of the keys, which must answer at once and may drop out */
  readonly quick: AudioContext;
  private node: AudioWorkletNode | null = null;
  private meters: Float32Array<ArrayBufferLike> = new Float32Array(METER.size);
  private queue: { m: ToDeck; t: Transferable[] }[] = [];
  private waiting = new Map<number, (x: [Int16Array, Int16Array]) => void>();
  private asked = 0;
  private flow = new Flow();
  readonly peaks = new Peaks();
  onEnded: () => void = () => {};
  readonly ready: Promise<void>;

  constructor() {
    // The song keeps 150 ms in hand. With the smallest buffer, 10 ms, it tears whenever the computer is busy, and splitting keeps it busy.
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 0.15 });
    // An iPhone with its ring switch on silent mutes web audio unless the page says that it plays music.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
    this.quick = new AudioContext({ latencyHint: "interactive" });
    this.ready = this.start();
  }

  private async start() {
    await this.ctx.audioWorklet.addModule("/worklets/deck.js");
    const node = new AudioWorkletNode(this.ctx, "strata-deck", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(this.ctx.destination);
    node.port.onmessage = (e: MessageEvent<FromDeck>) => {
      const m = e.data;
      // the thread may send some before it has heard of the shared block, and that is the one it writes to from then on
      if (m.type === "meters") this.meters = globalThis.crossOriginIsolated ? this.meters : m.data;
      else if (m.type === "audio") {
        this.waiting.get(m.id)?.([m.left, m.right]);
        this.waiting.delete(m.id);
      } else this.onEnded();
    };
    if (globalThis.crossOriginIsolated) {
      const buffer = new SharedArrayBuffer(METER.size * 4);
      this.meters = new Float32Array(buffer);
      node.port.postMessage({ type: "meters", buffer } satisfies ToDeck);
    }
    this.node = node;
    for (const { m, t } of this.queue) node.port.postMessage(m, t);
    this.queue = [];
  }

  send(m: ToDeck, transfer: Transferable[] = []) {
    if (this.node) this.node.port.postMessage(m, transfer);
    else this.queue.push({ m, t: transfer });
  }

  /** Browsers only allow sound after a gesture; every control that makes sound calls this first. */
  wake() {
    for (const c of [this.ctx, this.quick]) if (c.state !== "running" && c.state !== "closed") void c.resume().catch(() => {}); // a phone call leaves it "interrupted"
  }

  load(frames: number) {
    this.peaks.clear();
    this.send({ type: "load", frames });
  }
  audio(slot: number, at: number, pcm: [Int16Array, Int16Array]) {
    this.peaks.add(slot, at, pcm[0], pcm[1]);
    this.send({ type: "audio", slot, at, left: pcm[0], right: pcm[1] }, [pcm[0].buffer, pcm[1].buffer]);
  }
  /** A stretch of a second song's layer. `room` says where that song sits on the clock. Its peaks count from where it begins. */
  guest(k: number, at: number, pcm: [Int16Array, Int16Array], room: [number, number]) {
    this.peaks.add(GUEST + k, at - room[0], pcm[0], pcm[1]);
    this.send({ type: "audio", slot: GUEST + k, at, left: pcm[0], right: pcm[1], room }, [pcm[0].buffer, pcm[1].buffer]);
  }
  /** The same for all of a second song, in memory that its worker fills while it plays. `heard` tells of each stretch that is there. */
  guestRoom(pcm: [Int16Array, Int16Array][], room: [number, number]) {
    pcm.forEach(([left, right], k) => this.send({ type: "audio", slot: GUEST + k, at: room[0], left, right, room }));
  }
  heard(k: number, at: number, pcm: [Int16Array, Int16Array]) {
    this.peaks.add(GUEST + k, at, pcm[0], pcm[1]);
  }
  clearGuest() {
    this.peaks.clear(STEMS.map((_, k) => GUEST + k));
    this.send({ type: "clear", slots: STEMS.map((_, k) => GUEST + k) });
  }
  extend(frames: number) {
    this.send({ type: "extend", frames });
  }
  /** Move all of the second song on the clock, when the music reaches `at` or now. Seconds. */
  shift(seconds: number, at: number | null = null) {
    this.send({ type: "shift", frames: Math.round(seconds * SAMPLE_RATE), at: at === null ? null : Math.round(at * SAMPLE_RATE) });
  }
  mix(at: number, x: Stereo) {
    this.audio(MIX, at, [toPcm(x[0]), toPcm(x[1])]);
  }
  play(on: boolean) {
    this.wake();
    this.send({ type: "play", on });
  }
  seek(seconds: number) {
    this.send({ type: "seek", frame: Math.round(seconds * SAMPLE_RATE) });
  }
  loop(range: [number, number] | null) {
    this.send({ type: "loop", range: range && [Math.round(range[0] * SAMPLE_RATE), Math.round(range[1] * SAMPLE_RATE)] });
  }
  gain(slot: number, value: number, ms?: number) {
    this.send({ type: "gain", slot, value, ms });
  }
  split(from: number, to: number, brake: number, enter: { slot: number; at: number; value: number }[], thud: number) {
    this.wake();
    const f = (t: number) => Math.round(t * SAMPLE_RATE);
    this.send({ type: "split", from: f(from), to: f(to), brake: f(brake), enter: enter.map((e) => ({ ...e, at: f(e.at) })), thud });
  }
  /** Levels that change at a moment of the music, to within 3 ms. Seconds. */
  due(enter: { slot: number; at: number; value: number }[]) {
    this.send({ type: "due", enter: enter.map((e) => ({ ...e, at: Math.round(e.at * SAMPLE_RATE) })) });
  }
  /** seconds between a command and its sound */
  get lag() {
    return this.ctx.outputLatency || this.ctx.baseLatency || 0;
  }
  master(value: number) {
    this.send({ type: "master", value });
  }
  touch(on: boolean) {
    this.wake();
    this.send({ type: "touch", on });
  }
  turn(rate: number) {
    this.send({ type: "turn", rate });
  }

  async read(slot: number, from: number, to: number): Promise<Stereo> {
    const [l, r] = await this.readPcm(slot, from, to);
    return [fromPcm(l), fromPcm(r)];
  }
  /** Copy part of a layer back out of the audio thread. Frames; `to` is not included. In pieces, because copying a whole song at once
   *  keeps that thread from playing. */
  async readPcm(slot: number, from: number, to: number): Promise<[Int16Array, Int16Array]> {
    const out: [Int16Array, Int16Array] = [new Int16Array(to - from), new Int16Array(to - from)], piece = 4 * SAMPLE_RATE;
    for (let at = from; at < to; at += piece) (await this.readPiece(slot, at, Math.min(to, at + piece))).forEach((x, c) => out[c].set(x, at - from));
    return out;
  }
  private readPiece(slot: number, from: number, to: number): Promise<[Int16Array, Int16Array]> {
    const id = ++this.asked;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.send({ type: "read", id, slot, from, to });
    });
  }
  /** Everything the deck plays, as a stream, for recording. */
  stream(): { stream: MediaStream; stop: () => void } {
    const out = this.ctx.createMediaStreamDestination();
    this.node?.connect(out);
    return { stream: out.stream, stop: () => this.node?.disconnect(out) };
  }

  private ear: { node: AnalyserNode; bins: Uint8Array<ArrayBuffer> } | null = null;
  /** What sounds right now in n bands, 0 to 1, low to high. For a song that has not been measured yet. */
  spectrum(n: number): number[] | null {
    if (!this.node) return null;
    if (!this.ear) {
      const node = new AnalyserNode(this.ctx, { fftSize: 4096, smoothingTimeConstant: 0.6, minDecibels: -80, maxDecibels: -18 });
      this.node.connect(node);
      this.ear = { node, bins: new Uint8Array(node.frequencyBinCount) };
    }
    const { node, bins } = this.ear, hz = (i: number) => 40 * 400 ** (i / n); // 40 Hz to 16 kHz
    node.getByteFrequencyData(bins);
    return Array.from({ length: n }, (_, i) => {
      const a = Math.floor((hz(i) / this.ctx.sampleRate) * 4096), z = Math.max(a + 1, Math.floor((hz(i + 1) / this.ctx.sampleRate) * 4096));
      return Math.max(...bins.subarray(a, z)) / 255;
    });
  }

  /** How often the sound ran dry since the page opened, where the browser tells (Chrome does). */
  get gaps(): number | null {
    return (this.ctx as AudioContext & { playbackStats?: { underrunEvents: number } }).playbackStats?.underrunEvents ?? null;
  }

  /** Seconds. What is being heard now, not what was last computed. */
  get position() {
    const lag = (this.ctx.outputLatency || this.ctx.baseLatency || 0) * this.meters[METER.rate];
    return Math.max(0, this.flow.read(this.meters[METER.position] / SAMPLE_RATE - lag, this.meters[METER.rate], performance.now()));
  }
  get rate() {
    return this.meters[METER.rate];
  }
  level(slot: number): { l: number; r: number; peak: number } {
    const at = METER.stems + 3 * slot;
    return { l: this.meters[at], r: this.meters[at + 1], peak: this.meters[at + 2] };
  }
  stem(s: Stem) {
    return this.level(STEMS.indexOf(s));
  }
}
export { GUEST, MIX, SLOTS };
