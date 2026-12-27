/**
 * Hybrid logical clock (Kulkarni et al., 2014, https://cse.buffalo.edu/tech-reports/2014-04.pdf): the wall clock, plus
 * a counter that keeps an edit later than everything its author had seen. Device clocks are often wrong, and with the
 * wall clock alone a device that runs behind could never change a value that came from one that runs ahead.
 *
 * A stamp is `milliseconds-counter-device`, the numbers in base 36 at a fixed width, so comparing text compares time.
 */
import type { Stamp } from "./types.ts";

const SHAPE = /^[01][0-9a-z]{8}-[0-9a-z]{4}-[0-9a-z]{8}$/;
const COUNTS = 36 ** 4;

/** The first digit is limited so that no stamp from outside can push the clock past what fits. That is the year 2148. */
export const isStamp = (value: unknown): value is Stamp => typeof value === "string" && SHAPE.test(value);

const digits = (n: number, width: number): string => n.toString(36).padStart(width, "0");

export class HybridClock {
  readonly #device: string;
  readonly #now: () => number;
  #time = 0;
  #count = 0;

  /** Two clocks must not share a device name. Take a new one per page, since two tabs are two writers. */
  constructor(device: string = newDevice(), now: () => number = Date.now) {
    this.#device = device;
    this.#now = now;
  }

  /** A stamp later than every earlier one of this clock and than all of `seen`. */
  next(seen: Iterable<Stamp> = []): Stamp {
    let time = this.#time, count = this.#count;
    for (const stamp of seen) {
      const t = parseInt(stamp.slice(0, 9), 36), c = parseInt(stamp.slice(10, 14), 36);
      if (t > time || (t === time && c > count)) [time, count] = [t, c];
    }
    const now = Math.max(0, Math.floor(this.#now()));
    if (now > time) [time, count] = [now, 0];
    else if (++count === COUNTS) [time, count] = [time + 1, 0];
    [this.#time, this.#count] = [time, count];
    return `${digits(time, 9)}-${digits(count, 4)}-${this.#device}`;
  }
}

export const newDevice = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("");
