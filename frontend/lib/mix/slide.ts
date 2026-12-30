/** Moving a second song that already lies on the first one's clock: to another of its parts, or by a beat. */
import type { Grid } from "../engine/types.ts";
import { timeInA, type MixPlan } from "./align.ts";
import { barBeat, beatClock } from "./clock.ts";

/** Where a bar of the second song is heard, in seconds of the first one's clock. */
export const heardAt = (plan: MixPlan, b: Grid, bar: number) => timeInA(plan.warp, beatClock(b).time(barBeat(b, bar)));

/** When a bar begins. A steady song's bars lie on one straight line, also past its end. */
export const barAt = (grid: Grid, bar: number) => beatClock(grid).time(barBeat(grid, bar));

/** The first bar that begins at `t` or later. */
export function barFrom(grid: Grid, t: number): number {
  const at = beatClock(grid).beat(t) - 1e-6;
  let bar = Math.max(0, Math.floor((at - barBeat(grid, 0)) / grid.beatsPerBar) - 1);
  while (barBeat(grid, bar) < at) bar++;
  return bar;
}
/** The first beat at `t` or later, in seconds. */
export function beatFrom(grid: Grid, t: number): number {
  const clock = beatClock(grid);
  return clock.time(Math.ceil(clock.beat(t) - 1e-6));
}

/**
 * The same plan with the second song heard `seconds` later. That only fits while the first song keeps one tempo, because the second one was
 * bent to follow it where it lay before.
 */
export function slid(plan: MixPlan, seconds: number, a: Grid, lengthB: number): MixPlan {
  if (!seconds) return plan;
  const warp = plan.warp.map((p) => ({ ...p, a: p.a + seconds })), bars = a.downbeats.length;
  const inside = (t: number) => Math.min(bars, t <= barAt(a, 0) ? 0 : barFrom(a, t));
  const startBar = inside(timeInA(warp, 0)), endBar = Math.max(startBar, inside(timeInA(warp, lengthB)));
  return { ...plan, warp, overlap: { startBar, endBar } };
}
