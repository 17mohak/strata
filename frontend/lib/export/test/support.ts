import type { Analysis, Grid, SongEvent, Section, SectionLabel } from "../../engine/types.ts";
import type { ExportSong } from "../types.ts";

export const AWKWARD = 'AC/DC & "Friends" <live>';

export interface Shape {
  bpm?: number; beatsPerBar?: 3 | 4; bars?: number;
  firstBeat?: number;              // seconds
  pickup?: number;                 // beats before the first downbeat
  /** Beat length multiplier per beat, for grids that drift. */
  drift?: (beat: number) => number;
}

export function makeGrid({ bpm = 128, beatsPerBar = 4, bars = 128, firstBeat = 0.25, pickup = 0, drift }: Shape = {}): Grid {
  const beats: number[] = [];
  let t = firstBeat;
  for (let i = 0; i < bars * beatsPerBar + pickup; i++) {
    beats.push(drift ? t : firstBeat + i * 60 / bpm);
    t += 60 / bpm * (drift?.(i) ?? 1);
  }
  const downbeats = Array.from({ length: bars }, (_, bar) => pickup + bar * beatsPerBar);
  return { beats, downbeats, beatsPerBar, bpm, steady: !drift, confidence: 0.9 };
}

const PLAN: [bar: number, label: SectionLabel][] = [
  [0, "intro"], [8, "verse"], [24, "build"], [32, "drop"], [48, "breakdown"], [64, "verse"], [80, "build"], [88, "drop"], [112, "outro"],
];

export function makeSong(shape: Shape = {}, about: Partial<ExportSong> = {}): ExportSong {
  const grid = makeGrid(shape);
  const last = grid.beats[grid.beats.length - 1];
  const at = (bar: number): number => grid.beats[grid.downbeats[bar]];
  const plan = PLAN.filter(([bar]) => bar < grid.downbeats.length);
  const sections: Section[] = plan.map(([bar, label], i) => ({
    start: at(bar), end: i + 1 < plan.length ? at(plan[i + 1][0]) : last, bar, label, confidence: 0.8,
  }));
  const event = (kind: "drop" | "vocal-in", bar: number, index: number): SongEvent[] =>
    bar < grid.downbeats.length ? [{ kind, time: at(bar), bar, index, stems: [], facts: { liftDb: 6.5 }, confidence: 0.7 }] : [];
  const analysis: Analysis = {
    version: 1, duration: last + 2, grid, sections, style: { edm: 0.8, pop: 0.2 },
    key: { tonic: 9, mode: "minor", name: "Am", camelot: "8A", confidence: 0.75, runnerUp: { name: "C", camelot: "8B" } },
    chords: Array.from({ length: grid.downbeats.length - 1 }, (_, bar) => ({
      start: at(bar), end: at(bar + 1), label: ["Am", "F", "C", "G", "F#m7", "Bb"][(bar * 7 + (bar >> 3)) % 6], confidence: 0.5 + (bar % 13) / 30,
    })),
    events: [...event("vocal-in", 8, 1), ...event("drop", 32, 1), ...event("vocal-in", 66, 2), ...event("drop", 88, 2)],
    relief: {
      rate: 10, columns: 1, bands: 1,
      level: { drums: new Float32Array(1), bass: new Float32Array(1), other: new Float32Array(1), vocals: new Float32Array(1) },
      bandLevel: { drums: new Uint8Array(1), bass: new Uint8Array(1), other: new Uint8Array(1), vocals: new Uint8Array(1) },
    },
  };
  return { title: "Song", artist: "Artist", fileName: "song.wav", filePath: "C:/Music/song.wav", sampleRate: 44100, analysis, ...about };
}

export interface XmlNode { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/**
 * A small strict XML reader. It throws on anything malformed: stray "&" or "<", unbalanced or duplicate names,
 * unquoted attributes, characters XML forbids. A lenient parser would hide the very faults these tests look for.
 */
export function parseXml(xml: string): XmlNode {
  const forbidden = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
  if (forbidden.test(xml)) throw new Error("Forbidden character");
  const decode = (s: string): string => {
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/.test(s) || s.includes("<")) throw new Error(`Bad text: ${s}`);
    return s.replace(/&(#x?)?([^;]+);/g, (_, hash, body) => {
      const c = hash ? String.fromCodePoint(parseInt(body, hash === "#x" ? 16 : 10)) : ENTITIES[body];
      if (forbidden.test(c)) throw new Error("Forbidden character reference");
      return c;
    });
  };
  const body = xml.replace(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n(?:<!DOCTYPE [\w]+>\n)?/, "");
  if (body === xml) throw new Error("No XML declaration");
  const root: XmlNode = { name: "", attributes: {}, children: [], text: "" };
  const open = [root];
  const token = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[A-Za-z_][\w.-]*="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let at = 0;
  for (let m = token.exec(body); m; m = token.exec(body)) {
    at = token.lastIndex;
    const [, closing, name, attributes, empty, text] = m;
    const top = open[open.length - 1];
    if (text !== undefined) { top.text += decode(text); continue; }
    if (closing) {
      if (top.name !== name || attributes || empty) throw new Error(`Unbalanced </${name}>`);
      open.pop();
      continue;
    }
    const node: XmlNode = { name, attributes: {}, children: [], text: "" };
    for (const [, key, value] of attributes.matchAll(/([A-Za-z_][\w.-]*)="([^"]*)"/g)) {
      if (key in node.attributes) throw new Error(`Duplicate attribute ${key}`);
      node.attributes[key] = decode(value);
    }
    top.children.push(node);
    if (!empty) open.push(node);
  }
  if (at !== body.length) throw new Error(`Malformed at ${at}: ${body.slice(at, at + 40)}`);
  if (open.length !== 1 || root.children.length !== 1 || root.text.trim()) throw new Error("Not a single root element");
  return root.children[0];
}

export const find = (node: XmlNode, name: string): XmlNode[] =>
  node.children.flatMap((c) => [...(c.name === name ? [c] : []), ...find(c, name)]);
export const child = (node: XmlNode, name: string): XmlNode => {
  const found = node.children.find((c) => c.name === name);
  if (!found) throw new Error(`No <${name}> in <${node.name}>`);
  return found;
};

export const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
