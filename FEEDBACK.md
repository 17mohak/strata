# Feedback on the module branches

Tested on Windows 11, Node 24.14.0, against the real engine. Every number below was measured.

| Branch | Merged | Tests | Types and lint | Verdict |
|---|---|---|---|---|
| `strata-export` | yes | 45 of 45 | clean | Works in rekordbox 7. Two changes wanted (E1, E2). |
| `strata-mix` | yes | 34 of 34 | clean | Works on real songs. One change wanted (M1). |

No type mismatches. `allowImportingTsExtensions` is set.

## rekordbox 7.2.17 import (free plan, Windows)

Four real 44.1 kHz WAV files imported from the XML playlist, then exported again by rekordbox and compared.

| Check | Result |
|---|---|
| File is read, playlist appears | Pass. `STRATA` under Playlists, all tracks listed. |
| `Location` with spaces, `%`, `#`, `&` and Japanese | Pass. The track loads on a deck. |
| Title `AC/DC & "Friends" <live> 日本語` | Pass, shown exactly. |
| Hot cues: slot, name, position | Pass. A, B, C in the order sent. Names keep the `·`. |
| Cue positions | Pass. Every cue came back within 0.5 ms. |
| Steady grid | Pass. rekordbox analyses new tracks on import and still keeps the imported grid. |
| Loose grid, 17 `TEMPO` nodes | Pass. 21 nodes came back: rekordbox adds some. I compared the first four and last two by eye, not all of them. |
| More than ten memory cues | **Partly.** See E1. |
| Tempo with four decimals | **Rounded.** See E2. |
| Track already in the collection | See E3. |
| `filePath` left out | Not tested. |

### E1. Only ten memory cues are visible on the deck

14 sections were sent. All 14 are stored, and all 14 come back in rekordbox's own export. The deck lists only ten: the
first nine by time, and the last one. Bars 37 to 49 silently disappear for the DJ.

Wanted: send at most ten, chosen by use and not by position. Suggested order: drops, breakdowns, builds, vocal entries,
then the rest. A section on the same bar as a hot cue is already covered and can go first.

### E2. Tempo is kept to two decimals

`83.4567` came back as `83.46`, from the single `TEMPO` node of a steady grid. That is 7 ms of drift over 173 s.
Because extra nodes are accepted, a steady grid could be anchored again whenever the rounding error passes about 3 ms.
Compute the drift from the rounded value that rekordbox will use.

### E3. Importing a track again replaces everything

rekordbox asks: "This track already exists in the current collection. Do you want to load information in the tag of the
library being imported?" After Yes, the grid and every cue were replaced, including one that did not come from Strata.
So a corrected export does arrive, but cues a DJ added by hand are lost. Please say this in the README. The app will warn.

### E4. The first section cue can sit before the first downbeat

`sectionCues` uses `section.start`. The engine starts the first section at 0.000 s while bar 1 begins at the first
downbeat (0.028 s in one test, 1.098 s in another), so the cue named `BAR 1` is early. Please place section cues at the
bar's own time, `barTime(grid, section.bar)`.

### For information

- rekordbox may add a hot cue of its own, `1.1Bars`, in the first free slot when it analyses a track. That is a user
  setting. A track without drops or vocals gets it in slot A.
- Not tested, because they are not installed here: Premiere Pro and DaVinci Resolve.

## Mix, on real music

### M1. Drum hits land later or earlier than asked in dense songs

Three separated songs, 20 s each. Each drum hit was located in the stretched drums by correlation.

| Song | Ratio | Median error | 90% under | Worst |
|---|---|---|---|---|
| Sparse, house | 0.92 / 1.06 / 1.25 | 0.1 / 0.0 / 0.1 ms | 10.2 / 6.6 / 7.6 ms | 11.3 / 7.3 / 37.5 ms |
| Hip-hop | 0.92 / 1.06 / 1.25 | 1.6 / 2.3 / 3.9 ms | 11.0 / 10.1 / 11.4 ms | 13.7 / 12.3 / 12.5 ms |
| Dense, dubstep | 0.92 / 1.06 / 1.25 | 5.8 / 6.3 / 5.4 ms | 12.4 / 11.6 / 13.2 ms | 14.4 / 42.1 / 43.3 ms |

The target was 5 ms. Likely cause, not proven: onsets are detected in the sum of all channels, so under a loud bass and
vocal many drum hits never stand out and go unprotected. The drums are available on their own. Please let the caller name
the channels that onsets are read from, for example `onsetChannels: [0, 1]`, and keep the shared splice points.

At 1.25, 1 of 47, 1 of 49 and 13 of 115 hits were too altered to match at all (correlation under 0.8).

### M2. First blocks are expensive

Mean cost on 8 real channels was 13 to 20 µs per block, in Node. The worst single block was 0.5 to 4.5 ms, against a
budget of 2.9 ms. I did not check which block it was. If it is the first after `seek`, a `prepare()` that can run before
the sound starts would avoid a gap.

### M3. `planMix` and `findClashes`

Three real pairs. Downbeats met exactly where counting is 1 to 1, `timeInA` and `timeInB` round-trip without error, and
planning took 1 to 3 ms. Severities were 0.05 to 0.52, as the report predicted.

One wish: a flag on the plan when the tempo change is too large to sound natural. One pair needed 37.5% and nothing says so.

## Coming from the engine

- No change to `types.ts` is planned.
- `inst` is also used for an EDM cooldown: groove without the lead.
