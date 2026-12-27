# Sync

Keeps analyses, corrections, cues and the crate on the device, and in step between devices when someone is signed in.
Audio and stems never leave the device. No dependencies.

```
node --test "frontend/lib/sync/**/*.test.ts"
```

**Status: never run against Supabase.** The merging, the queue and the SQL are tested. What Supabase really answers is not.

## In the app

```ts
const { auth, store } = createSupabase({ url, key, session: storage });   // or createStandIn({ session: storage })
const engine = new SyncEngine({ storage, auth, store });
await engine.open(location.href);                    // then remove token_hash from the address bar
engine.onStatus((s) => show(s.text));                // "Synced."  "Sync does not answer. 2 changes waiting."
engine.onChange((records) => redraw(records));       // another device changed something

await engine.put("cues", id, { song, bar: 32, name: "DROP 1" });
```

- `storage` is a `KeyValue`: `get`, `set`, `delete` and `keys(prefix)`. The app supplies it over IndexedDB.
- `put` changes only the fields it is given. Keep things that change apart in separate fields, because the later writer
  wins per field.
- Leave `analysis.relief` out. It is binary drawing data, and `put` refuses anything binary.
- Call `engine.sync()` when the page gets the focus and when the connection returns. After a change it runs by itself.
- With several tabs open, pass `lock: (work) => navigator.locks.request("strata-sync", work)` to the engine, and one
  named `"strata-session"` to `createSupabase`. UNVERIFIED in a browser.
- `engine.isStandIn` is true with the stand-in. Then say so on screen. No email is sent: `auth.lastLink` holds the link.

## How it works

Every field carries a stamp from a [hybrid logical clock][hlc]. Merging takes the later stamp, so the order in which
devices meet does not matter. A deletion is a stamp too, and it wins over an edit that did not know of it. Putting the
record again brings it back.

The server numbers every change of a user. A device remembers the last number it has seen and asks for what came after.
A push says which version it is based on. If another device was faster, the push is turned down, merged and sent again.

Each account has its own space on the device. Signing in moves what was made signed out into the account. Signing out
sends what is waiting and then clears the account's data from the device. What could not be sent stays there, hidden,
until the same account signs in again.

## Set up Supabase

1. Make a project at supabase.com. The [free plan][pricing] has 500 MB and pauses a project after a week without use.
2. Open the SQL editor, paste `supabase.sql`, run it once.
3. In the authentication settings, set the Site URL to the address of the app, without a slash at the end.
4. On the Email Templates page, replace the link in both **Confirm sign up** and **Magic link or OTP** with
   `<a href="{{ .SiteURL }}/?token_hash={{ .TokenHash }}&type=email">Sign in</a>`. With the standard link the app opens
   but nobody is signed in. [Why][templates]: mail scanners open links and would use the standard one up.
5. Add your own SMTP server. Supabase's own mail service [delivers only to members of your team][smtp], two messages an
   hour.
6. Give the app the project URL and the publishable key. The secret key must never be in the app.

Then check with two browsers: sign in on both, make a cue on one, see it on the other, delete the account. After that
the tables `strata_records` and `strata_heads` must hold nothing of it.

The SQL can be checked without Supabase, on an empty database of a throw-away Postgres server:

```
psql -v ON_ERROR_STOP=1 -f frontend/lib/sync/test/supabase.check.sql
```

[hlc]: https://cse.buffalo.edu/tech-reports/2014-04.pdf
[pricing]: https://supabase.com/pricing
[templates]: https://supabase.com/docs/guides/auth/auth-email-templates
[smtp]: https://supabase.com/docs/guides/auth/auth-smtp
