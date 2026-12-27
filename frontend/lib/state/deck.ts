/**
 * The one deck. Every control on the device calls a method here, and the keyboard calls the same
 * ones, so there is a single place where behaviour lives. React renders the state; the moving parts
 * (playhead, meters, platter) read the player directly each frame.
 */
import { Clicks } from "../audio/clicks.ts";
import { MIX, Player } from "../audio/player.ts";
import { toPcm } from "../audio/protocol.ts";
import type { BarLevels } from "../engine/events.ts";
import { barTime, nearestBar } from "../engine/metre.ts";
import { SAMPLE_RATE, STEMS, type Analysis, type Relief, type SongEvent, type Stem } from "../engine/types.ts";
import type { Device, FromWorker, ToWorker } from "../work/protocol.ts";
import { correct, type Corrections } from "../engine/corrections.ts";
import { decodeShare } from "../export/shareLink.ts";
import { flatRelief, mirror, startAccount, unmirror } from "./account.ts";
import { DEMOS, loadDemo, type Demo } from "./demos.ts";
import { getSong, hashFile, loadAudio, makeRoom, putSong, removeSong, saveAudio, updateSong } from "./library.ts";
import { Store } from "./store.ts";
import { readTags } from "./tags.ts";

export const TABS = ["crate", "tune", "export", "account", "keys"] as const;
export type Tab = (typeof TABS)[number];

export type Phase =
  | "empty"
  /** fetching or decoding */
  | "loading"
  /** one solid layer; playable, stems not revealed yet */
  | "solid"
  /** the crack is happening */
  | "cracking"
  | "open";

export interface Song {
  id: string;
  title: string;
  artist: string;
  /** "link" is an analysis someone shared: everything but the sound */
  source: "demo" | "file" | "link";
  demo?: Demo;
  /** the file as it was opened, for exports that point back at it */
  fileName?: string;
  duration: number;
}
export interface Strip {
  level: number;
  mute: boolean;
  solo: boolean;
}
export interface Work {
  text: string;
  /** 0..1, or null when there is nothing honest to show */
  progress: number | null;
  /** seconds left, measured from this device's own pace */
  eta: number | null;
  device: Device | null;
}
export interface Loop {
  bar: number;
  bars: number;
}

export interface DeckState {
  song: Song | null;
  phase: Phase;
  /** as the engine heard it */
  base: { analysis: Analysis; levels: BarLevels } | null;
  corrections: Corrections;
  /** the engine's answer with the person's corrections applied; everything reads this one */
  analysis: Analysis | null;
  levels: BarLevels | null;
  relief: Relief | null;
  work: Work | null;
  /** seconds of the song that are already split */
  splitUpTo: number;
  playing: boolean;
  view: "deck" | "section";
  fly: boolean;
  why: boolean;
  pads: "moments" | "loops" | "sections";
  loop: Loop | null;
  cue: number;
  strips: Record<Stem, Strip>;
  master: number;
  clicks: boolean;
  drawer: boolean;
  tab: Tab;
  notice: string | null;
  /** counts cracks, so the stage can run the animation once per crack */
  cracks: number;
  /** counts changes to the crate, so lists know to read it again */
  crate: number;
}

const strip = (): Strip => ({ level: 1, mute: false, solo: false });
const freshStrips = () => Object.fromEntries(STEMS.map((s) => [s, strip()])) as Record<Stem, Strip>;

export const deck = new Store<DeckState>({
  song: null, phase: "empty", base: null, corrections: {}, analysis: null, levels: null, relief: null, work: null, splitUpTo: 0,
  playing: false, view: "deck", fly: false, why: false, pads: "moments", loop: null, cue: 0,
  strips: freshStrips(), master: 0.85, clicks: true, drawer: false, tab: "crate", notice: null, cracks: 0, crate: 0,
});

/** Fader travel to gain: unity at the top, a console-like taper, silence at the bottom. */
export const taper = (v: number) => (v <= 0.005 ? 0 : v ** 1.8);
export const audible = (strips: Record<Stem, Strip>, s: Stem) => {
  const anySolo = STEMS.some((k) => strips[k].solo);
  return !strips[s].mute && (!anySolo || strips[s].solo) && strips[s].level > 0.005;
};

const MODEL_BASE = process.env.NEXT_PUBLIC_MODEL_BASE ?? "/models";
const MAX_SECONDS = 600, MAX_BYTES = 250 * 1024 * 1024;

class Controls {
  private _player: Player | null = null;
  private _clicks: Clicks | null = null;
  private worker: Worker | null = null;
  private job = 0;
  private loading: AbortController | null = null;
  private noticeTimer = 0;

  /** Created on first use in the browser. An AudioContext may exist before a gesture; it just stays silent. */
  get player(): Player {
    if (!this._player) {
      this._player = new Player();
      this._player.master(deck.get().master);
      this._player.onEnded = () => deck.set({ playing: false });
      this._clicks = new Clicks(this._player.ctx);
      this._clicks.quiet = () => deck.get().playing;
    }
    return this._player;
  }
  get position() {
    return this._player?.position ?? 0;
  }
  get rate() {
    return this._player?.rate ?? 0;
  }
  level(s: Stem) {
    return this._player?.stem(s) ?? { l: 0, r: 0, peak: 0 };
  }
  mixLevel() {
    return this._player?.level(MIX) ?? { l: 0, r: 0, peak: 0 };
  }
  sound(kind: Parameters<Clicks["play"]>[0]) {
    this.player.wake();
    this._clicks!.enabled = deck.get().clicks;
    this._clicks!.play(kind);
  }

  notice(text: string | null, ms = 6000) {
    window.clearTimeout(this.noticeTimer);
    deck.set({ notice: text });
    if (text) this.noticeTimer = window.setTimeout(() => deck.set({ notice: null }), ms);
  }

  // ------------------------------------------------------------ loading

  private reset(): AbortSignal {
    this.loading?.abort();
    this.worker?.postMessage({ type: "cancel" } satisfies ToWorker);
    this.job++;
    this.loading = new AbortController();
    this.player.play(false);
    deck.set({ playing: false, phase: "loading", base: null, corrections: {}, analysis: null, levels: null, relief: null, work: null, splitUpTo: 0, loop: null, cue: 0, fly: false, strips: freshStrips(), notice: null });
    return this.loading.signal;
  }

  async openDemo(id = DEMOS[0]?.id) {
    const demo = DEMOS.find((d) => d.id === id);
    if (!demo) return;
    const signal = this.reset();
    deck.set({ song: { id: demo.id, title: demo.title, artist: demo.artist, source: "demo", demo, duration: 0 }, work: { text: "Loading", progress: 0, eta: null, device: null } });
    try {
      const { analysis, levels, stems } = await loadDemo(demo, this.player.ctx, (p) => deck.set((s) => ({ work: s.work && { ...s.work, progress: p } })), signal);
      if (signal.aborted) return;
      const frames = Math.max(...STEMS.map((s) => stems[s][0].length));
      this.player.load(frames);
      STEMS.forEach((s, k) => this.player.audio(k, 0, stems[s]));
      // before the split all four sound together, which is the song itself
      this.applyMix(5);
      deck.set((s) => ({ song: { ...s.song!, duration: analysis.duration }, splitUpTo: analysis.duration, phase: "solid", work: null, cue: 0 }));
      this.settle({ analysis, levels }, (await getSong(demo.id).catch(() => undefined))?.corrections ?? {});
    } catch (e) {
      if (signal.aborted) return;
      deck.set({ phase: "empty", work: null });
      this.notice(`The demo did not load. ${(e as Error).message}`);
    }
  }

  async openFile(file: File) {
    if (!/^(audio|video)\//.test(file.type) && !/\.(mp3|wav|flac|m4a|aac|ogg|opus|aif|aiff|webm|mp4)$/i.test(file.name)) return this.notice(`${file.name} is not an audio file.`);
    if (file.size > MAX_BYTES) return this.notice("That file is over 250 MB. Use a shorter or compressed version.");
    const signal = this.reset(), job = this.job;
    const name = file.name.replace(/\.[^.]+$/, "").replace(/_/g, " ");
    const [artist, title] = name.includes(" - ") ? [name.split(" - ")[0], name.split(" - ").slice(1).join(" - ")] : ["", name];
    deck.set({ song: { id: `file-${job}`, title, artist, source: "file", fileName: file.name, duration: 0 }, work: { text: "Reading the file", progress: null, eta: null, device: null } });
    const data = await file.arrayBuffer();
    const id = await hashFile(data), tags = readTags(data);
    if (signal.aborted) return;
    if (tags.title) deck.set((s) => ({ song: s.song && { ...s.song, title: tags.title!, artist: tags.artist ?? s.song.artist } }));
    const known = await getSong(id).catch(() => undefined);
    if (known && (await this.openStored(known, signal))) return;
    let buffer: AudioBuffer;
    try {
      buffer = await this.player.ctx.decodeAudioData(data);
    } catch {
      if (signal.aborted) return;
      deck.set({ phase: "empty", song: null, work: null });
      return this.notice(`This browser cannot decode ${file.name}. Try MP3 or WAV.`);
    }
    if (signal.aborted) return;
    if (buffer.duration > MAX_SECONDS) {
      deck.set({ phase: "empty", song: null, work: null });
      return this.notice(`That song is ${Math.ceil(buffer.duration / 60)} minutes long. The limit is 10.`);
    }
    if (buffer.duration < 8) {
      deck.set({ phase: "empty", song: null, work: null });
      return this.notice("That clip is under 8 seconds, too short to split.");
    }
    const left = buffer.getChannelData(0).slice(), right = buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0).slice();
    this.player.load(left.length);
    this.player.mix(0, [left, right]);
    this.player.gain(MIX, 1, 1);
    STEMS.forEach((_, k) => this.player.gain(k, 0, 1));
    deck.set((s) => ({ song: { ...s.song!, id, duration: buffer.duration }, phase: "solid", work: { text: "Loading the splitter", progress: null, eta: null, device: null } }));
    this.worker ??= this.startWorker();
    this.worker.postMessage({ type: "split", job, left, right, modelBase: new URL(MODEL_BASE, location.href).href } satisfies ToWorker, [left.buffer, right.buffer]);
  }

  private startWorker() {
    const w = new Worker(new URL("../work/engine.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    w.onerror = (e) => {
      deck.set({ work: null });
      this.notice(`The splitter stopped. ${e.message ?? ""}`);
      this.worker = null;
    };
    return w;
  }

  private receive(m: FromWorker) {
    if (m.job !== this.job) return;
    const work = (patch: Partial<Work>) => deck.set((s) => ({ work: { ...(s.work ?? { text: "", progress: null, eta: null, device: null }), ...patch } }));
    switch (m.type) {
      case "device":
        work({ device: m.device });
        break;
      case "download":
        work({ text: `Fetching the splitter, once · ${Math.round(m.loaded / 1e6)}${m.total ? ` of ${Math.round(m.total / 1e6)}` : ""} MB`, progress: m.total ? m.loaded / m.total : null });
        break;
      case "stage":
        work({ text: m.text, progress: null, eta: null });
        break;
      case "block":
        STEMS.forEach((s, k) => this.player.audio(k, Math.round(m.at), m.pcm[s]));
        work({ text: "Splitting", progress: m.done / m.total, eta: m.perWindow ? ((m.total - m.done) * m.perWindow) / 1000 : null });
        break;
      case "relief":
        deck.set((s) => ({ relief: mergeRelief(s.relief, m.relief, m.upTo, s.song?.duration ?? 0), splitUpTo: m.upTo + m.relief.columns / m.relief.rate }));
        break;
      case "result":
        deck.set({ splitUpTo: m.analysis.duration, work: null });
        void this.finish({ analysis: m.analysis, levels: m.levels });
        break;
      case "failed":
        deck.set({ work: null });
        this.notice(`Could not split this song. ${m.message}`, 12000);
        break;
    }
  }

  /** Take an analysis, apply what the person corrected, and hand the result to everything else. */
  private settle(base: { analysis: Analysis; levels: BarLevels }, corrections: Corrections) {
    const { analysis, levels } = correct(base, corrections);
    deck.set({ base, corrections, analysis, levels, relief: analysis.relief });
  }

  setCorrections(patch: Partial<Corrections> | null) {
    const { base, corrections, song, loop } = deck.get();
    if (!base || !song) return;
    const next = patch === null ? {} : { ...corrections, ...patch };
    this.settle(base, next);
    if (loop) this.setLoop(loop); // the same bars, now somewhere else
    void updateSong(song.id, { corrections: next }).then(() => mirror(song.id)).catch(() => {});
  }

  /** A fresh upload is ready: crack it, then put it in the crate while it plays. */
  private async finish(base: { analysis: Analysis; levels: BarLevels }) {
    const { song } = deck.get(), job = this.job;
    if (!song) return;
    const old = await getSong(song.id).catch(() => undefined);
    if (job !== this.job) return;
    this.settle(base, old?.corrections ?? {});
    this.crack();
    const entry = { id: song.id, title: song.title, artist: song.artist, fileName: song.fileName ?? "", added: Date.now(), ...base, corrections: old?.corrections ?? {}, cue: 0, audio: false };
    try {
      await putSong(entry);
      deck.set((s) => ({ crate: s.crate + 1 }));
      const frames = Math.round(base.analysis.duration * SAMPLE_RATE);
      await makeRoom(frames * 16, song.id);
      const audio = await saveAudio(song.id, (k) => this.player.readPcm(k, 0, frames));
      await updateSong(song.id, { audio });
      await mirror(song.id);
    } catch {
      this.notice("This browser would not let Strata keep the song. It plays now, and will need splitting again next time.");
    }
  }

  /** Reopen a song from the crate without splitting it again. */
  private async openStored(s: Awaited<ReturnType<typeof getSong>> & object, signal: AbortSignal): Promise<boolean> {
    if (!s.audio) return false;
    deck.set({ song: { id: s.id, title: s.title, artist: s.artist, source: "file", fileName: s.fileName, duration: 0 }, work: { text: "Opening from the crate", progress: null, eta: null, device: null } });
    const stems = await loadAudio(s.id);
    if (signal.aborted) return true;
    if (!stems) {
      await updateSong(s.id, { audio: false });
      return false;
    }
    this.player.load(stems.drums[0].length);
    STEMS.forEach((k, i) => this.player.audio(i, 0, stems[k]));
    this.applyMix(5);
    deck.set((d) => ({ song: { ...d.song!, duration: s.analysis.duration }, splitUpTo: s.analysis.duration, phase: "solid", work: null, cue: s.cue }));
    this.settle({ analysis: s.analysis, levels: s.levels }, s.corrections);
    return true;
  }

  /** Take a song out of the crate, sound and all. */
  async forget(id: string) {
    await removeSong(id);
    await unmirror(id);
    deck.set((s) => ({ crate: s.crate + 1 }));
  }

  async openCrate(id: string) {
    const signal = this.reset(), s = await getSong(id).catch(() => undefined);
    if (signal.aborted) return;
    if (!s) {
      deck.set({ phase: "empty", song: null, work: null });
      return this.notice("That song is no longer in the crate.");
    }
    if (!(await this.openStored(s, signal))) {
      deck.set({ phase: "empty", song: null, work: null });
      this.notice(`Drop ${s.fileName || s.title} on the deck again. Its sound was cleared to make room, or it was added on another device.`, 10000);
    }
  }

  /** Whatever the address asks for: a shared analysis, a demo by name, or the first demo. */
  async start() {
    void startAccount().then((problem) => problem && this.notice(problem));
    const url = new URL(location.href), demo = url.searchParams.get("demo");
    const code = /^#s=(.+)$/.exec(url.hash)?.[1];
    if (code && !demo) {
      const shared = await decodeShare(code);
      if (shared) return this.openLink(shared);
      this.notice("That link is damaged or from a newer version. Here is a demo instead.");
    }
    return this.openDemo(DEMOS.some((d) => d.id === demo) ? demo! : undefined);
  }

  private openLink(s: NonNullable<Awaited<ReturnType<typeof decodeShare>>>) {
    this.reset();
    // no sound travelled with the link, so the ground is drawn flat instead of invented
    const { duration } = s.analysis, relief = flatRelief(duration);
    const analysis = { ...s.analysis, relief };
    deck.set({ song: { id: "link", title: s.title, artist: s.artist, source: "link", duration }, phase: "open", view: "section", work: null, splitUpTo: duration, base: null, analysis, levels: null, relief });
  }

  // ------------------------------------------------------------ the split

  /** The moment the song breaks into layers. Runs from the SPLIT key, or by itself when an upload is ready. */
  crack() {
    const s = deck.get();
    if (s.phase !== "solid" || !s.analysis) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.player.wake();
    this._clicks!.enabled = s.clicks;
    this._clicks!.crack(reduced);
    deck.set({ phase: "cracking", cracks: s.cracks + 1, view: "deck", fly: false });
    if (s.song?.source === "file") {
      this.player.gain(MIX, 0, 60);
      this.applyMix(60);
    }
    window.setTimeout(() => deck.get().phase === "cracking" && deck.set({ phase: "open" }), reduced ? 500 : 2600);
  }

  /** Put the layers back together. */
  close() {
    if (deck.get().phase !== "open") return;
    this.sound("toggle");
    deck.set({ phase: "solid", strips: freshStrips(), fly: false });
    this.applyMix(120);
  }

  /** Back to one block at once, without the mechanics; used before recording the split. */
  toSolid() {
    if (deck.get().playing) this.toggle();
    this.setLoop(null);
    deck.set({ phase: "solid", strips: freshStrips(), fly: false, view: "deck", drawer: false });
    this.applyMix(5);
  }

  // ------------------------------------------------------------ transport

  toggle() {
    const s = deck.get();
    if (!s.song || !s.song.duration) return;
    if (s.song.source === "link") return this.notice("A shared link carries the analysis, not the sound.");
    const on = !s.playing;
    if (on && this.position >= s.song.duration - 0.05) this.player.seek(0);
    this.player.play(on);
    deck.set({ playing: on });
  }
  /** Stopped: set the cue here. Playing: go back to it and stop, as on any club deck. */
  cueKey() {
    const s = deck.get();
    if (!s.song) return;
    if (s.playing) {
      this.player.play(false);
      this.player.seek(s.cue);
      deck.set({ playing: false });
    } else if (Math.abs(this.position - s.cue) > 0.05) {
      const cue = s.analysis ? this.snapBeat(this.position) : this.position;
      deck.set({ cue });
      const { id, source } = s.song;
      if (source === "file") void updateSong(id, { cue }).then(() => mirror(id)).catch(() => {});
    } else this.player.seek(s.cue);
  }
  private snapBeat(t: number) {
    const b = deck.get().analysis!.grid.beats;
    let best = b[0] ?? 0;
    for (const x of b) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
    return Math.abs(best - t) < 0.4 ? best : t;
  }
  seek(t: number) {
    const s = deck.get();
    if (!s.song) return;
    const to = Math.max(0, Math.min(s.song.duration - 0.02, t));
    if (s.loop && s.analysis) {
      const [a, b] = this.loopRange(s.loop);
      if (to < a - 0.01 || to >= b) this.setLoop(null);
    }
    this.player.seek(to);
  }
  /** Relative move that keeps the groove: whole bars, same place in the bar. */
  jumpBars(n: number) {
    const a = deck.get().analysis;
    if (!a) return this.seek(this.position + 2 * n);
    this.seek(this.position + (n * 60 * a.grid.beatsPerBar) / a.grid.bpm);
  }
  jumpTo(e: SongEvent | { time: number }) {
    this.seek(e.time);
  }
  nextMoment(dir: 1 | -1) {
    const { analysis } = deck.get();
    if (!analysis) return;
    const times = moments(analysis).map((e) => e.time), t = this.position;
    const next = dir > 0 ? times.find((x) => x > t + 0.3) : [...times].reverse().find((x) => x < t - 1);
    if (next !== undefined) this.seek(next);
  }

  // ------------------------------------------------------------ loops

  loopRange(l: Loop): [number, number] {
    const g = deck.get().analysis!.grid;
    const at = (bar: number) => {
      const whole = Math.floor(bar), f = bar - whole;
      return barTime(g, whole) + f * (barTime(g, whole + 1) - barTime(g, whole));
    };
    return [Math.max(0, at(l.bar)), Math.min(deck.get().song!.duration, at(l.bar + l.bars))];
  }
  setLoop(l: Loop | null) {
    const s = deck.get();
    if (l && !s.analysis) return;
    deck.set({ loop: l });
    this.player.loop(l && this.loopRange(l));
    if (l) {
      const [a, b] = this.loopRange(l), t = this.position;
      if (t < a || t >= b) this.player.seek(a);
    }
  }
  /** Loop from the bar being heard. Pressing the lit length again leaves the loop. */
  loopHere(bars: number) {
    const { analysis, loop } = deck.get();
    if (!analysis) return;
    if (loop && loop.bars === bars) return this.setLoop(null);
    if (loop) return this.setLoop({ bar: loop.bar, bars });
    const g = analysis.grid, t = this.position;
    let bar = nearestBar(g, t);
    if (barTime(g, bar) > t + 0.02) bar--;
    bar = Math.max(0, bar);
    if (bars < 1) bar += Math.floor((t - barTime(g, bar)) / ((60 * g.beatsPerBar * bars) / g.bpm)) * bars;
    this.setLoop({ bar, bars });
  }

  // ------------------------------------------------------------ mixer

  private applyMix(ms = 8) {
    const { strips } = deck.get();
    STEMS.forEach((s, k) => this.player.gain(k, audible(strips, s) ? taper(strips[s].level) : 0, ms));
  }
  setLevel(s: Stem, level: number) {
    deck.set((d) => ({ strips: { ...d.strips, [s]: { ...d.strips[s], level: Math.max(0, Math.min(1, level)) } } }));
    this.applyMix();
  }
  mute(s: Stem) {
    deck.set((d) => ({ strips: { ...d.strips, [s]: { ...d.strips[s], mute: !d.strips[s].mute } } }));
    this.applyMix();
  }
  solo(s: Stem, exclusive = false) {
    deck.set((d) => {
      const on = !d.strips[s].solo;
      const strips = { ...d.strips };
      if (exclusive) for (const k of STEMS) strips[k] = { ...strips[k], solo: false };
      strips[s] = { ...strips[s], solo: on };
      return { strips };
    });
    this.applyMix();
  }
  setMaster(v: number) {
    const master = Math.max(0, Math.min(1, v));
    deck.set({ master });
    this.player.master(taper(master));
  }
}

/** The moments worth a pad: drops, vocal entries and breakdowns, in song order. */
export function moments(a: Analysis): SongEvent[] {
  return a.events.filter((e) => e.kind === "drop" || e.kind === "vocal-in" || e.kind === "breakdown");
}

function mergeRelief(old: Relief | null, part: Relief, at: number, duration: number): Relief {
  const columns = Math.ceil(duration * part.rate), bands = part.bands;
  const fresh = (): Relief => ({
    rate: part.rate, columns, bands,
    level: Object.fromEntries(STEMS.map((s) => [s, new Float32Array(columns)])) as Relief["level"],
    bandLevel: Object.fromEntries(STEMS.map((s) => [s, new Uint8Array(columns * bands)])) as Relief["bandLevel"],
  });
  const next = old && old.columns === columns ? { ...old } : fresh();
  const from = Math.round(at * part.rate), n = Math.min(part.columns, columns - from);
  for (const s of STEMS) {
    next.level[s].set(part.level[s].subarray(0, n), from);
    next.bandLevel[s].set(part.bandLevel[s].subarray(0, n * bands), from * bands);
  }
  return next;
}

export const controls = new Controls();
export { toPcm, SAMPLE_RATE };
