# Google sign-in and songs in the person's own Drive

| | |
|---|---|
| `lib/google/server.ts` | the round trip to Google and the key to someone's Drive, on the server. Routes: `app/google/*` |
| `lib/google/seal.ts` | cookies that only the server can read |
| `lib/drive/client.ts` | Google Drive over plain fetch: folders, tags, uploads that go on after a break, the bin |
| `lib/drive/keeper.ts` | keeps the crate and the Drive in step. Knows nothing about the browser, so it is tested without one |
| `lib/state/google.ts`, `lib/state/drive.ts` | the two wired to this browser |
| `lib/state/layers.ts` | one function that gets a song's four layers by id, from this device, the Drive or the account |

Nothing about Google is shown until `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set when the site is built. The steps are in
[NEEDS_OWNER.md](../../../docs/NEEDS_OWNER.md).

## Signing in

`/google/start` sends the page to Google, `/google/return` swaps the code for tokens, and the page collects the ID token once from
`/google/claim` and shows it to Supabase, which opens the account. Supabase puts someone who signed in by email with the same address before into
the same account. The key that lasts stays in a cookie that no script can read, encrypted with a key made from the client secret. The page gets passes for
an hour from `/google/token`. A new client secret therefore means that everyone turns Drive on once more.

If Drive was left unticked, or someone signs in by email, the account panel offers TURN ON DRIVE.

## Files

Strata / one folder per song / the split song (`.strata`, the parcel of `lib/state/parcel.ts`) and the file it was made from. Each carries a tag
with the song's id, so renaming and moving do no harm. After sending, Drive's own SHA-256 is compared with the file's.

- **On its way:** the original waits in the browser's private storage under `originals/` until it is in the Drive.
- **Removed in Strata:** both files go to Drive's bin. The folder stays, since something of the person's own may lie in it that Strata cannot see.
- **Gone from Drive:** the crate says so and Strata does not put it back by itself. Adding the song again, or TURN ON DRIVE, does.
- **From before:** what lies in the account's storage (`lib/state/sound.ts`) is copied over and never removed there. Its original
  follows when the same file is dropped again, without splitting.
- **Several people on one browser:** the Drive in the cookie is only used for the account it was connected with.

## What was checked, and what was not

Tests run against a pretend Google that follows Google's documents, and the built app was rehearsed in Chromium with it, computer and phone. Google's servers
were only asked whether they take uploads and downloads from web pages, which they do. **Nothing has run with a real key yet.** Left to see for real: the
consent screen, an upload, Safari on an iPhone, Strata opened from an iPhone's home screen, and that an existing email account is joined and not doubled.
