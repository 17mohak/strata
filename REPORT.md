# Strata modules: report

Interim: packages A to D. Replies and defects: write them in `FEEDBACK.md` at the root of the repository, on any branch.
The first round of feedback is answered at the end.

One setting is needed: imports end in `.ts`, so `frontend/tsconfig.json` needs `"allowImportingTsExtensions": true`.
With that flag the code passes the repository's own compiler options and ESLint rules.

## A. `frontend/lib/export/`

Beat grids, cues and markers for rekordbox, Premiere Pro and DaVinci Resolve, plus WAV, ZIP and share links.

```
node --test "frontend/lib/export/**/*.test.ts"
```

50 tests, 50 pass, on Node 24.24.0 (Linux).

Checked with other people's software as well:

- rekordbox 7.2.17 imports the XML. That test was done on the owner's side and is written up in `FEEDBACK.md`, for the
  version before the fixes below.
- pyrekordbox 0.5.0 reads the rekordbox XML. Titles, paths and downbeats match.
- OpenTimelineIO 0.18.1 reads the Final Cut XML at all eight rates and finds every section marker on its frame. Its
  drop-frame timecode agrees with this code on 10,000 frames at 29.97 and 59.94.
- Every Final Cut XML file is valid against Apple's published version 5 DTD (xmllint).
- libsndfile and ffprobe read the WAV files, loop cues included. unzip and Python's zipfile verify the ZIP.
- Share link: 682 characters for a steady 242 s song, 2,805 for a deliberately busy one. Both are synthetic.

Never run: any import into Premiere Pro or DaVinci Resolve. `frontend/lib/export/README.md` lists what is documented,
tested and UNVERIFIED for each.

## B. `frontend/lib/mix/`

Lays song B over song A: key relation, tempo match, where the bars meet, where the two songs clash, and a stretcher
that changes tempo without changing pitch.

```
node --test "frontend/lib/mix/**/*.test.ts"
```

37 tests, 37 pass, on Node 24.24.0 (Linux). Measured on synthetic signals:

| Stretcher | Result |
| --- | --- |
| Pitch of a tone, 41 Hz to 4.2 kHz | within 0.32 cents (asked: 3) |
| Clicks, 86 ms and 370 ms apart | each played once, within 0.011 ms (asked: 5 ms) |
| Kicks and snares under a loud bass, chords and voice, `onsetChannels` set | worst 0.5 ms |
| Four stems stretched and summed, against the sum stretched | differ by 1.3e-7 at most |
| Ratio 1 | bit for bit the source |
| Cost, 8 channels, 128 frames, **in Node, not in a browser** | mean 7 to 34 µs over several runs, of 2,902 µs available |

Never done: nobody has listened to it, and it has not run inside an AudioWorklet.

How to use it:

- `planMix(a, b, { bBar })` returns plans, best first. Each has its reasons as data and its own `warp`.
  `timeInA(plan.warp, t)` and `timeInB(plan.warp, t)` convert between the songs. `warp[i].ratio` is the speed for the
  stretcher from that point on. `plan.tempo.percent` is the size of the tempo change. How much is too much is left to
  the app.
- `findClashes(plan, a, b, levelsA, levelsB)` takes one of those plans.
- Create the stretcher with `onsetChannels: [0, 1]` when those are the drums. Feed it the raw stems and apply mutes and
  volumes after it.
- After `seek`, call `prepare(8)` once per block until it returns true, then start. `seek` does not fade. The caller
  hides the jump.

Decisions:

- A candidate's score is a weighted mean: landing on a section start 3, section edges that meet 4, bars in the same kind
  of section 2, length of the overlap 1. These weights are a judgement, not a measurement.
- A plan does not look at clashes. Run `findClashes` on each plan to rank by them.
- 9B counts as "far" from 8A, because the contract has four relations. `sharedNotes` shows that it is mild: 6 of 7.
- A steady grid is read as one straight line, so rounded beat times do not make the speed flutter.

## C. `cloud/` and `frontend/lib/cloud/`

Splits a song on a rented GPU for devices that cannot do it themselves. **Never run on Modal.** `cloud/README.md` has the
owner's steps and the five assumptions that only a real run can settle.

```
python -m pip install fastapi==0.169.0 httpx
python -m unittest discover -s cloud/tests -t .
node --test "frontend/lib/cloud/**/*.test.ts"
```

47 Python tests pass on 3.12 and 3.13 with ffmpeg, Modal replaced by a stand-in. 16 client tests pass on Node 24.24.0.

Also checked, by hand:

- The client against the Python service under uvicorn on one machine, with a copy of the song in place of HTDemucs:
  split, refusals, cancel, hourly limit. Nothing was left on disk.
- `separate()` with demucs 4.1.0 on a CPU, using a small untrained HTDemucs. The real weights could not be fetched here.
- The modal 1.7.1 client accepts the definitions in `app.py`, without an account.

Never run: the browser upload path (XMLHttpRequest) was tested with a stand-in, not in a browser.

How to use it: `new CloudSplitter({ url })`, then `state()` for a state with its text, and
`split(file, { signal, onProgress })` for four FLAC blobs and a `gain`. It throws only `CloudError`, whose message is
ready to show.

Decisions:

- The client picks the job ID, so a repeated request cannot start or charge a second job.
- A job reserves 720 s (about $0.14) and is charged for what it used. A job that dies is charged in full.
- If Modal restarts a job, it gives up. The money reserved covers one run.
- The ledger has to be opened once by hand. One that vanished must not come back empty by itself.
- All four stems are turned down together if one would clip, so they still add up to the song. `gain` says by how much.

## D. `frontend/lib/sync/`

Accounts, and sync of analyses, corrections, cues and the crate. Signed out, everything works on the device.
**Never run against Supabase.** `frontend/lib/sync/README.md` has the set-up steps.

```
node --test "frontend/lib/sync/**/*.test.ts"
```

38 tests, 38 pass, on Node 24.24.0. Merging is tested as commutative, associative and idempotent on 20,000 random
triples. Three devices with wrong clocks, lost connections and restarts end up equal, and no field that one device wrote
is lost.

Also checked, by hand:

- `supabase.sql` on a plain Postgres 16: all 22 checks in `test/supabase.check.sql` pass. Supabase's own parts, the
  users table and `auth.uid()`, are imitated there.
- Three devices through the real adapter and that database, with a small stand-in for Supabase's HTTP side that dropped
  15% of the answers. All agreed, nothing was lost.

Decisions:

- A deletion wins over an edit that did not know of it. Putting the record again brings it back.
- Signing out sends what is waiting, then clears the account's data from the device. Deleting the account clears it too.
- A record may hold 512 KB. Ten minutes of analysis at 200 BPM with a chord on every beat is 150 KB. `analysis.relief`
  is binary and is refused, so leave it out.
- The app supplies the storage over IndexedDB, as a `KeyValue`.
- The link in the email needs a changed template, and visitors get no email without your own SMTP server.

## Feedback of 27 December, answered

| | Done |
| --- | --- |
| E1 | At most ten memory cues, in the suggested order. `memoryCues(analysis)` returns them, so the app can show what is sent. This departs from "every section becomes a memory cue". |
| E2 | Tempos in hundredths of a BPM. A steady grid that falls between two of them gets a new `TEMPO` before the error passes 3 ms: three for 83.4567 BPM over 60 bars. This departs from "one `TEMPO` node when steady". **Not imported into rekordbox yet.** |
| E3 | In the export README. |
| E4 | Section cues sit at `barTime(grid, section.bar)`, in all three formats. |
| M1 | Confirmed on a synthetic dense mix: read from the sum, the median error was 2 to 4.5 ms. With `onsetChannels: [0, 1]` it is 0.1 ms or less. Quiet hits under a ringing crash can still be up to 20 ms off. **Please measure again on the three songs.** |
| M2 | Confirmed: the first block after `seek` reads 75 blocks at once. `prepare()` moves that out of the way. |
| M3 | No new flag. `plan.tempo.percent` holds the number. |
