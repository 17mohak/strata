/**
 * ZIP writer without compression, so the audio is passed through as it is and the download is ready at once.
 * Record layouts and numbers in brackets: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
 */
import type { Bytes } from "./types.ts";

export interface ZipEntry {
  name: string;                    // "/" makes folders
  parts: Bytes[];
  modified?: Date;                 // now, unless given
}

const VERSION = 20;                // 2.0, the first with folders [4.4.3.2]
const UTF8_NAMES = 1 << 11;        // [4.4.4 bit 11]
const LIMIT = 0xffffffff;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});

export function crc32(parts: Uint8Array[]): number {
  let crc = 0xffffffff;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) crc = CRC_TABLE[(crc ^ part[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Titles become file names, so nothing in one may climb out of the folder or break a Windows path. */
export const safeName = (name: string): string =>
  [...name.toWellFormed().replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_")].slice(0, 120).join("").replace(/[. ]+$/, "") || "_";

/** MS-DOS date and time: local, two-second steps, from 1980 [4.4.6]. */
function dosTime(d: Date): number {
  const year = Math.min(127, Math.max(0, d.getFullYear() - 1980));
  return ((year << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16)
    | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
}

/** Writes 16-bit ("H") and 32-bit ("I") little-endian fields in order, then the name. */
function record(fields: [size: "H" | "I", value: number][], name: Uint8Array = new Uint8Array()): Bytes {
  const size = fields.reduce((n, [s]) => n + (s === "I" ? 4 : 2), 0);
  const out = new Uint8Array(size + name.length);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [s, value] of fields) {
    if (s === "I") { view.setUint32(at, value, true); at += 4; } else { view.setUint16(at, value, true); at += 2; }
  }
  out.set(name, at);
  return out;
}

/** Yields the archive in order: `new Blob([...zip(entries)])`. Audio parts are passed through, never copied. */
export function* zip(entries: ZipEntry[]): Generator<Bytes, void> {
  if (new Set(entries.map((e) => e.name)).size !== entries.length) throw new RangeError("Two files share a name");
  if (entries.length > 0xffff) throw new RangeError("ZIP holds 65535 files");
  if (entries.some((e) => e.name === "" || /^\/|\\|(^|\/)\.\.?(\/|$)/.test(e.name))) throw new RangeError("Not a relative path");

  const directory: Bytes[] = [];
  let offset = 0;
  for (const { name, parts, modified = new Date() } of entries) {
    const path = new TextEncoder().encode(name);
    const size = parts.reduce((n, p) => n + p.length, 0);
    // The sizes and the checksum stand before the data, so a reader can stream the archive.
    const shared: [size: "H" | "I", value: number][] = [
      ["H", VERSION], ["H", UTF8_NAMES], ["H", 0], ["I", dosTime(modified)],
      ["I", crc32(parts)], ["I", size], ["I", size], ["H", path.length], ["H", 0],
    ];
    const local = record([["I", 0x04034b50], ...shared], path);                      // [4.3.7]
    directory.push(record([["I", 0x02014b50], ["H", VERSION], ...shared,             // [4.3.12]
      ["H", 0], ["H", 0], ["H", 0], ["I", 0], ["I", offset]], path));
    offset += local.length + size;
    // Larger archives need the ZIP64 records, which this writer leaves out: refuse instead of writing a broken file.
    if (offset > LIMIT) throw new RangeError("ZIP without ZIP64 ends at 4 GB");
    yield local;
    yield* parts;
  }
  const size = directory.reduce((n, d) => n + d.length, 0);
  if (offset + size > LIMIT) throw new RangeError("ZIP without ZIP64 ends at 4 GB");
  yield* directory;
  yield record([["I", 0x06054b50], ["H", 0], ["H", 0], ["H", entries.length], ["H", entries.length], // [4.3.16]
    ["I", size], ["I", offset], ["H", 0]]);
}
