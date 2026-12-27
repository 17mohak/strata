/**
 * Recover which Raveform output is which. The authors published the weights but not the label order,
 * so describe each of the 11 outputs by how it behaves on real tracks: where in the song it is
 * strongest, how loud drums, bass and vocals are while it leads, and what leads before and after it.
 */
import { activations, ids, spec } from "../node/cached.mts";
import { frameEnergy } from "../../frontend/lib/engine/events.ts";

const dirs = process.argv.slice(2);
const C = 11;
const stat = Array.from({ length: C }, () => ({ w: 0, pos: 0, early: 0, late: 0, drums: 0, bass: 0, other: 0, vocals: 0, slope: 0, n: 0, len: 0 }));
const next = Array.from({ length: C }, () => new Array(C).fill(0));
let songs = 0;
for (const dir of dirs) for (const id of ids(dir, "structure1")) {
  const a = activations(dir, id, "structure1"), T = a.beat.length, e = frameEnergy(spec(dir, id));
  songs++;
  const hop = 50, N = Math.floor(T / hop);
  const lv = Object.fromEntries(Object.entries(e).map(([s, x]) => {
    const y = Float32Array.from({ length: N }, (_, i) => { let q = 0; for (let t = i * hop; t < (i + 1) * hop; t++) q += x[t]; return 10 * Math.log10(q / hop + 1e-6); });
    const top = [...y].sort((p, q) => q - p)[Math.floor(N * 0.1)];
    return [s, y.map((v) => Math.max(-40, v - top))];
  }));
  let prev = -1, run = 0;
  for (let i = 0; i < N; i++) {
    let best = 0, bv = -Infinity;
    for (let c = 0; c < C; c++) { let q = 0; for (let t = i * hop; t < (i + 1) * hop; t += 5) q += a.edm[c * T + t]; if (q > bv) [best, bv] = [c, q]; }
    const s = stat[best], x = i / N, mix = lv.drums[i] + lv.bass[i] + lv.other[i];
    s.w++; s.pos += x; s.early += +(x < 0.08); s.late += +(x > 0.92);
    for (const k of ["drums", "bass", "other", "vocals"] as const) s[k] += lv[k][i];
    if (i + 8 < N) s.slope += lv.drums[i + 8] + lv.bass[i + 8] + lv.other[i + 8] - mix;
    if (best === prev) run++;
    else { if (prev >= 0) { next[prev][best]++; stat[prev].n++; stat[prev].len += run / 2; } prev = best; run = 1; }
  }
}
console.log(songs, "songs");
console.log("out  share  position early late   drums  bass other vocals  rise/4s  mean len  mostly followed by");
stat.forEach((s, c) => {
  if (!s.w) return console.log(String(c).padStart(3), " never leads");
  const f = (v: number, d = 0) => (v / s.w).toFixed(d).padStart(6), total = stat.reduce((q, x) => q + x.w, 0);
  const after = next[c].map((v, i) => [v, i]).sort((p, q) => q[0] - p[0]).slice(0, 3).filter((x) => x[0]).map(([v, i]) => `${i}(${v})`).join(" ");
  console.log(String(c).padStart(3), ((100 * s.w) / total).toFixed(1).padStart(5) + "%", f(s.pos, 2), f(100 * s.early), f(100 * s.late), " ", f(s.drums), f(s.bass), f(s.other), f(s.vocals), f(s.slope, 1), " ", (s.len / Math.max(1, s.n)).toFixed(0).padStart(4) + "s", "  ", after);
});
