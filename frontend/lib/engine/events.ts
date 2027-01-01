/**
 * Moments worth jumping to, measured from the separated stems: drops, vocal entries, breakdowns,
 * and any layer entering or leaving. Every fact on an event is a measurement, and the
 * WHY IT HITS lines are templates filled from these facts and nothing else.
 */
import { MODEL_ORDER } from "./features.ts";
import { barTime } from "./metre.ts";
import { BANDS, FPS } from "./spectrogram.ts";
import { STEMS, type Grid, type Section, type SongEvent, type Stem } from "./types.ts";

export interface BarLevels {
  bars: number;
  /** dB, per bar */
  db: Record<Stem, Float32Array>;
  mix: Float32Array;
  /** is the stem audibly playing in this bar */
  on: Record<Stem, Uint8Array>;
}

/** Energy per 10 ms frame of each stem, recovered from the log filterbank. */
export function frameEnergy(spec: Float32Array): Record<Stem, Float32Array> {
  const T = spec.length / (4 * BANDS);
  return Object.fromEntries(
    MODEL_ORDER.map((s, k) => {
      const e = new Float32Array(T);
      for (let t = 0; t < T; t++) {
        let sum = 0;
        for (let b = 0, at = (k * T + t) * BANDS; b < BANDS; b++) sum += (10 ** spec[at + b] - 1) ** 2;
        e[t] = sum;
      }
      return [s, e];
    }),
  ) as Record<Stem, Float32Array>;
}

const quantile = (a: ArrayLike<number>, q: number) => {
  const s = Float64Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

export function barLevels(energy: Record<Stem, Float32Array>, grid: Grid, duration: number, rate = FPS): BarLevels {
  const bars = grid.downbeats.length, T = energy.drums.length;
  const db = {} as BarLevels["db"], on = {} as BarLevels["on"];
  const mixE = new Float64Array(bars);
  for (const s of STEMS) {
    db[s] = new Float32Array(bars);
    for (let b = 0; b < bars; b++) {
      const from = Math.min(T - 1, Math.round(barTime(grid, b) * rate));
      const to = Math.max(from + 1, Math.min(T, Math.round(Math.min(duration, barTime(grid, b + 1)) * rate)));
      let sum = 0;
      for (let t = from; t < to; t++) sum += energy[s][t];
      mixE[b] += sum / (to - from);
      db[s][b] = 10 * Math.log10(sum / (to - from) + 1e-9);
    }
  }
  const mix = Float32Array.from(mixE, (e) => 10 * Math.log10(e + 1e-9));
  const loud = quantile(mix, 0.9);
  for (const s of STEMS) {
    // "Loud" for this stem is its own 85th percentile bar. A stem that never rises above separation
    // bleed (30 dB under the mix) is treated as absent for the whole song.
    const ref = quantile(db[s], 0.85);
    on[s] = new Uint8Array(bars);
    if (ref < loud - 30) continue;
    let state = 0;
    for (let b = 0; b < bars; b++) {
      const rel = db[s][b] - ref;
      if (rel > -9) state = 1;
      else if (rel < -14) state = 0;
      on[s][b] = state;
    }
    // single-bar gaps and blips are fills, not arrivals
    for (let b = 1; b < bars - 1; b++) if (on[s][b] !== on[s][b - 1] && on[s][b - 1] === on[s][b + 1]) on[s][b] = on[s][b - 1];
  }
  return { bars, db, mix, on };
}

const mean = (a: Float32Array, from: number, to: number) => {
  let s = 0, n = 0;
  for (let i = Math.max(0, from); i < Math.min(a.length, to); i++, n++) s += 10 ** (a[i] / 10);
  return 10 * Math.log10(s / Math.max(1, n) + 1e-9);
};

/** How many bars right before `bar` the stem was off. */
function goneBefore(on: Uint8Array, bar: number): number {
  let n = 0;
  while (bar - n - 1 >= 0 && !on[bar - n - 1]) n++;
  return n;
}

/** A drop at a given bar, with everything about it measured. Also used when a person marks one by hand. */
export function dropAt({ on, mix, bars }: BarLevels, grid: Grid, b: number, confidence: number): SongEvent {
  const last = Math.min(bars - 1, b + 1);
  const bass = on.bass[b] || on.bass[last], drums = on.drums[b] || on.drums[last];
  const bassGone = goneBefore(on.bass, b), drumsGone = goneBefore(on.drums, b);
  const lift = b > 0 ? mean(mix, b, b + 4) - mean(mix, b - 4, b) : 0;
  const both = bass && drums && bassGone >= 2 && drumsGone >= 2 && bassGone < b && drumsGone < b;
  return {
    kind: "drop", time: barTime(grid, b), bar: b, confidence,
    stems: STEMS.filter((s) => on[s][last] && b > 0 && !on[s][b - 1]),
    facts: {
      liftDb: Math.round(lift * 10) / 10,
      ...(bassGone >= 2 && bassGone < b && bass ? { bassGoneBars: bassGone } : {}),
      ...(drumsGone >= 2 && drumsGone < b && drums ? { drumsGoneBars: drumsGone } : {}),
      ...(both ? { lowEndGoneBars: Math.min(bassGone, drumsGone) } : {}),
    },
  };
}

/** As they come in the song, and a drop before whatever else happens on its bar. */
export const inOrder = (a: SongEvent, b: SongEvent) => a.time - b.time || Number(b.kind === "drop") - Number(a.kind === "drop");

export function findEvents(levels: BarLevels, sections: Section[], grid: Grid): SongEvent[] {
  const { on, mix, bars } = levels;
  const events: SongEvent[] = [];
  const at = (bar: number) => barTime(grid, bar);

  // --- drops: a section that starts loud with bass and drums playing, after a passage that lacked them
  const drops: SongEvent[] = [];
  const startBars = new Map(sections.map((s, i) => [s.bar, i]));
  for (let b = 2; b < bars - 2; b++) {
    const i = startBars.get(b);
    const section = i === undefined ? undefined : sections[i], before = i ? sections[i - 1] : undefined;
    const bass = on.bass[b] || on.bass[b + 1], drums = on.drums[b] || on.drums[b + 1];
    if (!drums && !bass) continue;
    const bassGone = goneBefore(on.bass, b), drumsGone = goneBefore(on.drums, b);
    const lift = mean(mix, b, b + 4) - mean(mix, b - 4, b);
    const returning = Math.max(bass ? bassGone : 0, drums ? drumsGone : 0);
    const labelled = section?.label === "drop" && before?.label !== "drop";
    let score = 0;
    if (labelled) score += 0.35 + 0.3 * section!.confidence;
    else if (section?.label === "chorus") score += 0.2;
    else if (section) score += 0.1;
    if (returning >= 2 && returning < b) score += 0.3;
    if (bassGone >= 1 && drumsGone >= 1 && bassGone < b && drumsGone < b) score += 0.1;
    score += Math.max(-0.2, Math.min(0.35, lift * 0.05));
    if (mix[b] < quantile(mix, 0.5) - 1) score -= 0.4; // whatever this is, it is not the loud part
    if (score < 0.62) continue;
    const near = drops.at(-1);
    const event = dropAt(levels, grid, b, Math.min(0.99, score));
    if (near && b - near.bar < 8) {
      if (near.confidence < event.confidence) drops[drops.length - 1] = event;
    } else drops.push(event);
  }
  drops.forEach((d, i) => (d.index = i + 1));
  events.push(...drops);

  // --- vocal entries after at least 4 bars without a voice
  let v = 0;
  for (let b = 0; b < bars; b++) {
    if (!on.vocals[b] || (b > 0 && on.vocals[b - 1])) continue;
    const gone = goneBefore(on.vocals, b);
    if (gone < 4 && b > 0) continue;
    if (!on.vocals[Math.min(bars - 1, b + 1)]) continue;
    events.push({ kind: "vocal-in", time: at(b), bar: b, index: ++v, stems: ["vocals"], facts: gone ? { vocalsGoneBars: gone } : {}, confidence: 0.8 });
  }

  // --- breakdowns: bass and drums both leave for 4 bars or more
  for (let b = 1; b < bars; b++) {
    const low = (i: number) => on.bass[i] || on.drums[i];
    if (low(b) || !low(b - 1)) continue;
    let len = 0;
    while (b + len < bars && !low(b + len)) len++;
    if (len < 4 || b + len >= bars - 1) continue;
    events.push({ kind: "breakdown", time: at(b), bar: b, stems: STEMS.filter((s) => on[s][b - 1] && !on[s][b]), facts: { lowEndGoneBars: len }, confidence: 0.8 });
  }

  // --- every other arrival and departure that lasts
  for (const s of STEMS)
    for (let b = 1; b < bars; b++) {
      if (on[s][b] === on[s][b - 1]) continue;
      const kind = on[s][b] ? "stem-in" : "stem-out";
      if (events.some((e) => Math.abs(e.bar - b) <= 1 && e.stems.includes(s))) continue;
      let hold = 0;
      while (b + hold < bars && on[s][b + hold] === on[s][b]) hold++;
      if (hold >= 4) events.push({ kind, time: at(b), bar: b, stems: [s], facts: {}, confidence: 0.7 });
    }
  return events.sort(inOrder);
}
