/** Section boundaries and labels from the structure model's activations. */
import { barTime, nearestBar, sigmoid } from "./metre.ts";
import { FPS } from "./spectrogram.ts";
import type { Grid, Section, SectionLabel } from "./types.ts";

type Raw = SectionLabel | "start" | "end";

/** Harmonix order, from the model's own source. */
export const POP: Raw[] = ["start", "end", "intro", "outro", "breakdown", "bridge", "inst", "solo", "verse", "chorus"];
/**
 * Raveform order: start, end, intro, outro, alt-intro, alt-outro, breakdown, buildup, cooldown, bridge, drop.
 * The authors published the weights but not this order. engine/tests/labels.mts recovers it from how each
 * output behaves on real tracks: 10 leads where drums and bass are loudest, 6 where they are missing, 7 after
 * the intro, 8 late in the song with drums and bass but no melody, and 9 almost never (54 of 15,000 segments
 * in the dataset are bridges). The two "alt" labels are intros and outros carried by drums. A cooldown keeps
 * the groove without the lead, which is what INST means on the deck.
 */
export const EDM: Raw[] = ["start", "end", "intro", "outro", "intro", "outro", "breakdown", "build", "inst", "bridge", "drop"];

export interface StructureOutput {
  beat: Float32Array;
  downbeat: Float32Array;
  section: Float32Array;
  /** [10, T] and [11, T] logits */
  pop: Float32Array;
  edm: Float32Array;
  style: Float32Array;
}

/** Local maxima that also stand out from the 12 s on either side, as in the original paper. */
export function boundaries(logits: Float32Array): { frame: number; strength: number }[] {
  const p = logits.map(sigmoid), T = p.length, W = 12 * FPS;
  const cum = new Float64Array(T + 1);
  const peaks = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    let top = true;
    for (let i = Math.max(0, t - 48); i <= Math.min(T - 1, t + 48) && top; i++) if (p[i] > p[t]) top = false;
    if (top) peaks[t] = p[t];
  }
  for (let t = 0; t < T; t++) cum[t + 1] = cum[t] + peaks[t];
  const out = [];
  for (let t = 0; t < T; t++) {
    if (!peaks[t]) continue;
    let top = true;
    for (let i = Math.max(0, t - W); i <= Math.min(T - 1, t + W) && top; i++) if (peaks[i] > peaks[t]) top = false;
    if (!top) continue;
    const past = (cum[t] - cum[Math.max(0, t - W)]) / W, future = (cum[Math.min(T, t + W + 1)] - cum[t + 1]) / W;
    const strength = peaks[t] - (past + future) / 2;
    if (strength > 0) out.push({ frame: t, strength });
  }
  return out;
}

/** Mean class probabilities over a span, with classes that share a name added together. */
function labelSpan(logits: Float32Array, names: Raw[], from: number, to: number): Map<Raw, number> {
  const C = names.length, T = logits.length / C, sum = new Float64Array(C);
  for (let t = from; t < to; t++) {
    let max = -Infinity;
    for (let c = 0; c < C; c++) max = Math.max(max, logits[c * T + t]);
    let z = 0;
    for (let c = 0; c < C; c++) z += Math.exp(logits[c * T + t] - max);
    for (let c = 0; c < C; c++) sum[c] += Math.exp(logits[c * T + t] - max) / z;
  }
  const out = new Map<Raw, number>();
  names.forEach((n, c) => out.set(n, (out.get(n) ?? 0) + sum[c] / Math.max(1, to - from)));
  return out;
}

export function findSections(o: StructureOutput, grid: Grid, duration: number): { sections: Section[]; edm: number } {
  const edm = sigmoid(o.style[1] - o.style[0]);
  const useEdm = edm > 0.5;
  const bars = grid.downbeats.length;
  const cuts = new Map<number, number>(); // bar -> time
  for (const b of boundaries(o.section)) {
    const time = b.frame / FPS;
    const bar = nearestBar(grid, time);
    if (bar > 0 && bar < bars && barTime(grid, bar) < duration - 1) cuts.set(bar, barTime(grid, bar));
  }
  const starts = [{ bar: 0, time: 0 }, ...[...cuts].sort((a, b) => a[0] - b[0]).map(([bar, time]) => ({ bar, time }))];
  const T = o.beat.length;
  const sections: Section[] = [];
  starts.forEach((s, i) => {
    const end = starts[i + 1]?.time ?? duration;
    const from = Math.min(T - 1, Math.round(s.time * FPS)), to = Math.max(from + 1, Math.min(T, Math.round(end * FPS)));
    const p = useEdm ? labelSpan(o.edm, EDM, from, to) : labelSpan(o.pop, POP, from, to);
    // "start" and "end" mark silence around the song, which is not something to jump to
    const silent = (p.get("start") ?? 0) + (p.get("end") ?? 0);
    p.delete("start");
    p.delete("end");
    const [label, prob] = [...p].sort((a, b) => b[1] - a[1])[0];
    const prev = sections.at(-1);
    if (silent > 0.5 && i > 0 && i === starts.length - 1 && prev) {
      prev.end = end;
      return;
    }
    sections.push({ start: s.time, end, bar: s.bar, label: label as SectionLabel, confidence: prob / Math.max(0.01, 1 - silent) });
  });
  return { sections, edm };
}
