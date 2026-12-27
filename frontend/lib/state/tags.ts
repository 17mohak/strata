/** Title and artist from a file's own tags: ID3v2 (MP3, WAV, AIFF), Vorbis comments (FLAC) and iTunes atoms (M4A). */
export interface Tags {
  title?: string;
  artist?: string;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const clean = (s: string) => s.split("\0")[0].trim() || undefined;

function id3(b: Uint8Array, at: number): Tags {
  const v = b[at + 3], safe = (i: number) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3], big = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const end = Math.min(b.length, at + 10 + safe(at + 6)), out: Tags = {};
  let p = at + 10;
  if (b[at + 5] & 0x40) p += v === 4 ? safe(p) : big(p) + 4;
  while (p + 10 < end) {
    const old = v === 2, id = ascii(b, p, old ? 3 : 4);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const size = old ? (b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5] : v === 4 ? safe(p + 4) : big(p + 4), body = p + (old ? 6 : 10);
    if (["TIT2", "TT2", "TPE1", "TP1"].includes(id) && size > 1) {
      const enc = ["windows-1252", "utf-16", "utf-16be", "utf-8"][b[body]] ?? "utf-8";
      const text = clean(new TextDecoder(enc).decode(b.subarray(body + 1, Math.min(end, body + size))));
      if (id === "TIT2" || id === "TT2") out.title = text;
      else out.artist = text;
    }
    p = body + size;
  }
  return out;
}

function flac(b: Uint8Array): Tags {
  const out: Tags = {}, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 4; p + 4 < b.length; ) {
    const type = b[p] & 127, last = b[p] & 128, size = (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
    if (type === 4 && p + 4 + size <= b.length) {
      let q = p + 4;
      q += 4 + dv.getUint32(q, true);
      const n = dv.getUint32(q, true);
      q += 4;
      for (let i = 0; i < n && q + 4 < p + 4 + size; i++) {
        const len = dv.getUint32(q, true), s = new TextDecoder().decode(b.subarray(q + 4, q + 4 + len)), eq = s.indexOf("="), key = s.slice(0, eq).toLowerCase();
        if (key === "title") out.title ??= s.slice(eq + 1).trim();
        if (key === "artist") out.artist ??= s.slice(eq + 1).trim();
        q += 4 + len;
      }
      break;
    }
    if (last) break;
    p += 4 + size;
  }
  return out;
}

function mp4(b: Uint8Array): Tags {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out: Tags = {};
  const walk = (from: number, to: number, depth: number) => {
    for (let p = from; p + 8 <= to; ) {
      const size = dv.getUint32(p), name = ascii(b, p + 4, 4);
      if (size < 8 || p + size > to) return;
      if (["moov", "udta", "ilst"].includes(name)) walk(p + 8, p + size, depth + 1);
      else if (name === "meta") walk(p + 12, p + size, depth + 1);
      else if ((name === "\xa9nam" || name === "\xa9ART") && ascii(b, p + 12, 4) === "data") {
        const text = clean(new TextDecoder().decode(b.subarray(p + 24, p + size)));
        if (name === "\xa9nam") out.title = text;
        else out.artist = text;
      }
      p += size;
    }
  };
  walk(0, b.length, 0);
  return out;
}

export function readTags(data: ArrayBuffer): Tags {
  const b = new Uint8Array(data);
  try {
    if (ascii(b, 0, 3) === "ID3") return id3(b, 0);
    if (ascii(b, 0, 4) === "fLaC") return flac(b);
    if (ascii(b, 4, 4) === "ftyp") return mp4(b);
    const riff = ascii(b, 0, 4) === "RIFF";
    if (riff || ascii(b, 0, 4) === "FORM") {
      const dv = new DataView(data);
      for (let p = 12; p + 8 < b.length; ) {
        const id = ascii(b, p, 4), size = dv.getUint32(p + 4, riff);
        if (id.toLowerCase().startsWith("id3") && ascii(b, p + 8, 3) === "ID3") return id3(b, p + 8);
        p += 8 + size + (size & 1);
      }
    }
  } catch {
    // damaged tags are common; the file name still says something
  }
  return {};
}
