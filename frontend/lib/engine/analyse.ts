/** Stems in, everything the deck shows out. Runs in a worker in the browser and in Node for benchmarks. */
import { barLevels, findEvents, frameEnergy, type BarLevels } from "./events.ts";
import { chordInput, mixDown, structureInput } from "./features.ts";
import { chordProbabilities, findChords, findKey, keyFeatures } from "./harmony.ts";
import { KEY_MODEL } from "./keymodel.ts";
import { alignToAttacks, findGrid } from "./metre.ts";
import { makeRelief } from "./relief.ts";
import { findSections, type StructureOutput } from "./sections.ts";
import { BANDS } from "./spectrogram.ts";
import type { Analysis, Grid, Model, Relief, Stem } from "./types.ts";

export const ANALYSIS_VERSION = 1;

export interface Models {
  structure: Model;
  chords: Model;
}

export interface FullAnalysis {
  analysis: Analysis;
  /** per-bar stem activity: used by the two-song view */
  levels: BarLevels;
}

export async function analyse(stems: Record<Stem, Float32Array>, models: Models, onStep: (step: string) => void = () => {}): Promise<FullAnalysis> {
  const duration = stems.drums.length / 44100;
  onStep("Listening for beats and sections");
  const { data: spec, frames } = structureInput(stems);
  const out = (await models.structure.run({ spec: { data: spec, dims: [1, 4, frames, BANDS] } })) as unknown as StructureOutput;
  const grid = alignToAttacks(findGrid(out.beat, out.downbeat, duration), stems.drums);
  onStep("Reading chords and key");
  // chords are clearer without the drums; the key model learned from whole songs, so it gets the whole song
  const cqt = chordInput(mixDown(stems, ["bass", "other", "vocals"]));
  const { logits } = await models.chords.run({ cqt: { data: cqt.data, dims: [cqt.windows, 108, 144] } });
  const full = chordInput(mixDown(stems, ["drums", "bass", "other", "vocals"]));
  const heard = await models.chords.run({ cqt: { data: full.data, dims: [full.windows, 108, 144] } });
  return assemble(spec, out, grid, cqt, logits, keyFeatures(full.data, chordProbabilities(heard.logits)), duration);
}

export function assemble(
  spec: Float32Array, out: StructureOutput, grid: Grid, cqt: { data: Float32Array; times: Float32Array }, logits: Float32Array, keyOf: Float32Array, duration: number,
): FullAnalysis {
  const { sections, edm } = findSections(out, grid, duration);
  const levels = barLevels(frameEnergy(spec), grid, duration);
  const p = chordProbabilities(logits);
  const relief: Relief = makeRelief(spec);
  const analysis: Analysis = {
    version: ANALYSIS_VERSION,
    duration,
    grid,
    sections,
    style: { edm, pop: 1 - edm },
    key: findKey(keyOf, KEY_MODEL),
    chords: findChords(p, cqt.times, grid, duration),
    events: findEvents(levels, sections, grid),
    relief,
  };
  return { analysis, levels };
}
