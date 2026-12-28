/** One song as one file: a line of JSON that says what follows, then the picture of the ground and the four layers. */
import { STEMS, type Relief, type Stem } from "../engine/types.ts";

const MARK = 0x31525453; // "STR1"
export interface Parcel {
  /** length of the song at 44.1 kHz */
  frames: number;
  relief: Relief;
  /** each layer as WebM with Opus inside */
  layers: Record<Stem, Uint8Array<ArrayBuffer>>;
}

export function pack({ frames, relief, layers }: Parcel): Blob {
  const { rate, columns, bands } = relief;
  const parts = STEMS.flatMap((s) => [new Uint8Array(new Float32Array(relief.level[s]).buffer), new Uint8Array(relief.bandLevel[s]), layers[s]]);
  const head = new TextEncoder().encode(JSON.stringify({ frames, rate, columns, bands, sizes: parts.map((p) => p.byteLength) }));
  return new Blob([new Uint32Array([MARK, head.byteLength]), head, ...parts], { type: "application/octet-stream" });
}

export function unpack(data: ArrayBuffer): Parcel {
  const [mark, size] = data.byteLength > 8 ? new Uint32Array(data, 0, 2) : [0, 0];
  if (mark !== MARK) throw new Error("This is not a stored song.");
  const { frames, rate, columns, bands, sizes } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, size))) as { frames: number; rate: number; columns: number; bands: number; sizes: number[] };
  if (sizes.length !== STEMS.length * 3 || 8 + size + sizes.reduce((a, b) => a + b, 0) !== data.byteLength) throw new Error("The stored song is damaged.");
  const relief: Relief = { rate, columns, bands, level: {} as Relief["level"], bandLevel: {} as Relief["bandLevel"] }, layers = {} as Parcel["layers"];
  let at = 8 + size;
  STEMS.forEach((s, k) => {
    const [a, b, c] = sizes.slice(k * 3, k * 3 + 3);
    relief.level[s] = new Float32Array(data.slice(at, at + a));
    relief.bandLevel[s] = new Uint8Array(data.slice(at + a, at + a + b));
    layers[s] = new Uint8Array(data.slice(at + a + b, at + a + b + c));
    at += a + b + c;
  });
  return { frames, relief, layers };
}
