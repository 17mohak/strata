/**
 * A local imitation of accounts and sync, for building and testing the interface without a server. It keeps the same
 * promises as the real one, per user and with versions, but nothing leaves the device and no email is sent.
 * `isStandIn` is true so that the interface can say so.
 */
import { newDevice } from "./clock.ts";
import { SyncError } from "./types.ts";
import type { AuthProvider, KeyValue, Lock, SyncRecord, SyncStore, User, Versioned } from "./types.ts";
import { oneAtATime } from "./engine.ts";

export interface StandIn {
  auth: AuthProvider & {
    /** What the email would have contained. Show it as a link, so that the flow can be tried. */
    readonly lastLink: string | null;
  };
  store: SyncStore;
}

/** `session` is this device's own storage. `server` plays the far side: share it and the lock to play two devices. */
export function createStandIn({ session, server = session, lock = oneAtATime(), address = "https://strata.example/", pageSize = 100 }:
  { session: KeyValue; server?: KeyValue; lock?: Lock; address?: string; pageSize?: number }): StandIn {
  let lastLink: string | null = null;

  const signedIn = async (): Promise<User | null> => (await session.get("standin/user") as User | undefined) ?? null;
  const rowsOf = (user: User): string => `standin/rows/${user.id}/`;
  const must = async (user: User): Promise<void> => {
    if ((await signedIn())?.id !== user.id) throw new SyncError("signed-out", "Not signed in.");
  };

  return {
    auth: {
      isStandIn: true,
      get lastLink() { return lastLink; },
      async sendLink(email) {
        if (!/^\S+@\S+$/.test(email)) throw new SyncError("refused", "Not an email address.");
        const token = newDevice();
        await server.set(`standin/link/${token}`, email.trim().toLowerCase());
        const link = new URL(address);
        link.searchParams.set("standin_token", token);
        lastLink = link.href;
      },
      async completeLink(url) {
        const token = URL.canParse(url) ? new URL(url).searchParams.get("standin_token") : null;
        if (!token) return null;
        const email = await server.get(`standin/link/${token}`);
        if (typeof email !== "string") throw new SyncError("link-invalid", "This link has been used or is too old. Ask for a new one.");
        await server.delete(`standin/link/${token}`);
        const id = await server.get(`standin/id/${email}`) ?? newDevice();
        await server.set(`standin/id/${email}`, id);
        const user: User = { id: String(id), email };
        await session.set("standin/user", user);
        return user;
      },
      currentUser: signedIn,
      signOut: () => session.delete("standin/user"),
      async deleteAccount() {
        const user = await signedIn();
        if (!user) throw new SyncError("signed-out", "Not signed in.");
        await lock(async () => {
          for (const key of await server.keys(rowsOf(user))) await server.delete(key);
          await server.delete(`standin/seq/${user.id}`);
          await server.delete(`standin/id/${user.email}`);
        });
        await session.delete("standin/user");
      },
    },
    store: {
      isStandIn: true,
      async pull(user, cursor) {
        await must(user);
        const rows = await Promise.all((await server.keys(rowsOf(user))).map((key) => server.get(key) as Promise<Versioned>));
        const news = rows.filter((r) => r.version > cursor).sort((a, b) => a.version - b.version);
        const page = news.slice(0, pageSize);
        return { changes: page, cursor: page.at(-1)?.version ?? cursor, more: news.length > page.length };
      },
      async push(user, changes) {
        await must(user);
        return lock(async () => {
          let seq = Number(await server.get(`standin/seq/${user.id}`)) || 0;
          const versions: (number | null)[] = [];
          for (const { record, version } of changes) {
            const key = `${rowsOf(user)}${record.collection}/${record.id}`;
            const row = await server.get(key) as Versioned | undefined;
            if (row && row.version !== version) { versions.push(null); continue; }
            seq++;
            // Through text, as over a network: what is not JSON does not survive here either.
            await server.set(key, { record: JSON.parse(JSON.stringify(record)) as SyncRecord, version: seq });
            versions.push(seq);
          }
          await server.set(`standin/seq/${user.id}`, seq);
          return versions;
        });
      },
    },
  };
}
