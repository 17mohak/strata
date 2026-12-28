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

The site is built from the branch `stem-deck`, folder `frontend`, on Vercel, at strata.mohak.codes.

## 5. Accounts between devices: done, two checks left

Supabase holds the accounts and Resend sends the email from strata@mohak.codes. The email itself is `frontend/emails/sign-in.html`; after
changing it, paste it into both "Confirm sign up" and "Magic link or OTP" in Supabase. Supabase sends at most 30 of these an hour.
The email in the repository now also shows a code to type, which is not in Supabase yet: paste the file there once more.
Left for you: sign in on a second device, and try signing out and deleting the account there.

Only your account may store sound. To give someone else room, run this in Supabase's SQL editor (900000000 is 900 MB; check what your
plan includes first): `insert into public.strata_sound select id, 900000000 from auth.users where email = 'them@example.com';`
The set-up itself is `frontend/supabase/sound.sql`.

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
