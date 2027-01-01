/**
 * The one deck. Every control on the device calls a method here, and the keyboard calls the same
 * ones, so there is a single place where behaviour lives. React renders the state; the moving parts
 * (playhead, meters, platter) read the player directly each frame.
 */
import { Clicks } from "../audio/clicks.ts";
import { BREAK, choose } from "../audio/breakup.ts";
import { GUEST, MIX, Player } from "../audio/player.ts";
import { toPcm } from "../audio/protocol.ts";
import type { BarLevels } from "../engine/events.ts";
import { barTime, nearestBar } from "../engine/metre.ts";
import { SAMPLE_RATE, STEMS, type Analysis, type Relief, type SongEvent, type Stem } from "../engine/types.ts";
import type { Device, FromWorker, ToListener, ToSplitter } from "../work/protocol.ts";
import { correct, type Corrections } from "../engine/corrections.ts";
import { CloudSplitter, MAX_BYTES as CLOUD_BYTES } from "../cloud/client.ts";
import { decodeShare } from "../export/shareLink.ts";
import { account, flatRelief, mirror, startAccount, unmirror } from "./account.ts";
import { DEMOS, loadAnalysis, loadLayers, type Demo } from "./demos.ts";
import { getSong, hashFile, loadAudio, makeRoom, putSong, removeSong, saveAudio, updateSong } from "./library.ts";
import { drive, dropDrive, keepOriginal, tendDrive } from "./drive.ts";
import { demoEdits, keepDemo } from "./edits.ts";
import { NO_DRIVE, waysTo } from "./layers.ts";
import { dropSound } from "./sound.ts";
import { Store } from "./store.ts";
import { isSong, Line, nameOf } from "./queue.ts";
import { readTags, type Tags } from "./tags.ts";
import { countSong, startTitles } from "./titles.ts";

export const TABS = ["match", "crate", "mash", "stack", "tune", "export", "account", "keys"] as const;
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
  /** only in a mashup, once a solo was pressed there: silent because of one in the other song */
  hushed?: boolean;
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
  /** seconds the transport runs over: the song, or more when a second one rings on after it */
  total: number;
  work: Work | null;
  /** seconds of the song that are already split */
  splitUpTo: number;
  playing: boolean;
  view: "deck" | "section";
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
  /** a question only the person can answer, with what each key does */
  ask: { text: string; keys: { name: string; go: () => void }[] } | null;
  /** counts changes to the crate, so lists know to read it again */
  crate: number;
}

const strip = (): Strip => ({ level: 1, mute: false, solo: false });
export const freshStrips = () => Object.fromEntries(STEMS.map((s) => [s, strip()])) as Record<Stem, Strip>;

export const deck = new Store<DeckState>({
  song: null, phase: "empty", base: null, corrections: {}, analysis: null, levels: null, relief: null, total: 0, work: null, splitUpTo: 0,
  playing: false, view: "deck", why: false, pads: "moments", loop: null, cue: 0,
  strips: freshStrips(), master: 0.85, clicks: true, drawer: false, tab: "crate", notice: null, ask: null, crate: 0,
});

/** Fader travel to gain: unity at the top, a console-like taper, silence at the bottom. */
export const taper = (v: number) => (v <= 0.005 ? 0 : v ** 1.8);
export const audible = (strips: Record<Stem, Strip>, s: Stem) => {
  const { solo, mute, hushed, level } = strips[s], anySolo = STEMS.some((k) => strips[k].solo);
  // most layers of a mashup are muted, and a solo is how to listen into one
  return level > 0.005 && !hushed && (!anySolo || solo) && (!mute || (solo && hushed === false));
};

const MODELS = () => new URL(process.env.NEXT_PUBLIC_MODEL_BASE ?? "/models", location.href).href;
/** ?gpu=off tries the path of a device without WebGPU. */
const GPU_OFF = () => new URLSearchParams(location.search).get("gpu") === "off";
async function hasGpu(): Promise<boolean> {
  if (GPU_OFF()) return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  return !!(await gpu?.requestAdapter().catch(() => null))?.features.has("shader-f16");
}
/** Job number of fingerprints; splits count up from one. */
const DNA_JOB = -1;
const MAX_SECONDS = 600, MAX_BYTES = 250 * 1024 * 1024;

class Controls {
  private _player: Player | null = null;
  private _clicks: Clicks | null = null;
  private splitter: Worker | null = null;
  private listener: Worker | null = null;
  /** bytes on their way to each worker, so one honest total is shown */
  private incoming = { split: [0, 0], listen: [0, 0] };
  private job = 0;
  /** what the file on the deck says about itself, for counting it once it is split */
  private tags: Tags = {};
  private loading: AbortController | null = null;
  private noticeTimer = 0;
  /** Where in the song each layer comes back when SPLIT starts a song that stood still, in STEMS order. null when the music simply plays on. */
  enter: number[] | null = null;

  /** Created on first use in the browser. An AudioContext may exist before a gesture; it just stays silent. */
  get player(): Player {
    if (!this._player) {
      this._player = new Player();
      this._player.master(taper(deck.get().master));
      this._player.onEnded = () => deck.set({ playing: false });
      this._clicks = new Clicks(this._player.quick);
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
    if (deck.get().clicks && (kind === "press" || kind === "toggle")) navigator.vibrate?.(8);
  }

  notice(text: string | null, ms = 6000) {
    window.clearTimeout(this.noticeTimer);
    deck.set({ notice: text });
    if (text) this.noticeTimer = window.setTimeout(() => deck.set({ notice: null }), ms);
  }

  // ------------------------------------------------------------ loading

  private reset(): AbortSignal {
    this.loading?.abort();
    // a song in the background keeps the workers until the deck needs them itself
    if (!this.line.active) {
      this.splitter?.postMessage({ type: "cancel" } satisfies ToSplitter);
      this.listener?.postMessage({ type: "cancel" } satisfies ToListener);
    }
    this.incoming = { split: [0, 0], listen: [0, 0] };
    this.job++;
    this.loading = new AbortController();
    this.silent = false;
    this.player.play(false);
    deck.set({ playing: false, phase: "loading", base: null, corrections: {}, analysis: null, levels: null, relief: null, total: 0, work: null, splitUpTo: 0, loop: null, cue: 0, strips: freshStrips(), notice: null, ask: null });
    return this.loading.signal;
  }

  async openDemo(id = DEMOS[0]?.id) {
    const demo = DEMOS.find((d) => d.id === id);
    if (!demo) return;
    const signal = this.reset();
    deck.set({ song: { id: demo.id, title: demo.title, artist: demo.artist, source: "demo", demo, duration: 0 }, work: { text: "Loading", progress: null, eta: null, device: null } });
    try {
      const { analysis, levels } = await loadAnalysis(demo, signal), { corrections, cue } = demoEdits(demo.id);
      if (signal.aborted) return;
      this.player.load(Math.round(analysis.duration * SAMPLE_RATE));
      // before the split all four sound together, which is the song itself
      this.applyMix(5);
      this.early = false;
      this.silent = true;
      deck.set((s) => ({ song: { ...s.song!, duration: analysis.duration }, total: analysis.duration, splitUpTo: analysis.duration, phase: "solid", work: { text: "Loading the sound", progress: 0, eta: null, device: null }, cue }));
      this.settle({ analysis, levels }, corrections);
      await loadLayers(demo, this.player.ctx, (s, pcm, done) => {
        this.player.audio(STEMS.indexOf(s), 0, pcm);
        deck.set((d) => ({ work: d.work && { ...d.work, progress: done } }));
      }, signal);
      if (signal.aborted) return;
      this.silent = false;
      deck.set({ work: null });
      if (this.early) this.toggle();
    } catch (e) {
      if (signal.aborted) return;
      this.silent = false;
      deck.set({ phase: "empty", song: null, work: null });
      this.notice(`The demo did not load. ${(e as Error).message}`);
    }
  }
  /** the picture is there and the sound is still coming; `early` remembers that play was pressed meanwhile */
  private silent = false;
  private early = false;

  /** Songs that wait their turn in the background. */
  readonly line = new Line({
    busy: () => !!deck.get().work || !!deck.get().ask || deck.get().phase === "loading",
    decode: (data) => this.player.ctx.decodeAudioData(data),
    splitter: (m, t) => this.tellSplitter(m, t),
    listener: (m, t) => this.tellListener(m, t),
    models: MODELS,
    saved: (id) => {
      deck.set((s) => ({ crate: s.crate + 1 }));
      void mirror(id).catch(() => {});
    },
  });

  /** One song goes on the deck. Of many, the first goes on the deck and the rest wait in line. */
  openFiles(files: File[]) {
    const songs = files.filter(isSong);
    if (!songs.length) return this.notice(files.length ? "No audio files in there." : null);
    // a deck that is busy or playing is left alone when many arrive
    const free = songs.length === 1 || !(deck.get().playing || deck.get().work);
    if (free) void this.openFile(songs[0]);
    const rest = songs.slice(free ? 1 : 0);
    if (!rest.length) return;
    this.line.add(rest);
    deck.set({ drawer: true, tab: "crate" });
    this.notice(`${rest.length} ${rest.length === 1 ? "song" : "songs"} in line. Keep this tab open while they are split.`, 9000);
  }

  async openFile(file: File) {
    if (!isSong(file)) return this.notice(`${file.name} is not an audio file.`);
    if (file.size > MAX_BYTES) return this.notice("That file is over 250 MB. Use a shorter or compressed version.");
    const signal = this.reset(), job = this.job;
    const [artist, title] = nameOf(file.name);
    deck.set({ song: { id: `file-${job}`, title, artist, source: "file", fileName: file.name, duration: 0 }, work: { text: "Reading the file", progress: null, eta: null, device: null } });
    const data = await file.arrayBuffer();
    const id = await hashFile(data), tags = readTags(data);
    if (signal.aborted) return;
    this.tags = tags;
    if (tags.title) deck.set((s) => ({ song: s.song && { ...s.song, title: tags.title!, artist: tags.artist ?? s.song.artist } }));
    const known = await getSong(id).catch(() => undefined);
    void keepOriginal(id, file).then(() => known && tendDrive());
    if (known && ((await this.openStored(known, signal)) || (await this.openAccount(known, signal, true)))) return;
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
    deck.set((s) => ({ song: { ...s.song!, id, duration: buffer.duration }, total: buffer.duration, phase: "solid", work: { text: "Loading the splitter", progress: null, eta: null, device: null } }));
    const here = () => {
      deck.set({ ask: null });
      this.line.stepBack();
      this.tellSplitter({ type: "split", job, left, right, modelBase: MODELS() }, [left.buffer, right.buffer]);
      this.tellListener({ type: "ready", job, modelBase: MODELS() });
    };
    if (await hasGpu()) return here();
    // Without WebGPU this device needs minutes. The cloud is quicker, but it means an upload, so the person decides.
    const cloud = new CloudSplitter({ url: process.env.NEXT_PUBLIC_STRATA_CLOUD_URL }), now = await cloud.state(signal).catch(() => null);
    if (signal.aborted) return;
    if (now?.state !== "ready" || now.waitSeconds > 0 || file.size > CLOUD_BYTES) {
      if (now && now.state !== "not-configured") this.notice(now.state === "ready" ? "Too many uploads this hour, or the file is over 60 MB. Splitting here instead, which takes a few minutes." : now.text, 9000);
      return here();
    }
    deck.set({
      work: null,
      ask: {
        text: "This browser has no WebGPU, so splitting here takes minutes. The cloud is faster: the song is uploaded, split and deleted again.",
        keys: [{ name: "SPLIT HERE", go: here }, { name: "USE THE CLOUD", go: () => void this.splitInCloud(cloud, file, job, buffer.length, signal, here) }],
      },
    });
  }

  private async splitInCloud(cloud: CloudSplitter, file: File, job: number, frames: number, signal: AbortSignal, here: () => void) {
    const work = (text: string, progress: number | null = null) => deck.set({ ask: null, work: { text, progress, eta: null, device: null } });
    try {
      work("Uploading", 0);
      const { stems, gain } = await cloud.split(file, {
        signal,
        onProgress: (p) => work({ upload: "Uploading", waiting: "Waiting for a machine", splitting: "Splitting in the cloud", download: "Fetching the layers" }[p.step], "done" in p ? p.done : null),
      });
      work("Reading the layers");
      const mono = {} as Record<Stem, Float32Array>;
      await Promise.all(STEMS.map(async (s, k) => {
        const b = await this.player.ctx.decodeAudioData(await stems[s].arrayBuffer());
        if (signal.aborted) return;
        // the service turns all layers down together when one would clip; undo that, and trim to the song
        const fit = (c: number) => {
          const x = new Float32Array(frames), y = b.getChannelData(Math.min(c, b.numberOfChannels - 1)).subarray(0, frames);
          for (let i = 0; i < y.length; i++) x[i] = y[i] / gain;
          return x;
        };
        const l = fit(0), r = fit(1);
        this.player.audio(k, 0, [toPcm(l), toPcm(r)]);
        mono[s] = l.map((v, i) => (v + r[i]) / 2);
      }));
      if (signal.aborted) return;
      this.tellListener({ type: "analyse", job, stems: mono, relief: true, modelBase: MODELS() }, STEMS.map((s) => mono[s].buffer));
    } catch (e) {
      if (signal.aborted) return;
      deck.set({ work: null, ask: { text: (e as Error).message, keys: [{ name: "SPLIT HERE", go: here }] } });
    }
  }

  /** The song's fingerprint, layer by layer: from the demo folder, the crate, or worked out here. */
  async fingerprint(onProgress: (text: string, p: number | null) => void): Promise<Float32Array | null> {
    const { song } = deck.get();
    if (!song || song.source === "link") return null;
    if (song.demo) {
      const r = await fetch(`/demos/${song.id}/dna.bin`);
      return r.ok ? new Float32Array(await r.arrayBuffer()) : null;
    }
    const known = await getSong(song.id).catch(() => undefined);
    if (known?.dna) return Float32Array.from(known.dna);
    onProgress("Listening to each layer", null);
    const frames = Math.round(song.duration * SAMPLE_RATE), stems = {} as Record<Stem, Float32Array>;
    for (const [k, s] of STEMS.entries()) {
      const [l, r] = await this.player.read(k, 0, frames);
      stems[s] = l.map((v, i) => (v + r[i]) / 2);
    }
    this.line.stepBack();
    const raw = await new Promise<Float32Array>((ok, no) => {
      this.onDna = (m) => {
        if (m.type === "download") return onProgress(`Fetching the listening model, once · ${Math.round(m.loaded / 1e6)}${m.total ? ` of ${Math.round(m.total / 1e6)}` : ""} MB`, m.total ? m.loaded / m.total : null);
        if (m.message) return no(new Error(m.message));
        if (m.raw) return ok(m.raw);
        onProgress("Listening to each layer", m.of ? m.done / m.of : null);
      };
      this.tellListener({ type: "dna", job: DNA_JOB, stems, modelBase: MODELS() }, STEMS.map((s) => stems[s].buffer));
    }).finally(() => (this.onDna = null));
    void updateSong(song.id, { dna: Array.from(raw) }).catch(() => {});
    return raw;
  }
  private onDna: ((m: Extract<FromWorker, { type: "dna" | "download" }>) => void) | null = null;

  private tellSplitter(m: ToSplitter, transfer: Transferable[] = []) {
    this.splitter ??= this.employ(new Worker(new URL("../work/split.worker.ts", import.meta.url), { type: "module", ...(GPU_OFF() ? { name: "no-gpu" } : {}) }), () => (this.splitter = null));
    this.splitter.postMessage(m, transfer);
  }
  private tellListener(m: ToListener, transfer: Transferable[] = []) {
    this.listener ??= this.employ(new Worker(new URL("../work/listen.worker.ts", import.meta.url), { type: "module" }), () => (this.listener = null));
    this.listener.postMessage(m, transfer);
  }
  private employ(w: Worker, gone: () => void) {
    w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    w.onerror = (e) => {
      deck.set({ work: null });
      this.line.stepBack();
      this.notice(`The splitter stopped. ${e.message ?? ""}`);
      gone();
    };
    return w;
  }

  private receive(m: FromWorker) {
    if (this.line.hear(m)) return;
    if (m.job === DNA_JOB) {
      if (m.type === "dna" || m.type === "download") this.onDna?.(m);
      return;
    }
    if (m.job !== this.job) return;
    const work = (patch: Partial<Work>) => deck.set((s) => ({ work: { ...(s.work ?? { text: "", progress: null, eta: null, device: null }), ...patch } }));
    switch (m.type) {
      case "device":
        work({ device: m.device });
        break;
      case "download":
        this.incoming[m.from] = [m.loaded, m.total];
        if (deck.get().work?.text !== "Splitting") {
          const { split, listen } = this.incoming, loaded = split[0] + listen[0], total = split[1] + listen[1], known = !!split[1] && loaded < total;
          work({ text: `Fetching the splitter, once · ${Math.round(loaded / 1e6)}${known ? ` of ${Math.round(total / 1e6)}` : ""} MB`, progress: known ? loaded / total : null });
          if (loaded >= total && total) work({ text: "Setting up the splitter for this device", progress: null });
        }
        break;
      case "layers":
        work({ text: "Listening for beats and sections", progress: null, eta: null });
        this.tellListener({ type: "analyse", job: m.job, stems: m.stems, relief: false, modelBase: MODELS() }, STEMS.map((s) => m.stems[s].buffer));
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
        countSong(this.tags, false);
        break;
    }
  }

  /** Take an analysis, apply what the person corrected, and hand the result to everything else. */
  private settle(base: { analysis: Analysis; levels: BarLevels }, corrections: Corrections) {
    const { analysis, levels } = correct(base, corrections);
    deck.set({ base, corrections, analysis, levels, relief: analysis.relief });
  }

  /** Where a correction or a cue is kept: a demo's on this device, a song's with the song. */
  private remember({ id, source }: Song, patch: { corrections: Corrections } | { cue: number }) {
    if (source === "demo") keepDemo(id, patch);
    else void updateSong(id, patch).then(() => mirror(id)).catch(() => {});
  }

  setCorrections(patch: Partial<Corrections> | null) {
    const { base, corrections, song, loop } = deck.get();
    if (!base || !song) return;
    const next = patch === null ? {} : { ...corrections, ...patch };
    this.settle(base, next);
    if (loop) this.setLoop(loop); // the same bars, now somewhere else
    this.remember(song, { corrections: next });
  }

  /** A fresh upload is ready: crack it, then put it in the crate while it plays. */
  private async finish(base: { analysis: Analysis; levels: BarLevels }) {
    const { song } = deck.get(), job = this.job;
    if (!song) return;
    const old = await getSong(song.id).catch(() => undefined);
    if (job !== this.job) return;
    this.settle(base, old?.corrections ?? {});
    this.crack(false);
    window.mohakTrack?.("split");
    countSong(this.tags, true, base.analysis.grid.bpm, base.analysis.key.camelot);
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
    deck.set((d) => ({ song: { ...d.song!, duration: s.analysis.duration }, total: s.analysis.duration, splitUpTo: s.analysis.duration, phase: "solid", work: null, cue: s.cue }));
    this.settle({ analysis: s.analysis, levels: s.levels }, s.corrections);
    return true;
  }

  /**
   * Open a song whose sound is in the person's Drive or in the account, and keep it on this device for next time. False when it is
   * in neither. `file`: they just dropped its file, so when it cannot be fetched it can still be split.
   */
  private async openAccount(s: Awaited<ReturnType<typeof getSong>> & object, signal: AbortSignal, file = false): Promise<boolean> {
    const job = this.job, looking = window.setTimeout(() => !signal.aborted && deck.set({ work: { text: "Looking for the sound", progress: null, eta: null, device: null } }), 400);
    const { ways, sure } = await waysTo(s.id).finally(() => window.clearTimeout(looking));
    if (signal.aborted) return true;
    let frames = 0, analysis = s.analysis, problem = sure ? "" : NO_DRIVE;
    for (const way of ways) {
      const text = `Fetching from ${way.place}`;
      deck.set({ song: { id: s.id, title: s.title, artist: s.artist, source: "file", fileName: s.fileName, duration: 0 }, work: { text, progress: null, eta: null, device: null } });
      try {
        await way.fetch(s.id, this.player.ctx, {
          progress: (progress) => deck.set({ work: { text, progress, eta: null, device: null } }),
          start: (p) => {
            frames = p.frames;
            analysis = { ...s.analysis, relief: p.relief };
            this.player.load(frames);
            this.applyMix(5);
            deck.set({ work: { text: "Opening", progress: null, eta: null, device: null } });
          },
          layer: (k, pcm) => this.player.audio(STEMS.indexOf(k), 0, pcm),
        }, signal);
        problem = "";
        break;
      } catch (e) {
        if (signal.aborted) return true;
        problem = (e as Error).message;
      }
    }
    if (signal.aborted) return true;
    if (problem && !file) {
      deck.set({ phase: "empty", song: null, work: null });
      this.notice(`${s.title} did not arrive. ${problem}`, 10000);
      return true;
    }
    if (problem || !ways.length) return false;
    deck.set((d) => ({ song: { ...d.song!, duration: analysis.duration }, total: analysis.duration, splitUpTo: analysis.duration, phase: "solid", work: null, cue: s.cue }));
    this.settle({ analysis, levels: s.levels }, s.corrections);
    void (async () => {
      await makeRoom(frames * 16, s.id);
      const audio = await saveAudio(s.id, async (k) => {
        const pcm = await this.player.readPcm(k, 0, frames);
        if (job !== this.job) throw new Error("another song is on the deck");
        return pcm;
      });
      if (audio) await updateSong(s.id, { audio, analysis });
      deck.set((d) => ({ crate: d.crate + 1 }));
    })().catch(() => {});
    return true;
  }

  /** Take a song out of the crate, sound and all. */
  async forget(id: string) {
    await removeSong(id);
    await unmirror(id);
    await dropDrive(id).catch(() => {});
    await dropSound(id).catch(() => {});
    deck.set((s) => ({ crate: s.crate + 1 }));
  }

  async openCrate(id: string) {
    const signal = this.reset(), s = await getSong(id).catch(() => undefined);
    if (signal.aborted) return;
    if (!s) {
      deck.set({ phase: "empty", song: null, work: null });
      return this.notice("That song is no longer in the crate.");
    }
    if (!(await this.openStored(s, signal)) && !(await this.openAccount(s, signal))) {
      deck.set({ phase: "empty", song: null, work: null });
      this.notice(`Drop ${s.fileName || s.title} on the deck again. ${s.id in drive.get().lost ? "Its file is no longer in your Google Drive." : "Its sound was cleared to make room, or it was added on another device."}`, 10000);
    }
  }

  /** Whatever the address asks for: a shared analysis, a demo by name, or the first demo. */
  async start() {
    startTitles();
    const url = new URL(location.href), byLink = url.searchParams.has("token_hash"), byGoogle = url.searchParams.has("google");
    void startAccount(() => !!deck.get().work || this.line.active).then((problem) => {
      if (problem) this.notice(problem, 10000);
      else if (byLink && account.get().user) deck.set({ drawer: true, tab: "crate" });
      // back from Google: to the songs, or to the panel where Drive can still be turned on or the email be used
      if (byGoogle) deck.set({ drawer: true, tab: !problem && drive.get().email ? "crate" : "account" });
    });
    const demo = url.searchParams.get("demo");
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
    deck.set({ song: { id: "link", title: s.title, artist: s.artist, source: "link", duration }, total: duration, phase: "open", view: "section", work: null, splitUpTo: duration, base: null, analysis, levels: null, relief });
  }

  // ------------------------------------------------------------ the split

  /**
   * The moment the song breaks into layers: from the SPLIT key, or by itself when an upload is ready. Music that is playing goes on
   * undisturbed. From the key, a song that stands still winds down, comes back layer by layer, and plays on from there.
   */
  crack(byHand = true) {
    const s = deck.get();
    if (s.phase !== "solid" || !s.analysis) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches, { player } = this;
    player.wake();
    const from = byHand && !s.playing && !this.silent && s.song && choose(player.peaks, s.analysis.grid, s.song.duration, s.analysis.events.filter((e) => e.kind === "drop").map((e) => e.time), this.position);
    this.enter = from ? STEMS.map((_, k) => from.at + k * from.step) : null;
    deck.set({ phase: "cracking", view: "deck" });
    if (s.song?.source === "file") {
      player.gain(MIX, 0, 60);
      this.applyMix(60);
    }
    if (from) {
      const brake = Math.max(0.3, BREAK - player.lag), { strips } = deck.get();
      if (s.loop) this.setLoop(null);
      player.split(Math.max(0, from.at - brake * 0.42), from.at, brake, STEMS.map((name, k) => ({ slot: k, at: from.at + k * from.step, value: audible(strips, name) ? taper(strips[name].level) : 0 })), s.clicks ? 0.42 : 0);
      deck.set({ playing: true });
    }
    window.setTimeout(() => deck.get().phase === "cracking" && deck.set({ phase: "open" }), reduced ? 500 : 2600);
  }

  /** Put the layers back together. */
  close() {
    if (deck.get().phase !== "open") return;
    this.sound("toggle");
    deck.set({ phase: "solid", strips: freshStrips() });
    this.applyMix(120);
  }

  /** Back to one block at once, without the mechanics; used before recording the split. */
  toSolid() {
    if (deck.get().playing) this.toggle();
    this.setLoop(null);
    deck.set({ phase: "solid", strips: freshStrips(), view: "deck", drawer: false });
    this.applyMix(5);
  }

  // ------------------------------------------------------------ transport

  toggle() {
    const s = deck.get();
    if (!s.song || !s.song.duration) return;
    if (s.song.source === "link") return this.notice("A shared link carries the analysis, not the sound.");
    if (this.silent) {
      this.early = !this.early;
      this.player.wake();
      return deck.set((d) => ({ work: d.work && { ...d.work, text: this.early ? "Plays as soon as the sound is in" : "Loading the sound" } }));
    }
    const on = !s.playing;
    if (!on) this.applyMix(20); // layers that were still to come in are there next time
    if (on && this.position >= s.total - 0.05) this.player.seek(0);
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
      if (s.song.source !== "link") this.remember(s.song, { cue });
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
    const to = Math.max(0, Math.min(s.total - 0.02, t));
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
  setStrips(strips: Record<Stem, Strip>) {
    deck.set({ strips });
    this.applyMix();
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
  // ------------------------------------------------------------ a second song on top

  extend(seconds: number) {
    deck.set({ total: seconds });
    this.player.extend(Math.round(seconds * SAMPLE_RATE));
  }
  clearGuest() {
    this.player.clearGuest();
  }
  guestRoom(pcm: [Int16Array, Int16Array][], room: [number, number]) {
    this.player.guestRoom(pcm, room);
  }
  guestAudio(at: number, pcm: [Int16Array, Int16Array][], room: [number, number]) {
    pcm.forEach((x, k) => this.player.guest(k, at, x, room));
  }
  guestGains(strips: Record<Stem, Strip>, trim: number, ms = 8) {
    STEMS.forEach((s, k) => this.player.gain(GUEST + k, audible(strips, s) ? taper(strips[s].level) * trim : 0, ms));
  }
  guestLevel(s: Stem) {
    return this._player?.level(GUEST + STEMS.indexOf(s)) ?? { l: 0, r: 0, peak: 0 };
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
