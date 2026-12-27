/**
 * What goes with this song. Three questions, one library: what mixes with it, what sounds like it (layer by layer), and
 * where it sits on the map. The library is numbers derived from 22-second clips of openly licensed songs; the crate joins
 * in with full songs. Every reason shown is a measurement of that pair, so two matches never share one by accident.
 */
import { STEMS, type Stem } from "../engine/types.ts";
import { camelot, keyName } from "../engine/harmony.ts";
import { keyRelation, type KeyRelation } from "../mix/camelot.ts";
import type { KeyEstimate } from "../engine/types.ts";

export const AXES = 64;
/** one unit vector per layer in STEMS order, zeros where the layer is missing */
export type Vectors = Float32Array;

export interface Tune {
  id: string;
  title: string;
  artist: string;
  /** null for songs from the crate */
  page: { url: string; licence: string; genre: string } | null;
  bpm: number;
  /** the beat was clear enough to trust the tempo */
  steady: boolean;
  key: { tonic: number; mode: "major" | "minor"; confidence: number };
  x: number;
  y: number;
  v: Vectors;
  /** the layer exists in this song */
  has: boolean[];
}
export interface Library {
  tunes: Tune[];
  basis: { mean: Float32Array; axes: Float32Array }[];
}
export interface Mine {
  id: string;
  bpm: number;
  key: KeyEstimate;
  v: Vectors;
  has: boolean[];
}

const half = (b: ArrayBuffer) => {
  // Float16Array is not everywhere yet
  const u = new Uint16Array(b), out = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) {
    const s = u[i] & 0x8000 ? -1 : 1, e = (u[i] >> 10) & 31, f = u[i] & 1023;
    out[i] = s * (e === 0 ? f * 2 ** -24 : (1 + f / 1024) * 2 ** (e - 15));
  }
  return out;
};

export function parseLibrary(songs: { songs: unknown[][] }, vectors: ArrayBuffer, basis: ArrayBuffer): Library {
  const q = new Int8Array(vectors), b = half(basis), size = 512 * (AXES + 1);
  return {
    tunes: songs.songs.map((r, i) => {
      const v = Float32Array.from(q.subarray(i * 4 * AXES, (i + 1) * 4 * AXES), (x) => x / 127), k = r[8] as number;
      return {
        id: `lib-${i}`, title: r[0] as string, artist: r[1] as string, page: { url: r[2] as string, licence: r[3] as string, genre: r[4] as string },
        bpm: r[6] as number, steady: (r[7] as number) >= 0.25, key: { tonic: k >> 1, mode: k & 1 ? "minor" : "major", confidence: r[9] as number },
        x: r[10] as number, y: r[11] as number, v, has: STEMS.map((_, s) => v.subarray(s * AXES, (s + 1) * AXES).some((x) => x !== 0)),
      };
    }),
    basis: STEMS.map((_, s) => ({ mean: b.subarray(s * size, s * size + 512), axes: b.subarray(s * size + 512, (s + 1) * size) })),
  };
}

/** Raw 512-number embeddings, zeros where a layer is missing, to the library's axes. */
export function project(raw: ArrayLike<number>, basis: Library["basis"]): { v: Vectors; has: boolean[] } {
  const v = new Float32Array(4 * AXES), has = STEMS.map(() => false);
  basis.forEach(({ mean, axes }, s) => {
    let any = 0;
    for (let i = 0; i < 512; i++) any += raw[s * 512 + i] ** 2;
    if (any < 0.25) return;
    has[s] = true;
    let n = 0;
    for (let a = 0; a < AXES; a++) {
      let d = 0;
      for (let i = 0; i < 512; i++) d += (raw[s * 512 + i] - mean[i]) * axes[a * 512 + i];
      v[s * AXES + a] = d;
      n += d * d;
    }
    for (let a = 0; a < AXES; a++) v[s * AXES + a] /= Math.sqrt(n) || 1;
  });
  return { v, has };
}

const dot = (a: Vectors, b: Vectors, s: number) => {
  let d = 0;
  for (let i = s * AXES; i < (s + 1) * AXES; i++) d += a[i] * b[i];
  return d;
};

export type Reason =
  | { kind: "layer"; stem: Stem; /** share of the library that is further away on this layer, 0..1 */ closer: number }
  | { kind: "tempo"; bpm: number; percent: number; times: 0.5 | 1 | 2 }
  | { kind: "key"; relation: KeyRelation; camelot: string; name: string; sure: boolean };
export interface Match {
  tune: Tune;
  score: number;
  reasons: Reason[];
}

/** For every tune and layer: the share of all tunes that sit further from mine. null where either side lacks the layer. */
function ranks(mine: Mine, tunes: Tune[]): (number | null)[][] {
  const out: (number | null)[][] = tunes.map(() => [null, null, null, null]);
  STEMS.forEach((_, s) => {
    if (!mine.has[s]) return;
    const d = tunes.flatMap((t, i) => (t.has[s] ? [{ i, d: dot(mine.v, t.v, s) }] : [])).sort((a, b) => a.d - b.d);
    d.forEach(({ i }, r) => (out[i][s] = d.length > 1 ? r / (d.length - 1) : 1));
  });
  return out;
}

/** The speed change that brings `bpm` to `target`, counting half and double time as the same beat. */
export function tempoFit(target: number, bpm: number): { percent: number; times: 0.5 | 1 | 2 } {
  return ([1, 2, 0.5] as const).map((times) => ({ times, percent: (target / (bpm * times) - 1) * 100 })).sort((a, b) => Math.abs(a.percent) - Math.abs(b.percent))[0];
}

const asKey = (k: Tune["key"]): KeyEstimate => ({ ...k, name: keyName(k.tonic, k.mode), camelot: camelot(k.tonic, k.mode), runnerUp: { name: "", camelot: "" } });
const KEY_FIT = { same: 1, relative: 0.9, adjacent: 0.85, far: 0 };

/** One entry per artist, so a prolific one cannot fill the list. */
function spread(m: Match[], count: number): Match[] {
  const seen = new Map<string, number>();
  return m.sort((a, b) => b.score - a.score).filter((x) => {
    const n = seen.get(x.tune.artist) ?? 0;
    seen.set(x.tune.artist, n + 1);
    return n < 1 || !x.tune.page;
  }).slice(0, count);
}

/** Compatible tempo and key first, then the closest drums and bass: what holds a blend together. */
export function whatMixes(mine: Mine, tunes: Tune[], count = 24): Match[] {
  const r = ranks(mine, tunes), out: Match[] = [];
  tunes.forEach((tune, i) => {
    if (tune.id === mine.id || !tune.steady) return;
    const t = tempoFit(mine.bpm, tune.bpm);
    if (Math.abs(t.percent) > 6) return;
    const key = asKey(tune.key), relation = keyRelation(mine.key, key);
    const fit = relation.relation === "far" && relation.sharedNotes === 6 ? 0.7 : KEY_FIT[relation.relation];
    if (!fit) return;
    const sure = Math.min(mine.key.confidence, tune.key.confidence), feel = [r[i][0], r[i][1]].filter((x) => x !== null), close = feel.length ? feel.reduce((a, b) => a + b, 0) / feel.length : 0;
    const best = (["drums", "bass"] as const).map((stem) => ({ stem, v: r[i][STEMS.indexOf(stem)] })).filter((x) => x.v !== null).sort((a, b) => b.v! - a.v!)[0];
    out.push({
      tune, score: 0.45 * close + 0.3 * (1 - Math.abs(t.percent) / 6) + 0.25 * (0.5 + 0.5 * sure) * fit,
      reasons: [
        { kind: "tempo", bpm: tune.bpm, ...t }, { kind: "key", relation, camelot: key.camelot, name: key.name, sure: sure >= 0.5 },
        ...(best ? [{ kind: "layer" as const, stem: best.stem, closer: best.v! }] : []),
      ],
    });
  });
  return spread(out, count);
}

/** Judged on the layers asked for. A song that lacks one of them is not a match for it. */
export function soundsLike(mine: Mine, tunes: Tune[], layers: Stem[], count = 24): Match[] {
  const want = layers.map((s) => STEMS.indexOf(s)).filter((s) => mine.has[s]);
  if (!want.length) return [];
  const r = ranks(mine, tunes), out: Match[] = [];
  tunes.forEach((tune, i) => {
    if (tune.id === mine.id || want.some((s) => r[i][s] === null)) return;
    out.push({
      // the angle decides; the rank is what can be said about it
      tune, score: want.reduce((n, s) => n + dot(mine.v, tune.v, s), 0) / want.length,
      reasons: want.map((s) => ({ kind: "layer" as const, stem: STEMS[s], closer: r[i][s]! })).sort((a, b) => b.closer - a.closer),
    });
  });
  return spread(out, count);
}

const WEIGHT = [1, 0.7, 1, 0.8];
/** Where a new song lands: between its nearest neighbours, by how near they are. */
export function placeOnMap(mine: Mine, tunes: Tune[]): { x: number; y: number } {
  const near = tunes.filter((t) => t.page).map((t) => {
    let d = 0, w = 0;
    for (let s = 0; s < 4; s++) if (mine.has[s] || t.has[s]) [d, w] = [d + (mine.has[s] && t.has[s] ? WEIGHT[s] * dot(mine.v, t.v, s) : 0), w + WEIGHT[s]];
    return { t, s: d / (w || 1) };
  }).sort((a, b) => b.s - a.s).slice(0, 7);
  const w = near.map((n) => Math.exp(12 * (n.s - near[0].s))), z = w.reduce((a, b) => a + b, 0) || 1;
  return { x: near.reduce((n, p, i) => n + p.t.x * w[i], 0) / z, y: near.reduce((n, p, i) => n + p.t.y * w[i], 0) / z };
}
