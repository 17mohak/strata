/**
 * The second song. It is laid over the first one on the first one's clock: downbeats meet, its tempo follows, and every
 * place where the two get in each other's way is measured from their layers. The main deck keeps its own state; this
 * store only holds what the guest adds.
 */
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Relief, type Stem } from "../engine/types.ts";
import { planMix, timeInA, timeInB, type MixPlan } from "../mix/align.ts";
import { keyRelation } from "../mix/camelot.ts";
import { findClashes, type Clash } from "../mix/clash.ts";
import type { Layers } from "../mix/render.ts";
import type { StretchNews, ToStretch } from "../work/stretch.worker.ts";
import { controls, deck, freshStrips, type Strip } from "./deck.ts";
import { DEMOS, loadAnalysis, loadLayers } from "./demos.ts";
import { loadLayers as loadSound } from "./layers.ts";
import { asShown, getSong, makeRoom, updateSong } from "./library.ts";
import { Store } from "./store.ts";

export interface Guest {
  id: string;
  title: string;
  artist: string;
  analysis: Analysis;
  levels: BarLevels;
}
export interface StackState {
  guest: Guest | null;
  /** places where it fits, best first */
  plans: MixPlan[];
  at: number;
  clashes: Clash[];
  /** the guest's ground and landmarks, redrawn on the first song's clock */
  relief: Relief | null;
  marks: Analysis | null;
  /** seconds on the first song's clock where the guest starts and ends */
  span: [number, number];
  /** dB added to the guest so both songs are equally loud */
  trim: number;
  strips: Record<Stem, Strip>;
  /** whose layers the faders move */
  hand: "a" | "b";
  work: { text: string; progress: number | null } | null;
  /** its sound could be fetched */
  sound: boolean;
  /** how far its pitch is moved */
  semitones: number;
  /** One singer over the other song's beat, so each layer belongs to one of the two: the second when that beat drops. See mash.ts. */
  drop: number | null;
}
const EMPTY = (): StackState => ({ guest: null, plans: [], at: 0, clashes: [], relief: null, marks: null, span: [0, 0], trim: 0, strips: freshStrips(), hand: "a", work: null, sound: false, semitones: 0, drop: null });
export const stack = new Store<StackState>(EMPTY());

let worker: Worker | null = null;
/** the song whose layers the worker holds, and what to do with them once it is done */
let held: string | null = null, after: Extract<ToStretch, { type: "lay" }>["after"];
let job = 0;
let room: [number, number] = [0, 0], into: Layers | null = null;
let opening: AbortController | null = null;
/** the stretches of the first song's clock where the second one can be heard already, in seconds */
let laid: [number, number][] = [];
export const arrived = (t: number) => !stack.get().work || laid.some(([a, b]) => t >= a && t < b);
/** told how much of the second song is ready, for whoever waits for it */
let onReady: ((share: number) => void) | null = null;

/** Phones have little memory, and two songs of four layers are a lot. */
export const small = () => matchMedia("(pointer: coarse)").matches;

const wordy = (e: unknown) => (e as Error).message;

/** A song as it goes on top, wherever its sound is kept. `pcm` is null when it is nowhere. */
export async function fetchGuest(id: string, signal: AbortSignal, progress: (share: number) => void): Promise<{ guest: Guest; pcm: Layers | null; fetched: boolean }> {
  const demo = DEMOS.find((d) => d.id === id);
  if (demo) {
    const guest = { id, title: demo.title, artist: demo.artist, ...(await loadAnalysis(demo, signal)) }, got = {} as Record<Stem, Layers[number]>;
    await loadLayers(demo, controls.player.ctx, (s, pcm, done) => {
      got[s] = pcm;
      progress(done);
    }, signal, small());
    return { guest, pcm: STEMS.map((k) => got[k]), fetched: false };
  }
  const s = await getSong(id);
  if (!s) throw new Error("That song is no longer in the crate.");
  const found = await loadSound(id, controls.player.ctx, { progress, signal });
  // what came from elsewhere brings its picture along
  const shown = asShown(found?.relief ? { ...s, analysis: { ...s.analysis, relief: found.relief } } : s);
  return { guest: { id, title: s.title, artist: s.artist, ...shown }, pcm: found && STEMS.map((k) => found.layers[k]), fetched: !!found?.relief };
}

/** Hand the layers to the worker. They are gone from here afterwards. */
export function hand(id: string, pcm: Layers | null, fetched: boolean, relief: Relief) {
  worker ??= startWorker();
  held = pcm && id;
  after = { drop: small(), keep: null };
  if (!pcm) return worker.postMessage({ type: "forget" } satisfies ToStretch);
  if (fetched) {
    // next time it opens from this device
    after.keep = id;
    arriving = relief;
    void makeRoom(pcm[0][0].length * 16, id).catch(() => {});
  }
  worker.postMessage({ type: "song", pcm } satisfies ToStretch, pcm.flatMap(([l, r]) => [l.buffer, r.buffer]));
}
let arriving: Relief | null = null;

export async function bring(id: string) {
  const host = deck.get().song?.id;
  opening?.abort();
  opening = new AbortController();
  const { signal } = opening;
  takeOff();
  stack.set({ work: { text: "Fetching the second song", progress: null } });
  try {
    const { guest, pcm, fetched } = await fetchGuest(id, signal, (progress) => stack.set((d) => ({ work: d.work && { ...d.work, progress } })));
    if (signal.aborted || deck.get().song?.id !== host) return;
    const a = deck.get();
    if (!a.analysis || !a.levels) return;
    const plans = places(a.analysis, a.levels, guest);
    if (!plans.length) throw new Error("These two songs are too short to lay over each other.");
    hand(id, pcm, fetched, guest.analysis.relief);
    stack.set({ guest, plans, sound: !!pcm, trim: match(a.levels, guest.levels) });
    controls.sound("slide");
    place(0);
  } catch (e) {
    if (signal.aborted) return;
    stack.set({ work: null });
    controls.notice(wordy(e));
  }
}

/** Clashes worth showing. Two keys that share six of seven notes are neighbours, whatever the wheel calls them. */
const clashesOf = (p: MixPlan, a: Analysis, la: BarLevels, g: Guest) => findClashes(p, a, g.analysis, la, g.levels).filter((c) => c.kind !== "key" || c.key!.sharedNotes < 6);

/** The best places by structure, reordered so that those with the least clashing come first. */
export function places(a: Analysis, la: BarLevels, g: Guest): MixPlan[] {
  const all = new Map([...planMix(a, g.analysis, { limit: 10 }), ...entries(a, g.analysis)].map((p) => [p.aBar, p]));
  const cost = (p: MixPlan) => clashesOf(p, a, la, g).reduce((n, c) => n + c.severity * (c.endBar - c.startBar), 0) / Math.max(1, p.overlap.endBar - p.overlap.startBar);
  return [...all.values()].map((p) => ({ p, v: p.score - 0.6 * cost(p) })).sort((x, y) => y.v - x.v).slice(0, 8).map((x) => x.p);
}

/** The classic handover: the guest's first bars over the last sections of the first song. */
function entries(a: Analysis, b: Analysis): MixPlan[] {
  const last = a.sections.slice(-3).map((s) => s.bar), all = planMix(a, b, { limit: a.grid.downbeats.length });
  return all.filter((p) => last.includes(p.aBar)).slice(0, 2);
}

/** Difference in level of the loud halves of both songs, within reason. */
function match(a: BarLevels, b: BarLevels): number {
  const loud = (l: BarLevels) => {
    const x = Array.from(l.mix).sort((p, q) => q - p);
    return x[Math.floor(x.length / 4)] ?? -20;
  };
  return Math.round(Math.max(-9, Math.min(6, loud(a) - loud(b))) * 2) / 2;
}

/** The same place with the second song in another key. */
export const inKey = (p: MixPlan, a: Analysis, b: Analysis, semitones: number): MixPlan => (semitones ? { ...p, key: { ...p.key, locked: keyRelation(a.key, b.key, semitones) } } : p);

const LONGEST = 240; // seconds of the second song on a device with little memory
/** Put the guest at one of its places and render it there, beginning at `from` seconds if someone waits to hear it from there. */
export function place(at: number, from?: number) {
  const { guest, plans, semitones } = stack.get(), a = deck.get();
  const plan = plans[at];
  if (!guest || !plan || !a.analysis || !a.levels) return;
  let start = Math.max(0, timeInA(plan.warp, 0)), end = timeInA(plan.warp, guest.analysis.duration);
  const begin = Math.max(start, Math.min(end, from ?? start));
  if (small() && end - start > LONGEST) {
    start = Math.max(start, Math.min(begin - LONGEST / 6, end - LONGEST));
    end = start + LONGEST;
  }
  const span: [number, number] = [start, end], total = Math.max(a.song!.duration, end);
  stack.set({ at, span, clashes: clashesOf(plan, a.analysis, a.levels, guest), relief: moved(guest.analysis.relief, plan, total, span), marks: landmarks(guest.analysis, plan) });
  controls.extend(total);
  controls.clearGuest();
  mixGuest(5);
  if (!stack.get().sound) return stack.set({ work: null });
  const text = semitones ? "Changing the key" : "Matching the tempo", mine = ++job;
  stack.set({ work: { text, progress: 0 } });
  laid = [];
  const rate = 44100, frames = (t: number) => Math.round(t * rate);
  room = [frames(start), frames(end) - frames(start)];
  // memory that the worker writes and the deck reads, so that no copy of it ever lies about
  into = globalThis.crossOriginIsolated ? STEMS.map(() => [new Int16Array(new SharedArrayBuffer(2 * room[1])), new Int16Array(new SharedArrayBuffer(2 * room[1]))]) : null;
  if (into) controls.guestRoom(into, room);
  // the worker may have put the song down after it was last asked
  void (held === guest.id ? Promise.resolve() : again(guest)).then(() => {
    if (mine !== job) return;
    // a layer that hardly sounds is left as it is
    const pitched = STEMS.map((s) => guest.levels.on[s].some((x) => x));
    worker!.postMessage({ type: "lay", job: mine, how: { warp: plan.warp, semitones, pitched, rate }, from: frames(start), start: frames(begin), to: frames(end), into, after } satisfies ToStretch);
    if (after?.drop) held = null;
    if (after) after = { ...after, keep: null };
  }, (e) => {
    if (mine !== job) return;
    stack.set({ work: null });
    controls.notice(wordy(e));
  });
}
async function again(guest: Guest) {
  const { pcm, fetched } = await fetchGuest(guest.id, (opening ??= new AbortController()).signal, () => {});
  if (stack.get().guest?.id === guest.id) hand(guest.id, pcm, fetched, guest.analysis.relief);
}
/** Call back with the share that is ready each time more of it is, until the next job or `null`. */
export const whenReady = (f: typeof onReady) => void (onReady = f);

function startWorker() {
  const w = new Worker(new URL("../work/stretch.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<StretchNews>) => {
    const m = e.data;
    if (m.type === "kept") {
      const { id } = m, relief = arriving;
      return void getSong(id).then((s) => s && relief && updateSong(id, { audio: true, analysis: { ...s.analysis, relief } })).then(() => deck.set((d) => ({ crate: d.crate + 1 }))).catch(() => {});
    }
    if (m.job !== job) return;
    if (m.type === "part") {
      const from = m.at / 44100, to = (m.at + m.frames) / 44100, open = laid.find(([, b]) => Math.abs(b - from) < 1e-3);
      if (open) open[1] = to;
      else laid.push([from, to]);
      if (m.pcm) controls.guestAudio(m.at, m.pcm, room);
      else into?.forEach(([l, r], k) => controls.player.heard(k, m.at, [l.subarray(m.at - room[0], m.at - room[0] + m.frames), r.subarray(m.at - room[0], m.at - room[0] + m.frames)]));
      stack.set((d) => ({ work: { text: d.work?.text ?? "", progress: m.done } }));
      onReady?.(m.done);
    } else if (m.type === "empty") {
      // a worker that has ended gives its memory back at once
      w.terminate();
      worker = null;
    } else {
      stack.set({ work: null });
      if (m.type === "failed") controls.notice(`The second song could not be worked out. ${m.message}`);
    }
  };
  return w;
}

function landmarks(b: Analysis, plan: MixPlan): Analysis {
  const at = (t: number) => timeInA(plan.warp, t);
  return {
    ...b, grid: { ...b.grid, beats: b.grid.beats.map(at), bpm: b.grid.bpm * plan.tempo.ratio },
    sections: b.sections.map((s) => ({ ...s, start: at(s.start), end: at(s.end) })), events: b.events.map((e) => ({ ...e, time: at(e.time) })),
  };
}

/** Read the guest's ground at the moments of the first song's clock. */
function moved(r: Relief, plan: MixPlan, total: number, [start, end]: [number, number]): Relief {
  const columns = Math.ceil(total * r.rate), out: Relief = {
    rate: r.rate, columns, bands: r.bands,
    level: Object.fromEntries(STEMS.map((s) => [s, new Float32Array(columns)])) as Relief["level"],
    bandLevel: Object.fromEntries(STEMS.map((s) => [s, new Uint8Array(columns * r.bands)])) as Relief["bandLevel"],
  };
  for (let x = 0; x < columns; x++) {
    const from = Math.round(timeInB(plan.warp, x / r.rate) * r.rate);
    if (from < 0 || from >= r.columns || x / r.rate < start || x / r.rate > end) continue;
    for (const s of STEMS) {
      out.level[s][x] = r.level[s][from];
      out.bandLevel[s].set(r.bandLevel[s].subarray(from * r.bands, (from + 1) * r.bands), x * r.bands);
    }
  }
  return out;
}

export function takeOff() {
  job++;
  onReady = null;
  held = into = null;
  worker?.postMessage({ type: "forget" } satisfies ToStretch);
  const was = stack.get().guest;
  stack.set(EMPTY()); // first, because the deck below tells everyone that it changed, and that would end up here again
  if (!was) return;
  controls.clearGuest();
  controls.extend(deck.get().song?.duration ?? 0);
}

export function mixGuest(ms = 8) {
  const { strips, trim } = stack.get();
  controls.guestGains(strips, 10 ** (trim / 20), ms);
}
export function setGuestStrip(s: Stem, patch: Partial<Strip>) {
  stack.set((d) => ({ strips: { ...d.strips, [s]: { ...d.strips[s], ...patch } } }));
  mixGuest();
}
/** Whose layer a channel strip moves. In a mashup every layer has one owner, so the strips are simply those of what is heard. */
export const owner = (s: StackState, stem: Stem): "a" | "b" => (s.drop === null ? s.hand : stem === "vocals" ? "a" : "b");
/** One key of a channel strip. A solo in a mashup silences the other song too. */
export function pressStrip(stem: Stem, key: "mute" | "solo", only = false) {
  const both = stack.get(), theirs = owner(both, stem) === "b", on = !(theirs ? both : deck.get()).strips[stem][key];
  if (key === "solo" && both.drop !== null) {
    const patch = (x: Record<Stem, Strip>) => Object.fromEntries(STEMS.map((k) => [k, { ...x[k], solo: k === stem ? on : !only && x[k].solo }])) as Record<Stem, Strip>;
    controls.setStrips(patch(deck.get().strips));
    stack.set((d) => ({ strips: patch(d.strips) }));
    return mixGuest();
  }
  if (theirs) setGuestStrip(stem, { [key]: on });
  else if (key === "solo") controls.solo(stem, only);
  else controls.mute(stem);
}
export function trimGuest(trim: number) {
  stack.set({ trim: Math.max(-12, Math.min(12, trim)) });
  mixGuest();
}
/** Start two bars before the guest comes in. */
export function listen() {
  const { span } = stack.get(), a = deck.get().analysis;
  if (!a) return;
  controls.setLoop(null);
  controls.seek(Math.max(0, span[0] - (2 * 60 * a.grid.beatsPerBar) / a.grid.bpm));
  if (!deck.get().playing) controls.toggle();
}

// Another song on the main deck sends the guest home, and so does closing the layers; a corrected grid means it has to be laid again.
let host: { id?: string; analysis: Analysis | null } = { analysis: null };
deck.subscribe(() => {
  const { song, analysis, levels, phase } = deck.get(), was = host;
  if (phase === "solid" && stack.get().guest && stack.get().drop === null) return takeOff();
  if (song?.id === was.id && analysis === was.analysis) return;
  host = { id: song?.id, analysis };
  const { guest } = stack.get();
  if (!guest) return;
  if (song?.id !== was.id || !analysis || !levels) return takeOff();
  const plans = places(analysis, levels, guest).map((p) => inKey(p, analysis, guest.analysis, stack.get().semitones));
  stack.set({ plans });
  place(0);
});
