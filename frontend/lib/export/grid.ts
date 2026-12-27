import type { Grid } from "../engine/types.ts";

/** Beat length at one end of the grid. The median ignores a single badly placed beat. */
function edgeBeatLength(grid: Grid, end: "first" | "last"): number {
  const { beats, bpm, steady } = grid;
  if (steady || beats.length < 2) return 60 / bpm;
  const near = end === "first" ? beats.slice(0, 9) : beats.slice(-9);
  const gaps = near.slice(1).map((t, i) => t - near[i]).sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/** Time of a beat index. Indexes outside the grid continue at the tempo of the nearer end. */
export function beatTime(grid: Grid, index: number): number {
  const { beats, bpm } = grid;
  const last = beats.length - 1;
  if (last < 0) return index * 60 / bpm;
  if (index < 0) return beats[0] + index * edgeBeatLength(grid, "first");
  if (index > last) return beats[last] + (index - last) * edgeBeatLength(grid, "last");
  return beats[index];
}

/** Time where a 0-based bar starts. The bar after the last downbeat is needed to close the last loop. */
export function barTime(grid: Grid, bar: number): number {
  const { downbeats, beatsPerBar } = grid;
  const last = downbeats.length - 1;
  if (last < 0) return beatTime(grid, bar * beatsPerBar);
  if (bar < 0) return beatTime(grid, downbeats[0] + bar * beatsPerBar);
  if (bar > last) return beatTime(grid, downbeats[last] + (bar - last) * beatsPerBar);
  return beatTime(grid, downbeats[bar]);
}
