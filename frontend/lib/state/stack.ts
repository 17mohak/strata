/**
 * The second song. It is laid over the first one on the first one's clock: downbeats meet, its tempo follows, and every
 * place where the two get in each other's way is measured from their layers. The main deck keeps its own state; this
 * store only holds what the guest adds.
 */
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Relief, type Stem } from "../engine/types.ts";
import { planMix, timeInA, timeInB, type MixPlan } from "../mix/align.ts";
import { findClashes, type Clash } from "../mix/clash.ts";
import type { StretchJob, StretchNews } from "../work/stretch.worker.ts";
import { controls, deck, freshStrips, type Strip } from "./deck.ts";
import { DEMOS, loadAnalysis, loadLayers } from "./demos.ts";
import { getSong, loadAudio } from "./library.ts";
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
  /** its sound is on this device */
  sound: boolean;
}
const EMPTY = (): StackState => ({ guest: null, plans: [], at: 0, clashes: [], relief: null, marks: null, span: [0, 0], trim: 0, strips: freshStrips(), hand: "a", work: null, sound: false });
export const stack = new Store<StackState>(EMPTY());

let pcm: [Int16Array, Int16Array][] | null = null;
let worker: Worker | null = null;
let job = 0;
let room: [number, number] = [0, 0];
let opening: AbortController | null = null;

export async function bring(id: string) {
  const host = deck.get().song?.id;
  opening?.abort();
  opening = new AbortController();
  const { signal } = opening;
  takeOff();
  stack.set({ work: { text: "Fetching the second song", progress: null } });
  try {
    const demo = DEMOS.find((d) => d.id === id);
    let guest: Guest, sound: Record<Stem, [Int16Array, Int16Array]> | null;
    if (demo) {
      guest = { id, title: demo.title, artist: demo.artist, ...(await loadAnalysis(demo, signal)) };
      const got = {} as Record<Stem, [Int16Array, Int16Array]>;
      await loadLayers(demo, controls.player.ctx, (s, pcm, progress) => {
        got[s] = pcm;
        stack.set((d) => ({ work: d.work && { ...d.work, progress } }));
      }, signal);
      sound = got;
    } else {
      const s = await getSong(id);
      if (!s) throw new Error("That song is no longer in the crate.");
      guest = { id, title: s.title, artist: s.artist, analysis: s.analysis, levels: s.levels };
      sound = s.audio ? await loadAudio(id) : null;
    }
    if (signal.aborted || deck.get().song?.id !== host) return;
    pcm = sound && STEMS.map((k) => sound[k]);
    const a = deck.get();
    if (!a.analysis || !a.levels) return;
    const plans = places(a.analysis, a.levels, guest);
    if (!plans.length) throw new Error("These two songs are too short to lay over each other.");
    stack.set({ guest, plans, sound: !!sound, trim: match(a.levels, guest.levels) });
    controls.sound("slide");
    place(0);
  } catch (e) {
    if (signal.aborted) return;
    stack.set({ work: null });
    controls.notice((e as Error).message);
  }
}

/** Clashes worth showing. Two keys that share six of seven notes are neighbours, whatever the wheel calls them. */
const clashesOf = (p: MixPlan, a: Analysis, la: BarLevels, g: Guest) => findClashes(p, a, g.analysis, la, g.levels).filter((c) => c.kind !== "key" || c.key!.sharedNotes < 6);

/** The best places by structure, reordered so that those with the least clashing come first. */
function places(a: Analysis, la: BarLevels, g: Guest): MixPlan[] {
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

/** Put the guest at one of its places and render it there. */
export function place(at: number) {
  const { guest, plans } = stack.get(), a = deck.get();
  const plan = plans[at];
  if (!guest || !plan || !a.analysis || !a.levels) return;
  const start = timeInA(plan.warp, 0), end = timeInA(plan.warp, guest.analysis.duration), span: [number, number] = [Math.max(0, start), end];
  const total = Math.max(a.song!.duration, end);
  stack.set({ at, span, clashes: clashesOf(plan, a.analysis, a.levels, guest), relief: moved(guest.analysis.relief, plan, total), marks: landmarks(guest.analysis, plan) });
  controls.extend(total);
  controls.clearGuest();
  mixGuest(5);
  if (!pcm) return stack.set({ work: null });
  stack.set({ work: { text: "Matching the tempo", progress: 0 } });
  worker ??= startWorker();
  const rate = 44100;
  room = [Math.round(span[0] * rate), Math.round(end * rate) - Math.round(span[0] * rate)];
  worker.postMessage({ job: ++job, pcm: pcm.map(([l, r]) => [l.slice(), r.slice()] as [Int16Array, Int16Array]), warp: plan.warp, from: Math.round(span[0] * rate), to: Math.round(end * rate), rate } satisfies StretchJob);
}

function startWorker() {
  const w = new Worker(new URL("../work/stretch.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<StretchNews>) => {
    const m = e.data;
    if (m.job !== job) return;
    if (m.type === "part") {
      controls.guestAudio(m.at, m.pcm, room);
      stack.set({ work: { text: "Matching the tempo", progress: m.done } });
    } else {
      stack.set({ work: null });
      if (m.type === "failed") controls.notice(`The second song could not be stretched. ${m.message}`);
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
function moved(r: Relief, plan: MixPlan, total: number): Relief {
  const columns = Math.ceil(total * r.rate), out: Relief = {
    rate: r.rate, columns, bands: r.bands,
    level: Object.fromEntries(STEMS.map((s) => [s, new Float32Array(columns)])) as Relief["level"],
    bandLevel: Object.fromEntries(STEMS.map((s) => [s, new Uint8Array(columns * r.bands)])) as Relief["bandLevel"],
  };
  for (let x = 0; x < columns; x++) {
    const from = Math.round(timeInB(plan.warp, x / r.rate) * r.rate);
    if (from < 0 || from >= r.columns) continue;
    for (const s of STEMS) {
      out.level[s][x] = r.level[s][from];
      out.bandLevel[s].set(r.bandLevel[s].subarray(from * r.bands, (from + 1) * r.bands), x * r.bands);
    }
  }
  return out;
}

export function takeOff() {
  job++;
  pcm = null;
  if (stack.get().guest) {
    controls.clearGuest();
    controls.extend(deck.get().song?.duration ?? 0);
  }
  stack.set(EMPTY());
}

export function mixGuest(ms = 8) {
  const { strips, trim } = stack.get();
  controls.guestGains(strips, 10 ** (trim / 20), ms);
}
export function setGuestStrip(s: Stem, patch: Partial<Strip>) {
  stack.set((d) => ({ strips: { ...d.strips, [s]: { ...d.strips[s], ...patch } } }));
  mixGuest();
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
  if (phase === "solid" && stack.get().guest) return takeOff();
  if (song?.id === was.id && analysis === was.analysis) return;
  host = { id: song?.id, analysis };
  const { guest } = stack.get();
  if (!guest) return;
  if (song?.id !== was.id || !analysis || !levels) return takeOff();
  const plans = places(analysis, levels, guest);
  stack.set({ plans });
  place(0);
});
