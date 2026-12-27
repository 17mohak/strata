import fs from "node:fs";
import type { Stereo } from "../../frontend/lib/engine/types.ts";

/** Minimal reader for the 44.1 kHz WAVs our own tools write (16-bit or float32). */
export function readWav(file: string): Stereo {
  const b = fs.readFileSync(file);
  let at = 12, fmt = 1, ch = 2, bits = 16, sr = 44100;
  while (at < b.length) {
    const id = b.toString("ascii", at, at + 4), size = b.readUInt32LE(at + 4);
    if (id === "fmt ") {
      fmt = b.readUInt16LE(at + 8);
      ch = b.readUInt16LE(at + 10);
      sr = b.readUInt32LE(at + 12);
      bits = b.readUInt16LE(at + 22);
    }
    if (id === "data") {
      if (sr !== 44100) throw new Error(`${file}: ${sr} Hz`);
      const bytes = Math.min(size, b.length - at - 8), n = Math.floor(bytes / (ch * (bits / 8)));
      const out: Stereo = [new Float32Array(n), new Float32Array(n)];
      const view = new DataView(b.buffer, b.byteOffset + at + 8, bytes);
      for (let i = 0; i < n; i++)
        for (let c = 0; c < 2; c++) {
          const k = i * ch + Math.min(c, ch - 1);
          out[c][i] = bits === 32 && fmt !== 1 ? view.getFloat32(k * 4, true) : bits === 16 ? view.getInt16(k * 2, true) / 32768 : NaN;
        }
      return out;
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no data chunk`);
}

export function writeWav(file: string, x: Stereo) {
  const n = x[0].length, b = Buffer.alloc(44 + n * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(176400, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 2; c++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[c][i] * 32767))), 44 + i * 4 + c * 2);
  fs.writeFileSync(file, b);
}
