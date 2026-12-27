/**
 * WAV writer. Chunk layouts: https://mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/riffmci.pdf (fmt, cue, adtl)
 * and https://mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/RIFFNEW.pdf (fact, smpl).
 */
import type { Grid } from "../engine/types.ts";
import { barTime } from "./grid.ts";
import type { Bytes } from "./types.ts";

export interface SampleRange { start: number; end: number }   // frames, end not included

export interface WavOptions {
  bitDepth?: 16 | 24 | 32;         // 32 is float. Default 16.
  /** Write only this part of the audio. Everything below counts from its start. */
  range?: SampleRange;
  /** Loop points a sampler reads back. `true` loops the whole file. */
  loop?: SampleRange | true;
  cues?: { frame: number; label: string }[];
}

/** Frames per part. Small enough that no single allocation is large, big enough that a Blob takes few of them. */
const BLOCK = 1 << 16;
const RIFF_LIMIT = 0xffffffff;     // sizes are 32-bit

/** Bars startBar (included) to endBar (not included). Both ends round alike, so consecutive loops share an edge. */
export function barsToSamples(grid: Grid, startBar: number, endBar: number, sampleRate: number): SampleRange {
  const at = (bar: number): number => Math.max(0, Math.round(barTime(grid, bar) * sampleRate));
  return { start: at(startBar), end: at(endBar) };
}

function chunk(id: string, bytes: number, fill: (view: DataView) => void): Bytes {
  // Chunks start on even offsets. The pad byte is not counted in the size field.
  const view = new DataView(new ArrayBuffer(8 + bytes + (bytes & 1)));
  ascii(view, 0, id);
  view.setUint32(4, bytes, true);
  fill(new DataView(view.buffer, 8));
  return new Uint8Array(view.buffer);
}

function ascii(view: DataView, at: number, id: string): void {
  for (let i = 0; i < id.length; i++) view.setUint8(at + i, id.charCodeAt(i));
}

const words = (id: string, values: number[]): Bytes =>
  chunk(id, values.length * 4, (v) => values.forEach((n, i) => v.setUint32(i * 4, n, true)));

const DATA = 0x61746164;           // "data", little-endian

function cueChunks(cues: { frame: number; label: string }[]): Bytes[] {
  const points = cues.flatMap(({ frame }, i) => [i + 1, frame, DATA, 0, 0, frame]);
  // UNVERIFIED: the format names no text encoding for labels. UTF-8 is written; ASCII labels are safe either way.
  const labels = cues.map(({ label }, i) => {
    const text = new TextEncoder().encode(label);
    return chunk("labl", 4 + text.length + 1, (v) => {
      v.setUint32(0, i + 1, true);
      new Uint8Array(v.buffer, v.byteOffset).set(text, 4);
    });
  });
  const size = 4 + labels.reduce((n, l) => n + l.length, 0);
  const list = chunk("LIST", size, (v) => {
    ascii(v, 0, "adtl");
    let at = 4;
    for (const l of labels) { new Uint8Array(v.buffer, v.byteOffset).set(l, at); at += l.length; }
  });
  return [words("cue ", [cues.length, ...points]), list];
}

/** One forward loop, repeated until the player stops. The format's end point is the last frame played, not the one after. */
const samplerChunk = (sampleRate: number, { start, end }: SampleRange): Bytes =>
  words("smpl", [0, 0, Math.round(1e9 / sampleRate), 60, 0, 0, 0, 1, 0, 0, 0, start, end - 1, 0, 0]);

/**
 * Noise source for dither. Seeded, so the same audio always gives the same file and tests can compare bytes.
 * A xorshift generator: https://www.jstatsoft.org/article/view/v008i14
 */
function noise(): () => number {
  let x = 0x9e3779b9;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

type Writer = (view: DataView, at: number, sample: number) => void;

function writerFor(bitDepth: 16 | 24 | 32): Writer {
  if (bitDepth === 32) return (v, at, s) => v.setFloat32(at, s, true);
  if (bitDepth === 24) {
    return (v, at, s) => {
      const n = Math.min(0x7fffff, Math.max(-0x800000, Math.round(s * 0x800000)));
      v.setUint16(at, n & 0xffff, true);
      v.setUint8(at + 2, (n >> 16) & 0xff);
    };
  }
  const random = noise();
  // Two uniform values make triangular noise of one step either way, which decouples the rounding error from the music.
  return (v, at, s) => v.setInt16(at, Math.min(0x7fff, Math.max(-0x8000, Math.round(s * 0x8000 + random() - random()))), true);
}

export function encodeWav(channels: Float32Array[], sampleRate: number, options: WavOptions = {}): Bytes[] {
  const { bitDepth = 16, cues = [], range = { start: 0, end: channels[0]?.length ?? 0 } } = options;
  const frames = range.end - range.start;
  const loop = options.loop === true ? { start: 0, end: frames } : options.loop;
  const inside = (n: number, max: number): boolean => Number.isInteger(n) && n >= 0 && n <= max;

  if (channels.length === 0 || channels.some((c) => c.length !== channels[0].length)) throw new RangeError("Channels must have one length");
  if (!inside(range.end, channels[0].length) || !inside(range.start, range.end)) throw new RangeError("Range is outside the audio");
  if (loop && (!inside(loop.end, frames) || !inside(loop.start, loop.end - 1))) throw new RangeError("Loop is outside the range");
  if (cues.some((c) => !inside(c.frame, frames))) throw new RangeError("Cue is outside the range");

  const width = bitDepth / 8;
  const align = width * channels.length;
  const float = bitDepth === 32;
  // The plain format tags, also above 16 bits, where Microsoft recommends WAVE_FORMAT_EXTENSIBLE.
  // UNVERIFIED: whether every DJ player reads the extensible header, so it is avoided.
  const format = chunk("fmt ", float ? 18 : 16, (v) => {
    v.setUint16(0, float ? 3 : 1, true);
    v.setUint16(2, channels.length, true);
    v.setUint32(4, sampleRate, true);
    v.setUint32(8, sampleRate * align, true);
    v.setUint16(12, align, true);
    v.setUint16(14, bitDepth, true);
  });
  const before = float ? [format, words("fact", [frames])] : [format];
  const after = [...(cues.length ? cueChunks(cues) : []), ...(loop ? [samplerChunk(sampleRate, loop)] : [])];

  const dataSize = frames * align;
  const pad = dataSize & 1;
  const riffSize = 4 + 8 + dataSize + pad + [...before, ...after].reduce((n, c) => n + c.length, 0);
  if (riffSize > RIFF_LIMIT) throw new RangeError("WAV files end at 4 GB");

  const header = new DataView(new ArrayBuffer(12));
  ascii(header, 0, "RIFF"); header.setUint32(4, riffSize, true); ascii(header, 8, "WAVE");
  const dataHeader = new DataView(new ArrayBuffer(8));
  ascii(dataHeader, 0, "data"); dataHeader.setUint32(4, dataSize, true);

  const write = writerFor(bitDepth);
  const audio: Bytes[] = [];
  for (let from = range.start; from < range.end; from += BLOCK) {
    const count = Math.min(BLOCK, range.end - from);
    const view = new DataView(new ArrayBuffer(count * align));
    for (let i = 0, at = 0; i < count; i++) {
      for (let c = 0; c < channels.length; c++, at += width) write(view, at, channels[c][from + i]);
    }
    audio.push(new Uint8Array(view.buffer));
  }
  if (pad) audio.push(new Uint8Array(1));
  return [new Uint8Array(header.buffer), ...before, new Uint8Array(dataHeader.buffer), ...audio, ...after];
}
