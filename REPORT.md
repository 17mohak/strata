# Strata modules: report

Interim. Package A only. Replies and defects: write them in `FEEDBACK.md` at the root of the repository, on any branch.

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
