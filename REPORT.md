# Strata modules: report

Interim: packages A and B. Replies and defects: write them in `FEEDBACK.md` at the root of the repository, on any branch.

One setting is needed: imports end in `.ts`, so `frontend/tsconfig.json` needs `"allowImportingTsExtensions": true`.
With that flag the code passes the repository's own compiler options and ESLint rules.

## A. `frontend/lib/export/`

Beat grids, cues and markers for rekordbox, Premiere Pro and DaVinci Resolve, plus WAV, ZIP and share links.

```
node --test "frontend/lib/export/**/*.test.ts"
```

45 tests, 45 pass, on Node 24.24.0 (Linux).

Checked with other people's software as well:

- pyrekordbox 0.5.0 reads the rekordbox XML. Titles, paths and downbeats match.
- OpenTimelineIO 0.18.1 reads the Final Cut XML at all eight rates and finds every marker on its frame. Its drop-frame
  timecode agrees with this code on 10,000 frames at 29.97 and 59.94.
- Every Final Cut XML file is valid against Apple's published version 5 DTD (xmllint).
- libsndfile and ffprobe read the WAV files, loop cues included. unzip and Python's zipfile verify the ZIP.
- Share link: 682 characters for a steady 242 s song, 2,805 for a deliberately busy one (512 jittered beats, 255 chords
  that never repeat). Both are synthetic.

Never run: any import into rekordbox, Premiere Pro or DaVinci Resolve. `frontend/lib/export/README.md` lists what is
documented and what is UNVERIFIED for each.

Check first in rekordbox 7:

1. A track that is not in the collection yet. Existing tracks may keep their old cues and grid.
2. `filePath` set to the real path. Without it rekordbox lists a track it cannot open.
3. A song with more than ten sections. The manual gives ten memory cues per track.
4. The tempo of a song that is not at a whole BPM. `Bpm` has up to four decimals, and rekordbox may keep only two.

## B. `frontend/lib/mix/`

Lays song B over song A: key relation, tempo match, where the bars meet, where the two songs clash, and a stretcher
that changes tempo without changing pitch.

```
node --test "frontend/lib/mix/**/*.test.ts"
```

34 tests, 34 pass, on Node 24.24.0 (Linux). Measured on synthetic signals, at ratios from 0.5 to 2:

| Stretcher | Result |
| --- | --- |
| Pitch of a tone, 41 Hz to 4.2 kHz | within 0.32 cents (asked: 3) |
| Clicks, 86 ms and 370 ms apart | each played once, within 0.011 ms (asked: 5 ms) |
| Four stems stretched and summed, against the sum stretched | differ by 1.3e-7 at most |
| Ratio 1 | bit for bit the source |
| Cost, 8 channels, 128 frames, **in Node, not in a browser** | mean 7 to 19 µs, 99% under 100 µs, of 2,902 µs available |

Never done: nobody has listened to it, and it has not run inside an AudioWorklet or on real music.

How to use it:

- `planMix(a, b, { bBar })` returns plans, best first. Each has its reasons as data and its own `warp`.
  `timeInA(plan.warp, t)` and `timeInB(plan.warp, t)` convert between the songs. `warp[i].ratio` is the speed for the
  stretcher from that point on. Two steady songs have one point.
- `findClashes(plan, a, b, levelsA, levelsB)` takes one of those plans.
- Feed `StemStretcher.source` the raw stems and apply mutes and volumes after it. It decides its cuts from the sum of
  what it reads, so a muted input would move them.
- `seek` does not fade. The caller hides the jump.

Decisions:

- A candidate's score is a weighted mean: landing on a section start 3, section edges that meet 4, bars in the same kind
  of section 2, length of the overlap 1. These weights are a judgement, not a measurement.
- A plan does not look at clashes. Run `findClashes` on each plan to rank by them.
- Severity is the quieter clashing part against the louder of the two full mixes, as amplitude. Real vocals sit well
  below the mix, so expect values around 0.2 to 0.6 and not 1. (Inferred from the formula, not measured on songs.)
- 9B counts as "far" from 8A, because the contract has four relations. `sharedNotes` shows that it is mild: 6 of 7.
- A steady grid is read as one straight line, so rounded beat times do not make the speed flutter.
