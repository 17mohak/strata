/**
 * The mashup: one singer over another song's beat, from one key. The singer's song lies on the deck and is never changed. The other one is
 * laid on top in its tempo and key (stack.ts). Both play in full and fight for a moment, for one beat only the voice is left, and then the
 * beat drops with a single song in every layer.
 */
import { GUEST } from "../audio/protocol.ts";
import { barTime } from "../engine/metre.ts";
import { STEMS, type Stem } from "../engine/types.ts";
import { bestShift, planMash, sings, type Mash, type Side } from "../mix/mash.ts";
import { keyRelation } from "../mix/camelot.ts";
import { beatClock } from "../mix/clock.ts";
import { tempoMatches, timeInB } from "../mix/align.ts";
import { audible, controls, deck, freshStrips, taper, type Strip } from "./deck.ts";
import { DEMOS, loadLight, PAIR } from "./demos.ts";
import { waysTo } from "./layers.ts";
import { allSongs, asShown } from "./library.ts";
import { fetchGuest, hand, inKey, place, places, small, stack, takeOff, whenReady } from "./stack.ts";
import { Store } from "./store.ts";

/** A song that could be the voice or the beat. */
export interface Choice extends Side {
  id: string;
  title: string;
  artist: string;
  demo: boolean;
  voice: boolean;
  beat: boolean;
}
export interface MashState {
  songs: Choice[];
  voice: string | null;
  beat: string | null;
  /** off, getting ready, both in full, the voice alone, and the mashup itself */
  stage: "off" | "loading" | "clash" | "breath" | "on";
  work: { text: string; progress: number | null } | null;
  mash: Mash | null;
}
export const mash = new Store<MashState>({ songs: [], voice: null, beat: null, stage: "off", work: null, mash: null });
export const chosen = (s: MashState, part: "voice" | "beat") => s.songs.find((c) => c.id === s[part]) ?? null;

// ------------------------------------------------------------ choosing

/** What a beat needs to go under a voice: the change of its tempo, the move of its key, and how well that sits. */
export interface Fit { percent: number; semitones: number; notes: number; sure: boolean; score: number }
export function fit(voice: Side, beat: Side): Fit {
  const a = voice.analysis, b = beat.analysis, { percent } = tempoMatches(beatClock(a.grid), beatClock(b.grid))[0], semitones = bestShift(a, b), { sharedNotes: notes } = keyRelation(a.key, b.key, semitones);
  return { percent, semitones, notes, sure: Math.min(a.key.confidence, b.key.confidence) >= 0.5, score: notes / 7 - 0.04 * Math.abs(semitones) - 0.06 * Math.max(0, Math.abs(percent) - 3) - (a.grid.beatsPerBar === b.grid.beatsPerBar ? 0 : 1) };
}
/** The songs that could take a part, best first. For a voice the order of the crate says enough. */
export function options(s: MashState, part: "voice" | "beat"): { song: Choice; fit: Fit | null }[] {
  const voice = chosen(s, "voice"), all = s.songs.filter((c) => c[part]);
  if (part === "voice" || !voice) return all.map((song) => ({ song, fit: null }));
  return all.filter((c) => c.id !== voice.id).map((song) => ({ song, fit: fit(voice, song) })).sort((x, y) => y.fit.score - x.fit.score);
}

/** Everything that can be heard on this device: the person's own songs, wherever their sound is kept, and the demos. */
export async function gather() {
  const [light, mine] = await Promise.all([loadLight().catch(() => ({}) as Awaited<ReturnType<typeof loadLight>>), allSongs().catch(() => [])]);
  const choice = (id: string, title: string, artist: string, demo: boolean, side: Side): Choice => ({ id, title, artist, demo, analysis: side.analysis, levels: side.levels, voice: sings(side), beat: side.levels.on.drums.some((x) => x) || side.levels.on.bass.some((x) => x) });
  const own = (await Promise.all(mine.sort((a, b) => b.added - a.added).map(async (s) => (s.audio || (await waysTo(s.id)).ways.length ? choice(s.id, s.title, s.artist, false, asShown(s)) : null)))).filter((c) => c !== null);
  const songs = [...own, ...DEMOS.filter((d) => light[d.id]).map((d) => choice(d.id, d.title, d.artist, true, light[d.id]))];
  mash.set((s) => {
    const there = (id: string | null) => songs.some((c) => c.id === id), on = deck.get().song?.id ?? null, next = { ...s, songs };
    if (!there(next.voice)) {
      const own = songs.find((c) => c.id === on && !c.demo && c.voice);
      next.voice = own?.id ?? (there(PAIR.voice) ? PAIR.voice : (songs.find((c) => c.voice)?.id ?? null));
      next.beat = null;
    }
    if (!there(next.beat)) next.beat = next.voice === PAIR.voice && there(PAIR.beat) ? PAIR.beat : (options(next, "beat")[0]?.song.id ?? null);
    return next;
  });
}
export function choose(part: "voice" | "beat", id: string) {
  mash.set((s) => {
    const next = { ...s, [part]: id };
    // a song cannot sing over itself, and a new voice may want another beat
    if (next.voice === next.beat) next[part === "voice" ? "beat" : "voice"] = part === "voice" ? (options(next, "beat")[0]?.song.id ?? null) : null;
    return next;
  });
}

// ------------------------------------------------------------ the moment

export interface Times { start: number; breath: number; drop: number }
export function timesOf(m: Mash): Times {
  const g = deck.get().analysis!.grid, drop = barTime(g, m.plan.aBar);
  return { start: barTime(g, m.plan.aBar - m.lead), breath: drop - 60 / g.bpm, drop };
}
export type Scene = "clash" | "breath" | "on";
type Strips = Record<Stem, Strip>;
const only = (keep: Stem[]): Strips => Object.fromEntries(STEMS.map((s) => [s, { ...freshStrips()[s], mute: !keep.includes(s) }])) as Strips;
/** Which layers of the two songs play. */
export const stripsOf = (scene: Scene): { a: Strips; b: Strips } =>
  scene === "clash" ? { a: freshStrips(), b: freshStrips() } : { a: only(["vocals"]), b: only(scene === "on" ? ["drums", "bass", "other"] : []) };
/** Two whole songs are louder than one, so they step back until the drop. */
const BACK = 0.62;
/** The level of every slot in a scene. */
export function levelsOf(scene: Scene, trim: number): { slot: number; value: number }[] {
  const { a, b } = stripsOf(scene), dim = scene === "clash" ? BACK : 1, value = (x: Strips, s: Stem) => (audible(x, s) ? taper(x[s].level) * dim : 0);
  return STEMS.flatMap((s, k) => [{ slot: k, value: value(a, s) }, { slot: GUEST + k, value: value(b, s) * 10 ** (trim / 20) }]);
}
/** A drum on the beat must find its layer open. */
const EARLY = 0.006;

/** The beat as loud under the voice as the voice's own song was. In dB. */
function balance(a: Side, b: Side, m: Mash): number {
  const power = (l: Side["levels"], bar: number) => (["drums", "bass", "other"] as const).reduce((n, s) => n + (l.on[s][bar] ? 10 ** (l.db[s][bar] / 10) : 0), 0);
  let own = 0, other = 0;
  for (let i = 0; i < a.levels.bars; i++) if (a.levels.on.vocals[i]) own += power(a.levels, i) / a.levels.on.vocals.reduce((n, x) => n + x, 0);
  const clock = beatClock(b.analysis.grid), first = Math.round((clock.beat(timeInB(m.plan.warp, barTime(a.analysis.grid, m.plan.aBar))) - b.analysis.grid.downbeats[0]) / b.analysis.grid.beatsPerBar);
  for (let i = 0; i < 32; i++) other += power(b.levels, first + i) || 0;
  const db = 10 * Math.log10(own / (other / 32));
  return Number.isFinite(db) ? Math.round(Math.max(-9, Math.min(6, db)) * 2) / 2 : 0;
}

let run: AbortController | null = null, watch = 0;
const work = (text: string, progress: number | null = null) => mash.set({ work: { text, progress } });
const stop = () => window.clearInterval(watch);

/** One key: fetch both songs, fit them, and play from just before the drop. */
export async function go() {
  const { voice: v, beat: b, songs } = mash.get(), voice = songs.find((c) => c.id === v), beat = songs.find((c) => c.id === b);
  if (!voice || !beat) return;
  run?.abort();
  run = new AbortController();
  const { signal } = run;
  stop();
  takeOff();
  controls.player.wake();
  if (deck.get().playing) controls.toggle();
  mash.set({ stage: "loading", mash: null });
  work(`Fetching ${voice.title}`);
  try {
    const host = lift(voice, signal), fetch = () => fetchGuest(beat.id, signal, (p) => mash.get().stage === "loading" && !deck.get().work && work(`Fetching ${beat.title}`, p));
    // a phone unpacks one song after the other, or it runs out of memory
    const [, got] = small() ? [await host, await fetch()] : await Promise.all([host, fetch()]);
    signal.throwIfAborted();
    const { analysis, levels } = deck.get();
    if (deck.get().song?.id !== voice.id || !analysis || !levels) throw new Error(`${voice.title} did not open.`);
    if (!got.pcm) throw new Error(`The sound of ${beat.title} is not in reach.`);
    const a: Side = { analysis, levels }, m = planMash(a, got.guest);
    if (!m) throw new Error("These two songs do not lie over each other. Try another beat.");
    const trim = balance(a, got.guest, m), t = timesOf(m), { semitones } = m;
    hand(beat.id, got.pcm, got.fetched, got.guest.analysis.relief);
    stack.set({ guest: got.guest, plans: [m.plan, ...places(analysis, levels, got.guest)].map((p) => inKey(p, analysis, got.guest.analysis, semitones)), sound: true, trim, semitones, drop: t.drop, strips: freshStrips() });
    mash.set({ mash: m });
    await ahead(t.start, signal);
    begin(t, trim);
  } catch (e) {
    if (signal.aborted) return;
    takeOff();
    mash.set({ stage: "off", work: null, mash: null });
    controls.notice((e as Error).message);
  }
}

/** The singer's song on the deck, with its sound. */
async function lift(song: Choice, signal: AbortSignal) {
  if (deck.get().song?.id !== song.id || !deck.get().analysis) await (song.demo ? controls.openDemo(song.id) : controls.openCrate(song.id));
  while (deck.get().work && deck.get().song?.id === song.id) {
    signal.throwIfAborted();
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** Render the second song from the moment it is first heard, and wait until it will stay ahead of the music. */
function ahead(from: number, signal: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const begun = performance.now(), text = stack.get().semitones ? "Changing the key" : "Matching the tempo";
    signal.addEventListener("abort", () => no(new Error("Stopped.")), { once: true });
    place(0, from);
    const [a, b] = stack.get().span, all = b - a, needed = b - from;
    work(text, 0);
    whenReady((share) => {
      const ready = share * all, pace = ready / ((performance.now() - begun) / 1000);
      // Seconds of sound per second of work, with a fifth to spare. Slower than the music it needs a head start.
      const enough = Math.min(needed, Math.max(6, needed * (1 - pace * 0.8)));
      if (ready >= enough) {
        whenReady(null);
        ok();
      } else work(text, Math.min(1, ready / enough));
    });
  });
}

function begin(t: Times, trim: number) {
  const { player } = controls;
  controls.setLoop(null);
  deck.set({ strips: stripsOf("clash").a });
  mash.set({ stage: "clash", work: null });
  controls.seek(t.start);
  if (deck.get().phase === "solid") {
    controls.crack(false);
    controls.enter = STEMS.map(() => t.start); // every tube lights as soon as they are apart
  }
  deck.set({ view: "deck", playing: true });
  for (const { slot, value } of levelsOf("clash", trim)) player.gain(slot, value, 5);
  player.due((["breath", "on"] as const).flatMap((scene) => levelsOf(scene, trim).map((l) => ({ ...l, at: (scene === "on" ? t.drop : t.breath) - EARLY }))));
  player.play(true);
  const put = (scene: Scene) => {
    const { a, b } = stripsOf(scene);
    deck.set({ strips: a });
    stack.set({ strips: b });
    mash.set({ stage: scene });
  };
  watch = window.setInterval(() => {
    const at = controls.position, { stage } = mash.get();
    if (at >= t.start - 0.5 && at < t.breath) return;
    if (at >= t.breath && at < t.drop) return void (stage === "clash" && put("breath"));
    // the drop, or someone went elsewhere in the song: from here on the mixer is theirs
    stop();
    put("on");
    for (const { slot, value } of levelsOf("on", trim)) player.gain(slot, value, 5);
  }, 20);
}

/** The two songs trade places. */
export function swap() {
  mash.set((s) => ({ voice: s.beat, beat: s.voice }));
  return go();
}
/** Back to the singer's song by itself. */
export function end() {
  run?.abort();
  stop();
  if (deck.get().playing) controls.toggle();
  takeOff();
  mash.set({ stage: "off", work: null, mash: null });
  if (deck.get().phase === "open") controls.close();
}

// Anything that takes the second song off ends the mashup too: another song on the deck, or a button elsewhere.
stack.subscribe(() => {
  const { stage } = mash.get();
  if (stack.get().guest || stage === "off" || stage === "loading") return;
  stop();
  mash.set({ stage: "off", work: null, mash: null });
  if (deck.get().phase === "open") {
    deck.set({ strips: freshStrips() });
    STEMS.forEach((_, k) => controls.player.gain(k, 1, 60));
  }
});
