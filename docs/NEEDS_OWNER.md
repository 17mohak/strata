# Things only you can do

Nothing here blocks trying the app. Each item says what works without it.

## 1. Your 20 songs (the accuracy gate)

Public benchmarks are scored without you. Your own gate needs your ears.

1. Drop a song on the deck and let it split.
2. Open the drawer, press TUNE. Correct the beat grid, key, sections and drops.
3. Listen once through, then press SAVE LABELS.
4. After 20 songs: `engine\.venv\Scripts\python.exe engine\bench\owner.py <folder with the files>`

It prints your songs, the pass marks from the brief, and pass or below for each. Songs from your own rekordbox collection are
the best choice.

## 2. The opening song's licence

You chose *Running Free*. Its page on the Free Music Archive says **CC BY-NC 4.0** today, although the older dataset said CC BY. That is
fine for a free portfolio piece and not for anything commercial. The other four demos are CC BY 4.0, checked on their pages on
27 December 2026. To swap songs, change `frontend/public/demos/demos.json`.

## 3. Where the model files live

Done on 28 December 2026: they are at https://huggingface.co/m0hak/strata-models, and the variable `NEXT_PUBLIC_MODEL_BASE` on Vercel points there.

## 4. Deploying

The site is built from the branch `main`, folder `frontend`, on Vercel, at strata.mohak.codes.

## 5. Accounts between devices: done, two checks left

Supabase holds the accounts and Resend sends the email from strata@mohak.codes. The email itself is `frontend/emails/sign-in.html`; after
changing it, paste it into both "Confirm sign up" and "Magic link or OTP" in Supabase. Supabase sends at most 30 of these an hour.
The email also shows an 8 digit code to type, for phones. Both templates in Supabase have it since 28 December 2026.
Left for you: sign in on a second device, and try signing out and deleting the account there.

Only your account may store sound. To give someone else room, run this in Supabase's SQL editor (900000000 is 900 MB; check what your
plan includes first): `insert into public.strata_sound select id, 900000000 from auth.users where email = 'them@example.com';`
The set-up itself is `frontend/supabase/sound.sql`.

## 5b. Google sign-in and Drive: three places, about ten minutes

Built on the branch `google-drive`. Until these are done the site looks as before. Use a device you trust, and put the secret straight from
Google into Vercel, never into a chat or this repository.

1. **Google Cloud**, project Strata (`strata-519210`):
   - APIs & Services, Library: turn on **Google Drive API**.
   - Google Auth Platform, Data Access: add the scopes `openid`, `.../auth/userinfo.email` and `.../auth/drive.file`. All three are
     non-sensitive, so no further check by Google.
   - Google Auth Platform, Clients: create a client of the type **Web application** with the authorized redirect URI
     `https://strata.mohak.codes/google/return`. Keep the page with the client ID and the secret open. Google shows the secret only once.
2. **Supabase**, Authentication, Sign In / Providers, **Google**: switch it on and paste the client ID. Leave "Skip nonce checks" off. Strata never
   uses the secret there; if the form insists on one, paste the same.
3. **Vercel**, project strata, Settings, Environment Variables, for **Production** only: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, the second marked
   as sensitive. The ID ends in `.apps.googleusercontent.com`. With the two swapped the Google button stays off and the build log says so. They count from
   the next deployment on.

Then try it: Continue with Google on the computer, add a song, sign in on the phone and play it there. If your Strata account has another address than
your Google account, sign in by email first and press TURN ON DRIVE, or you get a second, empty account.

The songs that are in Supabase are copied to your Drive by themselves. They also stay in Supabase until you say otherwise.

## 6. Cloud splitting: a Modal account

Until then people without WebGPU split on their processor, which takes minutes. The steps are in `cloud/README.md`. Then set
`NEXT_PUBLIC_STRATA_CLOUD_URL`.

## 7. Two imports nobody could test here

Premiere Pro and DaVinci Resolve are not installed on this computer. Import one file into each and see whether the markers land on the drops.

## 8. The separation model's licence

Meta released the HTDemucs weights for personal and research use. A free portfolio piece fits that. If Strata ever charges money, the
model has to change.

## 9. Tidying up

- `engine\work` holds datasets and caches. Everything in it can be made again, and it can be deleted once you do not need the benchmarks.

## 10. Serato, yes or no

You asked how it looks. It is not in the brief and nothing is built. Serato has no official format, so it would mean copies of your audio
files with its reverse-engineered tags in them. Say yes and it can be added as its own small part.
