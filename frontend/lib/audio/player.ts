import { METER, MIX, SLOTS, toPcm, type FromDeck, type ToDeck } from "./protocol.ts";
import { SAMPLE_RATE, STEMS, type Stem, type Stereo } from "../engine/types.ts";

/** Page-side handle on the audio thread. Reads are cheap enough to call every frame. */
export class Player {
  readonly ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  private meters: Float32Array<ArrayBufferLike> = new Float32Array(METER.size);
  private queue: { m: ToDeck; t: Transferable[] }[] = [];
  onEnded: () => void = () => {};
  readonly ready: Promise<void>;

  constructor() {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
    this.ready = this.start();
  }

  private async start() {
    await this.ctx.audioWorklet.addModule("/worklets/deck.js");
    const node = new AudioWorkletNode(this.ctx, "strata-deck", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(this.ctx.destination);
    node.port.onmessage = (e: MessageEvent<FromDeck>) => {
      if (e.data.type === "meters") this.meters = e.data.data;
      else this.onEnded();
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
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  load(frames: number) {
    this.send({ type: "load", frames });
  }
  audio(slot: number, at: number, pcm: [Int16Array, Int16Array]) {
    this.send({ type: "audio", slot, at, left: pcm[0], right: pcm[1] }, [pcm[0].buffer, pcm[1].buffer]);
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

  /** Seconds. What is being heard now, not what was last computed. */
  get position() {
    const lag = (this.ctx.outputLatency || this.ctx.baseLatency || 0) * this.meters[METER.rate];
    return Math.max(0, this.meters[METER.position] / SAMPLE_RATE - lag);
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
export { MIX, SLOTS };
