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

Four files, 160 MB, are too large for GitHub's normal storage, and most free hosts limit file size to 25 or 100 MB. The largest is 108 MB.
Hugging Face hosts files like these for free. Put them there and set `NEXT_PUBLIC_MODEL_BASE` to the folder's address. The host must
allow cross-origin requests; Hugging Face does.

## 4. Deploying, and which branch to push

Nothing was pushed except `FEEDBACK.md`. The work is on `stem-deck`. **Push that branch only.** The old local branches `main` and
`rebuild/stem-deck` still contain AI co-author lines in their history.

## 5. Accounts between devices: a Supabase project

Until then accounts run on a stand-in inside the browser, and the app says so. The steps are in `frontend/lib/sync/README.md`. Then set
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_KEY` (the publishable key, never the secret one).

## 6. Cloud splitting: a Modal account

Until then people without WebGPU split on their processor, which takes minutes. The steps are in `cloud/README.md`. Then set
`NEXT_PUBLIC_STRATA_CLOUD_URL`.

## 7. Two imports nobody could test here

Premiere Pro and DaVinci Resolve are not installed on this computer. Import one file into each and see whether the markers land on the drops.

## 8. The separation model's licence

Meta released the HTDemucs weights for personal and research use. A free portfolio piece fits that. If Strata ever charges money, the
model has to change.

## 9. Tidying up

- `C:\Users\MOHAK\rekordbox-backup-2026-12-27` is a copy of your rekordbox library from before the import tests. Your library is back as it
  was. Delete the copy when you are satisfied.
- `engine\work` holds datasets and caches. Everything in it can be made again, and it can be deleted once you do not need the benchmarks.

## 10. Serato, yes or no

You asked how it looks. It is not in the brief and nothing is built. Serato has no official format, so it would mean copies of your audio
files with its reverse-engineered tags in them. Say yes and it can be added as its own small part.
