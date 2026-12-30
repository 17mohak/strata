import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Memory } from "../../sync/test/support.ts";
import type { User } from "../../sync/types.ts";
import { Keeper, OFF, type Account, type DriveState, type Hands, type Song } from "../keeper.ts";
import { FakeDrive } from "./world.ts";

const ADA: User = { id: "ada", email: "ada@strata.example" }, BOB: User = { id: "bob", email: "bob@strata.example" };
const GOOGLE: Account = { sub: "1", email: "ada@gmail.example" };
const text = (s: string) => new Blob([s]);
const id = (n: number) => String(n).repeat(32).slice(0, 32);
const DAY = 24 * 3_600_000;

let world: FakeDrive, now: number;
beforeEach(() => { [world, now] = [new FakeDrive(), 1e12]; });

/** One browser: its own storage and crate, the same Drive. */
class Browser {
  storage = new Memory();
  user: User | null = ADA;
  songs: Song[] = [];
  shelf = new Map<string, { file: Blob; at: number }>();
  /** songs in the old storage */
  old = new Map<string, Blob>();
  /** the key in the cookie */
  key: Account | "none" | "withdrawn" | null = GOOGLE;
  state: DriveState = { ...OFF };
  busy = 0;
  packed: string[] = [];
  later = 0;
  history: string[] = [];
  onBusy = () => {};
  readonly keeper: Keeper;
  readonly hands: Hands;

  constructor() {
    this.hands = {
      storage: this.storage, user: () => this.user, crate: async () => this.songs, fetch: world.fetch, wait: async () => {}, now: () => now,
      busy: () => {
        this.onBusy();
        return this.busy-- > 0;
      },
      pack: async (x) => {
        this.packed.push(x);
        if (x === id(9)) throw new Error("This browser cannot make the song smaller.");
        return text(`split ${x}`);
      },
      before: (x) => (this.old.has(x) ? async () => this.old.get(x)! : null),
      shelf: {
        list: async () => [...this.shelf].map(([k, v]) => ({ id: k, at: v.at })),
        get: async (x) => this.shelf.get(x)?.file ?? null,
        put: async (x, file) => void this.shelf.set(x, { file, at: now }),
        drop: async (x) => void this.shelf.delete(x),
      },
      key: async () => (this.key && typeof this.key === "object" ? { ...this.key, access: "t1", seconds: 3600 } : this.key),
      later: () => this.later++,
      get: () => this.state,
      set: (patch) => {
        this.state = { ...this.state, ...patch };
        if (patch.sending) this.history.push(patch.sending);
      },
    };
    this.keeper = new Keeper(this.hands);
  }
  /** What happens when a song is added on the deck. */
  async add(n: number, name = `Song ${n}.mp3`) {
    await this.keeper.keep(id(n), text(`original ${n}`));
    this.songs = [{ id: id(n), title: `Song ${n}`, artist: "Ada", fileName: name, audio: true }, ...this.songs.filter((s) => s.id !== id(n))];
    await this.keeper.tend();
  }
  async fetched(n: number) {
    const { response, size } = await this.keeper.fetch(id(n)), body = await response.text();
    assert.equal(size, body.length);
    return body;
  }
}
async function on(b = new Browser()) {
  await b.keeper.connect(GOOGLE);
  await b.keeper.tend();
  return b;
}

test("a song goes up with both files and plays on another device", async () => {
  const a = await on();
  assert.equal(a.state.email, "ada@gmail.example");
  await a.add(1);
  assert.deepEqual(world.names(), ["Strata", "Strata/Ada - Song 1", "Strata/Ada - Song 1/Ada - Song 1.strata", "Strata/Ada - Song 1/Song 1.mp3"]);
  assert.equal(a.shelf.size, 0, "the original no longer waits on the device");
  assert.deepEqual([a.state.sending, a.state.waiting, a.state.problem], [null, 0, null]);

  const b = await on();
  b.songs = [{ ...a.songs[0], audio: false }];
  assert.ok(await b.keeper.has(id(1)));
  assert.equal(await b.fetched(1), `split ${id(1)}`);
  await b.keeper.tend();
  assert.deepEqual([b.packed, world.things.size], [[], 4], "nothing is sent back");
});

test("two songs share the Strata folder, and one already there is not sent again", async () => {
  const a = await on();
  await a.add(1);
  await a.add(2);
  await a.keeper.tend();
  assert.equal(world.names().filter((n) => n === "Strata").length, 1);
  assert.deepEqual(a.packed, [id(1), id(2)]);
});

test("off: nothing is asked, kept or sent", async () => {
  const a = new Browser();
  await a.add(1);
  assert.equal(await a.keeper.has(id(1)), false);
  await a.keeper.drop(id(1));
  assert.deepEqual([a.state, a.shelf.size, world.calls], [OFF, 0, []]);
});

test("songs from before Drive are copied over, and their originals follow when the file is dropped again", async () => {
  const a = await on();
  a.songs = [{ id: id(1), title: "Song 1", artist: "", fileName: "Song 1.mp3", audio: false }];
  a.old.set(id(1), text("from the account"));
  await a.keeper.tend();
  assert.equal(await a.fetched(1), "from the account");
  assert.deepEqual(a.packed, []);
  await a.add(1);
  assert.deepEqual(world.names().slice(2), ["Strata/Song 1/Song 1.mp3", "Strata/Song 1/Song 1.strata"]);
  assert.equal(await a.fetched(1), "from the account", "the split was not made again");
});

test("removing a song bins both files and leaves the folder alone", async () => {
  const a = await on();
  await a.add(1);
  a.songs = [];
  world.trouble = Array<"offline">(4).fill("offline");
  await a.keeper.drop(id(1));
  await a.keeper.tend();
  assert.equal(a.later, 1, "tries again by itself");
  assert.equal(a.state.have[id(1)], undefined);
  await a.keeper.tend();
  assert.deepEqual(world.names(), ["Strata", "Strata/Ada - Song 1"]);
  assert.equal([...world.things.values()].filter((t) => t.trashed).length, 2);
  assert.deepEqual([a.state.lost, a.state.problem], [{}, null]);
  // added once more, it uses the folder that is there
  await a.add(1);
  assert.equal(world.names().length, 4);
});

test("removed and added again before Drive heard of it", async () => {
  const a = await on();
  await a.add(1);
  const song = a.songs;
  a.songs = [];
  world.trouble = Array<"offline">(4).fill("offline");
  await a.keeper.drop(id(1));
  await a.keeper.tend();
  a.songs = song;
  await a.keeper.tend();
  assert.equal(world.names().length, 4, "still there");
});

test("a file that vanished from Drive is reported and not put back, until the song is added again", async () => {
  const a = await on();
  await a.add(1);
  for (const t of world.things.values()) if (t.name.endsWith(".strata")) t.trashed = true;
  await a.keeper.tend();
  assert.deepEqual([a.state.lost, a.packed.length], [{ [id(1)]: true }, 1]);
  assert.equal(await a.keeper.has(id(1)), false);
  await assert.rejects(a.keeper.fetch(id(1)), /no longer in your Google Drive/);
  await a.add(1);
  assert.deepEqual([a.state.lost, a.packed.length], [{}, 2]);
  assert.ok(await a.keeper.has(id(1)));
});

test("turning Drive on again by hand sends what had vanished, signing in does not", async () => {
  const a = await on();
  await a.add(1);
  for (const t of world.things.values()) t.trashed = true;
  await on(a);
  assert.deepEqual([a.state.lost, world.names()], [{ [id(1)]: true }, []]);
  await a.keeper.connect(GOOGLE, true);
  await a.keeper.tend();
  assert.equal(world.names().length, 3);
});

test("a file that vanishes while it is fetched", async () => {
  const a = await on();
  await a.add(1);
  const split = a.state.have[id(1)].split!.file;
  world.things.delete(split);
  await assert.rejects(a.keeper.fetch(id(1)), { code: "missing" });
  assert.deepEqual(a.state.lost, { [id(1)]: true });
});

test("a full Drive says so, stops, and goes on once there is room", async () => {
  const a = await on();
  world.room = 10;
  await a.add(1);
  assert.match(a.state.problem!, /full/);
  assert.equal(a.shelf.size, 1, "the original still waits");
  world.room = 1000;
  await a.keeper.tend();
  assert.deepEqual([a.state.problem, world.names().length], [null, 4]);
});

test("no connection: the state is kept and it is tried again", async () => {
  const a = await on();
  a.key = null;
  now += 2 * 3_600_000;
  await a.keeper.tend();
  assert.match(a.state.problem!, /does not answer. Strata tries again by itself/);
  assert.deepEqual([a.state.email, a.later], ["ada@gmail.example", 1]);
  assert.equal(await a.keeper.has(id(1)), false, "goes by the last list");
  const b = new Browser();
  await b.keeper.connect(GOOGLE);
  b.key = null;
  assert.equal(await b.keeper.has(id(1)), null, "cannot know");
});

test("a permission that ended turns Drive off and says why", async () => {
  for (const key of ["withdrawn", "none"] as const) {
    const a = await on();
    a.key = key;
    now += 2 * 3_600_000;
    await a.keeper.tend();
    assert.equal(a.state.email, null);
    assert.match(a.state.problem!, /turn it on again/);
    assert.equal(await a.keeper.linked(), null);
    await a.keeper.tend();
    assert.match(a.state.problem!, /turn it on again/, "and goes on saying it");
    a.key = GOOGLE;
    await on(a);
    assert.equal(a.state.problem, null);
  }
});

test("another person on the same browser never sees the first one's Drive", async () => {
  const a = await on();
  await a.add(1);
  a.keeper.close();
  a.user = BOB;
  a.songs = [];
  world.calls = [];
  await a.keeper.tend();
  assert.deepEqual([a.state, world.calls], [OFF, []]);
  // Bob connects his own, so the cookie is his. When Ada comes back by email, it must not serve her.
  a.key = { sub: "2", email: "bob@gmail.example" };
  await a.keeper.connect(a.key);
  a.keeper.close();
  a.user = ADA;
  await a.keeper.tend();
  assert.equal(a.state.email, null);
  assert.match(a.state.problem!, /no longer connected on this device/);
  assert.deepEqual(world.calls, []);
});

test("a page opened again shows Drive as on without asking", async () => {
  const a = await on(), later = new Browser();
  world.calls = [];
  await new Keeper({ ...later.hands, storage: a.storage }).resume();
  assert.deepEqual([later.state.email, world.calls], ["ada@gmail.example", []]);
});

test("signing out in the middle stops the sending", async () => {
  const a = await on();
  a.busy = 1;
  a.onBusy = () => { a.user = null; };
  await a.add(1);
  assert.deepEqual(a.history, []);
  assert.equal(world.names().length, 0);
});

test("turning it off leaves the Drive as it is and clears what waited here", async () => {
  const a = await on();
  await a.add(1);
  await a.keeper.keep(id(2), text("waiting"));
  await a.keeper.disconnect();
  assert.deepEqual([a.state, a.shelf.size, world.names().length], [OFF, 0, 4]);
  await a.add(3);
  assert.equal(world.names().length, 4);
});

test("a song that cannot be made smaller does not hold up the others", async () => {
  const a = await on();
  a.songs = [9, 1].map((n) => ({ id: id(n), title: `Song ${n}`, artist: "", fileName: "", audio: true }));
  await a.keeper.tend();
  assert.ok(await a.keeper.has(id(1)));
  assert.match(a.state.problem!, /Song 9 is not in your Drive yet/);
});

test("a folder that was deleted meanwhile is made again", async () => {
  const a = await on();
  a.onBusy = () => {
    a.onBusy = () => {};
    world.trouble = [[404, "notFound"]];
  };
  await a.add(1);
  assert.deepEqual([a.state.problem, world.names().length], [null, 4]);
});

test("originals of songs that were never split do not stay on the device", async () => {
  const a = await on();
  await a.keeper.keep(id(1), text("could not be split"));
  await a.keeper.tend();
  assert.equal(a.shelf.size, 1, "it may still be at work");
  now += DAY + 1;
  await a.keeper.tend();
  assert.equal(a.shelf.size, 0);
});
