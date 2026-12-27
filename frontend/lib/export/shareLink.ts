/**
 * An analysis small enough for a URL fragment, which browsers never send to a server.
 * Layout: "1." + base64url(deflate-raw(JSON array)). Times are whole milliseconds.
 */
import { STEMS } from "../engine/types.ts";
import type { Analysis, Chord, EventKind, Grid, KeyEstimate, Section, SectionLabel, SongEvent } from "../engine/types.ts";
import type { Bytes } from "./types.ts";

export interface SharedSong {
  title: string; artist: string;
  analysis: Omit<Analysis, "relief">;
}

const PREFIX = "1.";
// Appending keeps old links readable. Reordering would change what they say.
const LABELS: SectionLabel[] = ["intro", "verse", "build", "drop", "breakdown", "chorus", "bridge", "outro", "inst", "solo"];
const KINDS: EventKind[] = ["drop", "vocal-in", "breakdown", "stem-in", "stem-out"];
const FACTS = ["lowEndGoneBars", "bassGoneBars", "drumsGoneBars", "vocalsGoneBars", "liftDb"] as const;

const LIMITS = {
  characters: 64_000, bytes: 1_000_000, ms: 4 * 3600_000,
  beats: 20_000, sections: 500, chords: 5_000, events: 2_000, text: 200,
};

const ms = (s: number): number => Math.round(s * 1000);
const thousandths = (n: number): number => Math.round(n * 1000);
const differences = (n: number[]): number[] => n.map((v, i) => (i === 0 ? v : v - n[i - 1]));
const runningSum = (n: number[]): number[] => { let sum = 0; return n.map((v) => (sum += v)); };
const cleanText = (s: string): string =>
  [...s.toWellFormed().replace(/[\x00-\x1f\x7f]/g, " ")].slice(0, LIMITS.text).join("").trim();

function pack({ title, artist, analysis: a }: SharedSong): unknown[] {
  const { grid: g, key: k } = a;
  return [
    [cleanText(title), cleanText(artist)],
    a.version, ms(a.duration),
    // Twice differenced, a steady grid is a run of zeros and ones, which is what makes the link short.
    [g.beatsPerBar, thousandths(g.bpm), g.steady ? 1 : 0, thousandths(g.confidence),
      differences(differences(g.beats.map(ms))), differences(g.downbeats)],
    a.sections.map((s) => [ms(s.start), ms(s.end), s.bar, LABELS.indexOf(s.label), thousandths(s.confidence)]),
    [thousandths(a.style.edm), thousandths(a.style.pop)],
    [k.tonic, k.mode === "major" ? 1 : 0, k.name, k.camelot, thousandths(k.confidence), k.runnerUp.name, k.runnerUp.camelot],
    // Chords usually follow on without a gap, so the first field is mostly zero.
    a.chords.map((c, i) => [ms(c.start) - ms(a.chords[i - 1]?.end ?? 0), ms(c.end) - ms(c.start), c.label, thousandths(c.confidence)]),
    a.events.map((e) => [KINDS.indexOf(e.kind), ms(e.time), e.bar, e.index ?? 0,
      STEMS.reduce((mask, stem, i) => mask | (e.stems.includes(stem) ? 1 << i : 0), 0), thousandths(e.confidence),
      ...FACTS.map((f) => (e.facts[f] === undefined ? null : thousandths(e.facts[f])))]),
  ];
}

const invalid = (): never => { throw new Error("Not a share link"); };

function whole(v: unknown, min: number, max: number): number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : invalid();
}
const time = (v: unknown): number => whole(v, -10_000, LIMITS.ms) / 1000;
const share = (v: unknown): number => whole(v, 0, 1000) / 1000;
const decimal = (v: unknown): number => whole(v, -1e9, 1e9) / 1000;
/** A list of exactly `n` entries. */
const tuple = (v: unknown, n: number): unknown[] => (Array.isArray(v) && v.length === n ? v : invalid());
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : invalid());
const textLike = (v: unknown, pattern: RegExp): string => (typeof v === "string" && pattern.test(v) ? v : invalid());
const rising = (n: number[]): number[] => (n.every((v, i) => i === 0 || v > n[i - 1]) ? n : invalid());

const CAMELOT = /^(?:[1-9]|1[0-2])[AB]$/;
const NAME = /^[\p{L}\p{N}#♯♭°ø△+\-/().,' ]{1,24}$/u;
const TITLE = new RegExp(`^[^\\x00-\\x1f\\x7f]{0,${LIMITS.text}}$`, "u");

function unpackGrid(v: unknown): Grid {
  const [beatsPerBar, bpm, steady, confidence, beats, downbeats] = tuple(v, 6);
  const milliseconds = (d: unknown): number => whole(d, -LIMITS.ms, LIMITS.ms);
  const beatTimes = rising(runningSum(runningSum(list(beats, LIMITS.beats).map(milliseconds))));
  return {
    beatsPerBar: whole(beatsPerBar, 3, 4),
    bpm: whole(bpm, 20_000, 400_000) / 1000,
    steady: whole(steady, 0, 1) === 1,
    confidence: share(confidence),
    beats: beatTimes.map(time),
    downbeats: rising(runningSum(list(downbeats, beatTimes.length).map((d) => whole(d, 0, LIMITS.beats))))
      .map((d) => whole(d, 0, beatTimes.length - 1)),
  };
}

function unpackSection(v: unknown): Section {
  const [start, end, bar, label, confidence] = tuple(v, 5);
  const s = { start: time(start), end: time(end), bar: whole(bar, -1, LIMITS.beats),
    label: LABELS[whole(label, 0, LABELS.length - 1)], confidence: share(confidence) };
  return s.end >= s.start ? s : invalid();
}

function unpackKey(v: unknown): KeyEstimate {
  const [tonic, major, name, camelot, confidence, otherName, otherCamelot] = tuple(v, 7);
  return {
    tonic: whole(tonic, 0, 11), mode: whole(major, 0, 1) === 1 ? "major" : "minor",
    name: textLike(name, NAME), camelot: textLike(camelot, CAMELOT), confidence: share(confidence),
    runnerUp: { name: textLike(otherName, NAME), camelot: textLike(otherCamelot, CAMELOT) },
  };
}

function unpackChords(v: unknown): Chord[] {
  let end = 0;
  return list(v, LIMITS.chords).map((c) => {
    const [gap, length, label, confidence] = tuple(c, 4);
    const start = end + whole(gap, -LIMITS.ms, LIMITS.ms);
    end = start + whole(length, 0, LIMITS.ms);
    return { start: time(start), end: time(end), label: textLike(label, NAME), confidence: share(confidence) };
  });
}

function unpackEvent(v: unknown): SongEvent {
  const [kind, at, bar, index, stems, confidence, ...facts] = tuple(v, 6 + FACTS.length);
  const mask = whole(stems, 0, (1 << STEMS.length) - 1);
  const number = whole(index, 0, LIMITS.events);
  return {
    kind: KINDS[whole(kind, 0, KINDS.length - 1)], time: time(at), bar: whole(bar, -1, LIMITS.beats),
    ...(number > 0 && { index: number }),
    stems: STEMS.filter((_, i) => mask & (1 << i)),
    facts: Object.fromEntries(FACTS.flatMap((f, i) => (facts[i] === null ? [] : [[f, decimal(facts[i])]]))),
    confidence: share(confidence),
  };
}

function unpack(v: unknown): SharedSong {
  const [names, version, duration, grid, sections, style, key, chords, events] = tuple(v, 9);
  const [title, artist] = tuple(names, 2);
  const [edm, pop] = tuple(style, 2);
  const analysis: SharedSong["analysis"] = {
    version: whole(version, 0, 1e6),
    duration: whole(duration, 0, LIMITS.ms) / 1000,
    grid: unpackGrid(grid),
    sections: list(sections, LIMITS.sections).map(unpackSection),
    style: { edm: decimal(edm), pop: decimal(pop) },
    key: unpackKey(key),
    chords: unpackChords(chords),
    events: list(events, LIMITS.events).map(unpackEvent),
  };
  const times = [...analysis.grid.beats, ...analysis.events.map((e) => e.time),
    ...[...analysis.sections, ...analysis.chords].map((span) => span.end)];
  // A grid may run a little past the last sound.
  if (times.some((t) => t > analysis.duration + 10)) invalid();
  return { title: textLike(title, TITLE), artist: textLike(artist, TITLE), analysis };
}

/** Reads a stream to its end, or gives up at the limit, so a small link cannot unpack into gigabytes. */
async function collect(stream: ReadableStream<Uint8Array>, limit: number): Promise<Bytes> {
  const reader = stream.getReader();   // `for await` over a stream is missing in older Safari
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let step = await reader.read(); !step.done; step = await reader.read()) {
    size += step.value.length;
    if (size > limit) {
      await reader.cancel();
      invalid();
    }
    parts.push(step.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const through = (bytes: Bytes, transform: CompressionStream | DecompressionStream): ReadableStream<Uint8Array> =>
  new Blob([bytes]).stream().pipeThrough(transform);

/** The text after "#". Throws when the analysis breaks the data contract, so a link that opens nowhere is never made. */
export async function encodeShare(song: SharedSong): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(pack(song)));
  const packed = await collect(through(json, new CompressionStream("deflate-raw")), LIMITS.bytes);
  const binary = Array.from(packed, (b) => String.fromCharCode(b)).join("");
  const link = PREFIX + btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  if (await decodeShare(link) === null) throw new RangeError("Analysis does not fit in a link");
  return link;
}

/** Anyone can write a link, so everything in it is checked and rebuilt field by field. Null when anything is off. */
export async function decodeShare(fragment: string): Promise<SharedSong | null> {
  try {
    const link = fragment.replace(/^#/, "");
    if (link.length > LIMITS.characters || !link.startsWith(PREFIX)) return null;
    const packed = Uint8Array.from(atob(link.slice(PREFIX.length).replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    const json = await collect(through(packed, new DecompressionStream("deflate-raw")), LIMITS.bytes);
    return unpack(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)));
  } catch {
    return null;
  }
}
