/** Section boundaries and labels from the structure model's activations. */
import { barTime, sigmoid } from "./metre.ts";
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

/**
 * Bars where a new section starts. The model says how likely a change is at every bar line; music adds that sections
 * come in eights and fours. Weighing both at once finds the best set of cuts for the whole song. The five numbers were
 * chosen on 50 RWC songs and checked on the other 49, where boundary F within a bar rose from 0.65 to 0.70.
 */
export function sectionBars(logits: Float32Array, grid: Grid): number[] {
  const n = grid.downbeats.length, beat = 60 / grid.bpm, T = logits.length;
  const gain = Float64Array.from({ length: n + 1 }, (_, b) => {
    if (b === 0 || b === n) return 0;
    const t = barTime(grid, b);
    let top = -Infinity;
    for (let i = Math.max(0, Math.round((t - beat) * FPS)); i < Math.min(T, (t + beat) * FPS); i++) top = Math.max(top, logits[i]);
    return Math.max(-9.2, Math.min(9.2, top)) + 3.5;
  });
  const odd = (len: number) => (len % 8 === 0 ? 0 : len % 4 === 0 ? 0.5 : len % 2 === 0 ? 0.8 : 1.1) + (len < 4 ? 1.5 : 0) + Math.max(0, len - 16) * 0.06;
  const best = new Float64Array(n + 1).fill(-Infinity), from = new Int32Array(n + 1);
  best[0] = 0;
  for (let e = 1; e <= n; e++)
    for (let len = 1; len <= e; len++) {
      const v = best[e - len] + gain[e] - odd(len);
      if (v > best[e]) [best[e], from[e]] = [v, e - len];
    }
  const out: number[] = [];
  for (let e = n; e > 0; e = from[e]) if (from[e] > 0) out.push(from[e]);
  return out.reverse();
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
  const cuts = sectionBars(o.section, grid).map((bar) => ({ bar, time: barTime(grid, bar) })).filter((c) => c.time < duration - 1);
  const starts = [{ bar: 0, time: 0 }, ...cuts];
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
