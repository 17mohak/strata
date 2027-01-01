/**
 * The second song. It is laid over the first one on the first one's clock: downbeats meet, its tempo follows, and every
 * place where the two get in each other's way is measured from their layers. The main deck keeps its own state; this
 * store only holds what the guest adds.
 */
import type { BarLevels } from "../engine/events.ts";
import { STEMS, type Analysis, type Relief, type Stem } from "../engine/types.ts";
import { planMix, timeInA, timeInB, type MixPlan } from "../mix/align.ts";
import { beatClock } from "../mix/clock.ts";
import { keyRelation } from "../mix/camelot.ts";
import { findClashes, type Clash } from "../mix/clash.ts";
import type { Layers } from "../mix/render.ts";
import { barAt, barFrom, beatFrom, heardAt, slid } from "../mix/slide.ts";
import type { StretchNews, ToStretch } from "../work/stretch.worker.ts";
import { controls, deck, freshStrips, type Strip } from "./deck.ts";
import { DEMOS, loadAnalysis, loadLayers, loadLight } from "./demos.ts";
import { loadLayers as loadSound } from "./layers.ts";
import { demoShown } from "./edits.ts";
import { allSongs, asShown, getSong, makeRoom, updateSong } from "./library.ts";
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
  /** which song the deck is turned to: its layers are on the faders and its parts on the pads */
  hand: "a" | "b";
  /** how much later than it was laid it is heard, in seconds, because one of its other parts was called in or it was nudged */
  shift: number;
  /** a move that waits for the next bar line, and the bar of the second song that begins there */
  next: { shift: number; at: number; bar: number | null } | null;
  /** in a mashup: the shift with which the part called in last falls on the drop */
  land: number;
  work: { text: string; progress: number | null } | null;
  /** its sound could be fetched */
  sound: boolean;
  /** how far its pitch is moved */
  semitones: number;
  /** One singer over the other song's beat, so each layer belongs to one of the two: the second when that beat drops. See mash.ts. */
  drop: number | null;
}
const EMPTY = (): StackState => ({ guest: null, plans: [], at: 0, clashes: [], relief: null, marks: null, span: [0, 0], trim: 0, strips: freshStrips(), hand: "a", shift: 0, next: null, land: 0, work: null, sound: false, semitones: 0, drop: null });
export const stack = new Store<StackState>(EMPTY());

let worker: Worker | null = null;
/** the song whose layers the worker holds, and what to do with them once it is done */
let held: string | null = null, after: Extract<ToStretch, { type: "lay" }>["after"];
let job = 0;
let room: [number, number] = [0, 0], into: Layers | null = null;
let opening: AbortController | null = null;
/** the stretches of the first song's clock that are worked out, before any shift and in seconds: by any job so far, and by the last one */
let laid: [number, number][] = [], fresh: [number, number][] = [];
const inside = (all: [number, number][], from: number, to: number) => all.some(([a, b]) => from >= a - 1e-3 && to < b + 1e-3);
/** Can the second song be heard at this moment already? */
export const arrived = (t: number) => !stack.get().work || inside(laid, t - stack.get().shift, t - stack.get().shift);
/** The same for a stretch before any shift, in the key it has now. */
export const settled = (from: number, to: number) => !stack.get().work || inside(fresh, Math.max(from, room[0] / RATE), Math.min(to, (room[0] + room[1]) / RATE));
const RATE = 44100, frames = (t: number) => Math.round(t * RATE);
/** told how much of the second song is ready, for whoever waits for it */
let onReady: ((share: number) => void) | null = null;

/** Phones have little memory, and two songs of four layers are a lot. */
export const small = () => matchMedia("(pointer: coarse)").matches;

const wordy = (e: unknown) => (e as Error).message;

/** A song as it goes on top, wherever its sound is kept. `pcm` is null when it is nowhere. */
export async function fetchGuest(id: string, signal: AbortSignal, progress: (share: number) => void): Promise<{ guest: Guest; pcm: Layers | null; fetched: boolean }> {
  const demo = DEMOS.find((d) => d.id === id);
  if (demo) {
    const guest = { id, title: demo.title, artist: demo.artist, ...demoShown(id, await loadAnalysis(demo, signal)) }, got = {} as Record<Stem, Layers[number]>;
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

/** A song that could go on top. */
export type Other = Pick<Guest, "id" | "title" | "artist"> & { analysis: Analysis | null };
/** The crate, newest first, and then the demos. */
export async function others(): Promise<Other[]> {
  const [light, mine] = await Promise.all([loadLight().catch(() => ({}) as Awaited<ReturnType<typeof loadLight>>), allSongs().catch(() => [])]);
  return [...mine.sort((a, b) => b.added - a.added).map((s) => ({ id: s.id, title: s.title, artist: s.artist, analysis: asShown(s).analysis })), ...DEMOS.map(({ id, title, artist }) => ({ id, title, artist, analysis: light[id]?.analysis ?? null }))];
}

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

const PLACES = 8;
/** The best places by structure, reordered so that those with the least clashing come first. */
export function places(a: Analysis, la: BarLevels, g: Guest): MixPlan[] {
  const all = new Map([...planMix(a, g.analysis, { limit: 10 }), ...entries(a, g.analysis)].map((p) => [p.aBar, p]));
  const cost = (p: MixPlan) => clashesOf(p, a, la, g).reduce((n, c) => n + c.severity * (c.endBar - c.startBar), 0) / Math.max(1, p.overlap.endBar - p.overlap.startBar);
  return [...all.values()].map((p) => ({ p, v: p.score - 0.6 * cost(p) })).sort((x, y) => y.v - x.v).slice(0, PLACES).map((x) => x.p);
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
export const inKey = (p: MixPlan, a: Analysis, b: Analysis, semitones: number): MixPlan => ({ ...p, key: { ...p.key, locked: keyRelation(a.key, b.key, semitones) } });

const LONGEST = 240; // seconds of the second song on a device with little memory
/** Put the guest at one of its places and render it there, beginning at `from` seconds if someone waits to hear it from there. */
export function place(at: number, from?: number) {
  const { guest, plans } = stack.get(), a = deck.get(), plan = plans[at];
  if (!guest || !plan || !a.analysis || !a.levels) return;
  // all of it, also what lies before the first song begins, because any part of it may be called in
  let start = timeInA(plan.warp, 0), end = timeInA(plan.warp, guest.analysis.duration);
  const begin = Math.max(start, Math.min(end, from ?? 0));
  if (small() && end - start > LONGEST) {
    start = Math.max(start, Math.min(begin - LONGEST / 6, end - LONGEST));
    end = start + LONGEST;
  }
  room = [frames(start), frames(end) - frames(start)];
  settle();
  window.clearTimeout(later);
  controls.clearGuest();
  controls.player.shift(0);
  stack.set({ at });
  const { total, ...looks } = seen(0);
  stack.set({ shift: 0, land: 0, ...looks });
  controls.extend(total);
  mixGuest(5);
  if (!stack.get().sound) return stack.set({ work: null });
  laid = [];
  // memory that the worker writes and the deck reads, so that no copy of it ever lies about
  into = globalThis.crossOriginIsolated ? STEMS.map(() => [new Int16Array(new SharedArrayBuffer(2 * room[1])), new Int16Array(new SharedArrayBuffer(2 * room[1]))]) : null;
  if (into) controls.guestRoom(into, room);
  render(() => begin);
}
/** Work out the second song where it lies, in the key it has now. What was there before is heard until it is written over. */
function render(begin: () => number, over = false) {
  const { guest, plans, at, semitones } = stack.get(), plan = plans[at];
  if (!guest || !plan) return;
  const mine = ++job, text = semitones ? "Changing the key" : "Matching the tempo", [first, length] = room;
  stack.set({ work: { text, progress: 0 } });
  fresh = [];
  // the worker may have put the song down after it was last asked
  if (held !== guest.id) worker?.postMessage({ type: "forget" } satisfies ToStretch);
  void (held === guest.id ? Promise.resolve() : again(guest)).then(() => {
    if (mine !== job) return;
    // a layer that hardly sounds is left as it is
    const pitched = STEMS.map((s) => guest.levels.on[s].some((x) => x));
    worker!.postMessage({ type: "lay", job: mine, how: { warp: plan.warp, semitones, pitched, rate: RATE }, from: first, start: Math.max(first, Math.min(first + length, frames(begin()))), to: first + length, into, over, after } satisfies ToStretch);
    if (after?.drop) held = null;
    if (after) after = { ...after, keep: null };
  }, (e) => {
    if (mine !== job) return;
    stack.set({ work: null });
    controls.notice(wordy(e));
  });
}
/** What there is to see of the second song when it is heard `shift` seconds later: its ground, its landmarks, its clashes, where it begins and ends. */
export function seen(shift: number): Pick<StackState, "span" | "relief" | "marks" | "clashes"> & { total: number } {
  const { guest, plans, at } = stack.get(), a = deck.get(), plan = slid(plans[at], shift, a.analysis!.grid, guest!.analysis.duration);
  const span: [number, number] = [room[0] / RATE + shift, (room[0] + room[1]) / RATE + shift], total = Math.max(a.song!.duration, span[1]);
  return { span, total, clashes: clashesOf(plan, a.analysis!, a.levels!, guest!), relief: moved(guest!.analysis.relief, plan, total, span), marks: landmarks(guest!.analysis, plan) };
}

// ------------------------------------------------------------ its other side: the parts, the timing and the key of the second song

/** Turn the deck over, so that every control on it belongs to the other song. */
export function flip() {
  if (!stack.get().guest) return;
  controls.sound("slide");
  stack.set((s) => ({ hand: s.hand === "a" ? "b" : "a" }));
}

/** The change is made a little early, so that the first drum of the new part is not caught in the fade. */
const EARLY = 0.006;
let clock = 0, later = 0;
/** Forget the move that still waits. */
function settle() {
  window.clearInterval(clock);
  if (stack.get().next) stack.set({ next: null });
}
/** Hear the second song `shift` seconds later than it was laid, from `at` on or at once. */
export function slide(shift: number, at: number | null = null, bar: number | null = null) {
  settle();
  const there = () => {
    if (!stack.get().guest || !deck.get().analysis) return settle();
    settle();
    const { total, ...looks } = seen(shift);
    stack.set({ shift, ...looks });
    if (total !== deck.get().total) controls.extend(total);
  };
  controls.player.shift(shift, at === null ? null : at - EARLY);
  if (at === null) return there();
  stack.set({ next: { shift, at, bar } });
  clock = window.setInterval(() => controls.position >= at - EARLY && there(), 20);
}
/** The earliest moment that a change can still be made for. */
const soon = () => controls.position + (deck.get().playing ? controls.player.lag + 0.08 : -0.01);
/** Where the change is made when it is due at `line`. In a loop, what comes after its end is its start. */
function due(line: number): [line: number, at: number | null] {
  const { loop, playing } = deck.get(), range = loop && controls.loopRange(loop);
  return range && line >= range[1] - 0.01 && controls.position < range[1] ? [range[0], null] : [line, playing ? line : null];
}
/** Can one of its other parts simply be moved under the music? Not if the first song's tempo moves, or if that part was left out to save memory. */
function movable(bar: number): boolean {
  const { guest, plans, at } = stack.get(), t = heardAt(plans[at], guest!.analysis.grid, bar), from = room[0] / RATE;
  return beatClock(deck.get().analysis!.grid).steady && t > from - 0.1 && t < from + room[1] / RATE - 1;
}
/** Is a part of the second song ready to be called in? */
export function reachable(bar: number): boolean {
  const { guest, plans, at, sound, work } = stack.get(), from = room[0] / RATE;
  if (!guest || !plans[at] || !sound || !deck.get().analysis) return false;
  if (!work || !movable(bar)) return !work;
  const t = heardAt(plans[at], guest.analysis.grid, bar);
  return inside(laid, Math.max(t, from), Math.min(t + 4, from + room[1] / RATE));
}
/** A bar of the second song comes in with the next bar of the first. In a mashup that is also what falls on the drop the next time. */
export function callIn(bar: number) {
  const { guest, plans, at, drop, semitones } = stack.get(), { analysis: a, levels } = deck.get();
  if (!guest || !plans[at] || !a || !levels) return;
  const g = a.grid, home = () => heardAt(stack.get().plans[stack.get().at], guest.analysis.grid, bar), landed = () => drop !== null && beatClock(g).steady && stack.set({ land: drop - home() });
  if (movable(bar)) {
    const [line, when] = due(barAt(g, barFrom(g, soon())));
    landed();
    return slide(line - home(), when, bar);
  }
  // otherwise it is laid once more, for the bar where it comes in
  const next = barFrom(g, soon() + (small() ? 5 : 1.2)), all = planMix(a, guest.analysis, { bBar: bar, limit: g.downbeats.length, minOverlapBars: 1 }).map((p) => inKey(p, a, guest.analysis, semitones)), plan = all.find((p) => p.aBar === next);
  if (!plan) return controls.notice("The first song is nearly over.");
  const onDrop = drop !== null && all.find((p) => p.aBar === barFrom(g, drop - 0.01));
  stack.set({ plans: [onDrop || plans[0], ...plans.slice(1, PLACES), plan] });
  place(stack.get().plans.length - 1, barAt(g, next));
  landed();
}
/** The second song so many beats later, or earlier. */
export function nudge(beats: number) {
  const s = stack.get(), g = deck.get().analysis?.grid;
  if (!s.guest || !g || !beatClock(g).steady) return;
  const by = beats * beatClock(g).period;
  stack.set({ land: s.land + by });
  slide((s.next?.shift ?? s.shift) + by, s.next ? s.next.at : due(beatFrom(g, soon()))[1], s.next?.bar ?? null);
}
export const FURTHEST = 6;
/** The second song so many semitones higher, or lower. It goes on in its old key until the new one is there. */
export function rekey(by: number) {
  const { guest, plans, sound, semitones: was } = stack.get(), a = deck.get().analysis, semitones = Math.max(-FURTHEST, Math.min(FURTHEST, was + by));
  if (!guest || !a || !sound || semitones === was) return;
  job++; // whatever is on its way is in the old key
  fresh = [];
  stack.set({ semitones, plans: plans.map((p) => inKey(p, a, guest.analysis, semitones)), work: { text: "Changing the key", progress: 0 } });
  window.clearTimeout(later);
  // several presses are one change
  later = window.setTimeout(() => render(() => controls.position - stack.get().shift + 0.4, true), 350);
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
    if (m.type === "where") w.postMessage({ type: "here", at: frames(controls.position + controls.player.lag + 0.1 - stack.get().shift) } satisfies ToStretch);
    else if (m.type === "part") {
      const from = m.at / RATE, to = (m.at + m.frames) / RATE;
      for (const all of [laid, fresh]) {
        const open = all.find(([, b]) => Math.abs(b - from) < 1e-3);
        if (open) open[1] = to;
        else all.push([from, to]);
      }
      if (m.pcm) controls.guestAudio(m.at, m.pcm, room);
      else into?.forEach(([l, r], k) => controls.player.heard(k, m.at - room[0], [l.subarray(m.at - room[0], m.at - room[0] + m.frames), r.subarray(m.at - room[0], m.at - room[0] + m.frames)]));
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
  settle();
  window.clearTimeout(later);
  const was = stack.get().guest;
  stack.set(EMPTY()); // first, because the deck below tells everyone that it changed, and that would end up here again
  if (!was) return;
  controls.clearGuest();
  controls.player.shift(0);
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
/** One key of a channel strip, for the song the deck is turned to. A solo in a mashup silences the other song too. */
export function pressStrip(stem: Stem, key: "mute" | "solo", only = false) {
  const both = stack.get(), theirs = both.hand === "b" && !!both.guest, on = !(theirs ? both : deck.get()).strips[stem][key];
  if (key === "solo" && both.drop !== null) {
    const pressed = (x: Record<Stem, Strip>, mine: boolean) => Object.fromEntries(STEMS.map((k) => [k, { ...x[k], solo: mine && k === stem ? on : !only && x[k].solo }])) as Record<Stem, Strip>;
    const rows = [pressed(deck.get().strips, !theirs), pressed(both.strips, theirs)], solos = rows.map((x) => STEMS.some((k) => x[k].solo));
    const [a, b] = rows.map((x, i) => Object.fromEntries(STEMS.map((k) => [k, { ...x[k], hushed: !solos[i] && solos[1 - i] }])) as Record<Stem, Strip>);
    controls.setStrips(a);
    stack.set({ strips: b });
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
  if (stack.get().drop !== null) return; // a mashup stays as it is, and is fitted to the new grid when MASH is pressed
  const plans = places(analysis, levels, guest).map((p) => inKey(p, analysis, guest.analysis, stack.get().semitones));
  stack.set({ plans });
  place(0);
});
