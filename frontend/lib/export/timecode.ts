export type Fps = 23.976 | 24 | 25 | 29.97 | 30 | 50 | 59.94 | 60;

/**
 * NTSC rates are whole numbers slowed by 1000/1001; 29.97 is only their nickname.
 * https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/FrameRate/FrameRate.html
 */
export const RATES: Record<Fps, { timebase: number; ntsc: boolean }> = {
  23.976: { timebase: 24, ntsc: true },
  24: { timebase: 24, ntsc: false },
  25: { timebase: 25, ntsc: false },
  29.97: { timebase: 30, ntsc: true },
  30: { timebase: 30, ntsc: false },
  50: { timebase: 50, ntsc: false },
  59.94: { timebase: 60, ntsc: true },
  60: { timebase: 60, ntsc: false },
};

/** Fractional frame count. Always computed from the time itself, so error never accumulates along a song. */
export function framesIn(seconds: number, fps: Fps): number {
  const { timebase, ntsc } = RATES[fps];
  return ntsc ? seconds * timebase * 1000 / 1001 : seconds * timebase;
}

export const frameAt = (seconds: number, fps: Fps): number => Math.round(framesIn(seconds, fps));

/** Drop-frame counting exists only for the NTSC rates that are close to 30 and 60. */
export const canDrop = (fps: Fps): boolean => RATES[fps].ntsc && RATES[fps].timebase % 30 === 0;

/** Labels skipped at the start of every minute except each tenth: 2 at 29.97, 4 at 59.94. No frame is lost. */
const skipped = (fps: Fps): number => RATES[fps].timebase / 15;

const two = (n: number): string => String(n).padStart(2, "0");

/** HH:MM:SS:FF, with a semicolon before the frames in drop-frame. Wraps at 24 hours. */
export function formatTimecode(frame: number, fps: Fps, drop = false): string {
  if (drop && !canDrop(fps)) throw new RangeError(`No drop-frame timecode at ${fps} fps`);
  const { timebase } = RATES[fps];
  const skip = drop ? skipped(fps) : 0;
  const minute = timebase * 60 - skip;
  const tenMinutes = minute * 10 + skip;
  const wrapped = ((frame % (tenMinutes * 144)) + tenMinutes * 144) % (tenMinutes * 144);
  const rest = wrapped % tenMinutes;
  // The first minute of each ten keeps all its labels, so it is `skip` frames longer than the other nine.
  const minutesSkipped = rest < timebase * 60 ? 0 : 1 + Math.floor((rest - timebase * 60) / minute);
  const label = wrapped + skip * (9 * Math.floor(wrapped / tenMinutes) + minutesSkipped);
  const seconds = Math.floor(label / timebase);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(two).join(":")
    + (drop ? ";" : ":") + two(label % timebase);
}

/** Inverse of formatTimecode. Accepts ":" or ";" before the frames; `drop` alone decides how it counts. */
export function parseTimecode(text: string, fps: Fps, drop = false): number {
  if (drop && !canDrop(fps)) throw new RangeError(`No drop-frame timecode at ${fps} fps`);
  const { timebase } = RATES[fps];
  const match = /^(\d\d):(\d\d):(\d\d)[:;](\d\d)$/.exec(text);
  const [h, m, s, f] = match ? match.slice(1).map(Number) : [NaN, NaN, NaN, NaN];
  const missing = drop && m % 10 !== 0 && s === 0 && f < skipped(fps);
  if (!(h < 24 && m < 60 && s < 60 && f < timebase) || missing) throw new RangeError(`Not a timecode at ${fps} fps: ${text}`);
  const minutes = h * 60 + m;
  return (minutes * 60 + s) * timebase + f - (drop ? skipped(fps) * (minutes - Math.floor(minutes / 10)) : 0);
}
