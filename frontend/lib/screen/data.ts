/** Relief and markers as textures. Channel order is LAYERS: r vocals, g other, b bass, a drums. */
import * as THREE from "three";
import { barTime } from "../engine/metre.ts";
import type { Analysis, Relief } from "../engine/types.ts";
import type { Clash } from "../mix/clash.ts";
import { LAYERS } from "./palette.ts";

const POOL = 8;

function texture(data: Uint8Array, w: number, h: number) {
  const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** Where two songs get in each other's way, over time. Same channel order; a key clash sits on "other". */
export function clashTexture(clashes: Clash[], total: number) {
  const W = Math.max(1, Math.min(4096, Math.ceil(total * 8))), d = new Uint8Array(W * 4);
  for (const c of clashes) {
    const ch = { vocals: 0, key: 1, bass: 2 }[c.kind], v = Math.round(255 * Math.min(1, c.kind === "key" ? c.severity * 1.3 : 0.25 + c.severity * 1.2));
    for (let x = Math.round((c.start / total) * W); x < Math.min(W, (c.end / total) * W); x++) d[x * 4 + ch] = Math.max(d[x * 4 + ch], v);
  }
  return texture(d, W, 1);
}

export class SongTextures {
  /** x = time, y = band; full rate and pooled by 8 for the zoomed-out view */
  bands = texture(new Uint8Array(4), 1, 1);
  bandsLow = texture(new Uint8Array(4), 1, 1);
  level = texture(new Uint8Array(4), 1, 1);
  /** r = section start, g = bar line, b = drop */
  marks = texture(new Uint8Array(4), 1, 1);
  duration = 1;

  update(relief: Relief, analysis: Analysis | null, duration: number) {
    const { columns: W, bands: H, rate } = relief;
    const lowW = Math.ceil(W / POOL);
    const hi = new Uint8Array(W * H * 4), lo = new Uint8Array(lowW * H * 4), lv = new Uint8Array(lowW * 4);
    LAYERS.forEach((s, c) => {
      const b = relief.bandLevel[s], l = relief.level[s];
      for (let x = 0; x < W; x++) {
        const lx = (x / POOL) | 0;
        for (let y = 0; y < H; y++) {
          const v = b[x * H + y];
          hi[(y * W + x) * 4 + c] = v;
          const i = (y * lowW + lx) * 4 + c;
          // between a mean and a max: keeps hits visible without turning a verse into a wall
          lo[i] = Math.max(lo[i] * 0.94, v);
        }
        const i = lx * 4 + c;
        lv[i] = Math.max(lv[i], Math.round(255 * Math.sqrt(l[x])));
      }
    });
    const mk = new Uint8Array(W * 4);
    if (analysis) {
      const put = (t: number, c: number, wide = 0) => {
        const x = Math.round(t * rate);
        for (let i = x - wide; i <= x + wide; i++) if (i >= 0 && i < W) mk[i * 4 + c] = 255;
      };
      for (let b = 0; b < analysis.grid.downbeats.length; b++) put(barTime(analysis.grid, b), 1);
      for (const s of analysis.sections.slice(1)) put(s.start, 0);
      for (const e of analysis.events) if (e.kind === "drop") put(e.time, 2, 1);
    }
    for (const t of [this.bands, this.bandsLow, this.level, this.marks]) t.dispose();
    this.bands = texture(hi, W, H);
    this.bandsLow = texture(lo, lowW, H);
    this.level = texture(lv, lowW, 1);
    this.marks = texture(mk, W, 1);
    this.duration = duration;
  }
}
