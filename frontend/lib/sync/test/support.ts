import { HybridClock } from "../clock.ts";
import { oneAtATime, SyncEngine } from "../engine.ts";
import { createStandIn } from "../standin.ts";
import type { StandIn } from "../standin.ts";
import type { AuthProvider, KeyValue, SyncStore } from "../types.ts";

/** Numbers that look random and are the same in every run. */
export function dice(seed: number): (below: number) => number {
  return (below) => Math.floor((seed = seed * 48271 % 2147483647) / 2147483647 * below);
}

/** A Map that stores copies, as IndexedDB does, and answers later, as IndexedDB does. */
export class Memory implements KeyValue {
  readonly map = new Map<string, unknown>();
  get = async (key: string): Promise<unknown> => structuredClone(this.map.get(key));
  set = async (key: string, value: unknown): Promise<void> => void this.map.set(key, structuredClone(value));
  delete = async (key: string): Promise<void> => void this.map.delete(key);
  keys = async (prefix: string): Promise<string[]> => [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
}

/** The far side of the stand-in: one server that several devices share, with a plug to pull. */
export class World {
  readonly server = new Memory();
  readonly lock = oneAtATime();
  time = 1_798_372_800_000;

  /** `slow` is how far the clock of this device is behind, in milliseconds. */
  device(name: string, slow = 0): Device {
    return new Device(this, name, slow);
  }
}

export class Device {
  readonly storage = new Memory();
  readonly session = new Memory();
  readonly standIn: StandIn;
  /** What fails: nothing, everything, or the answer to a push that did arrive. */
  broken: "no" | "network" | "answer to push" = "no";
  pushed: string[] = [];
  engine: SyncEngine;
  /** Timers that would run now. */
  timers: { work: () => void; seconds: number }[] = [];
  readonly #world: World;
  readonly #name: string;
  readonly #slow: number;

  constructor(world: World, name: string, slow: number) {
    [this.#world, this.#name, this.#slow] = [world, name, slow];
    this.standIn = createStandIn({ session: this.session, server: world.server, lock: world.lock, pageSize: 3 });
    this.engine = this.start();
  }

  /** A new page on the same device: same storage, nothing in memory. */
  start(): SyncEngine {
    const { store } = this.standIn;
    const online = async <T>(work: () => Promise<T>): Promise<T> => {
      if (this.broken === "network") throw new TypeError("fetch failed");
      return work();
    };
    const wired: SyncStore = {
      isStandIn: false,
      pull: (user, cursor) => online(() => store.pull(user, cursor)),
      push: (user, changes) => online(async () => {
        this.pushed.push(...changes.map((c) => `${user.email} ${c.record.collection}/${c.record.id}`));
        const answer = await store.push(user, changes);
        if (this.broken === "answer to push") throw new TypeError("connection lost");
        return answer;
      }),
    };
    // The clock's device name has eight characters.
    const clock = new HybridClock(this.#name.padEnd(8, "0"), () => this.#world.time - this.#slow);
    const auth: AuthProvider = Object.create(this.standIn.auth, { isStandIn: { value: false } });
    this.engine = new SyncEngine({
      storage: this.storage, auth, store: wired, clock,
      schedule: (work, seconds) => {
        const timer = { work, seconds };
        this.timers.push(timer);
        return () => { this.timers = this.timers.filter((t) => t !== timer); };
      },
    });
    return this.engine;
  }

  async signIn(email: string): Promise<void> {
    await this.engine.sendLink(email);
    await this.engine.open(this.standIn.auth.lastLink!);
    await this.engine.sync();
  }

  queue(): string[] {
    return [...this.storage.map.keys()].filter((k) => k.includes("/queue/"));
  }
}
