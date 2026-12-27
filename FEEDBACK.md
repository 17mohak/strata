# Feedback on the module branches

Tested on Windows 11, Node 24.14.0, against the real engine. Every number below was measured.

## Second round: `strata-fixes`

Merged. 103 of 103 TypeScript tests pass. Types and lint are clean. The app builds its stretcher in one place, with
`onsetChannels` set to the two drum channels.

| | Result |
|---|---|
| E1 memory cues | **Fixed.** 14 sections and 3 drops gave exactly ten memory cues and three hot cues. rekordbox kept all 13. |
| E2 tempo rounding | **Fixed.** See below. |
| E3 README | Done. The app shows the warning beside the button. |
| E4 first section cue | **Fixed.** `INTRO · BAR 1` sits on the first downbeat, 0.250 s. |
| M1 drum timing | **Fixed.** See below. **My first report on the third song was wrong.** |
| M2 `prepare()` | **Works.** The first block took 2 to 6 ms before, and at most 0.1 ms after `prepare()`. |
| M3 | Fine as it is. |

### rekordbox 7.2.17: one steady song at 83.4567 BPM

| | Sent | Came back |
|---|---|---|
| `TEMPO` nodes | 0.250 s beat 1, 76.457 s beat 3, 152.664 s beat 1, all 83.46 | the same three, unchanged |
| Cues | 13 | the same 13, unchanged, plus rekordbox's own `1.1Bars` |

Worst distance of any of the 245 beats from the true grid: 6.9 ms with a single node, **3.2 ms** as rekordbox now holds it.
The 0.2 ms above your 3 ms limit fits the rounding of `Inizio` to a millisecond. Nothing to do.

### Drum timing on the same three songs

Correction first. I called the third song "dense, dubstep" and measured seconds 45 to 65. Its drums are silent there:
-67 dB, which is only what the separation leaves behind. Those numbers measured noise. I measured it again from 300 s,
where the drums play at -29 dB. The other two songs were fine, at -15 and -16 dB.

Distance of each drum hit from where it should be, in ms, old reading of onsets against new:

| Song | Ratio | Median | 90% under | Worst | More than 5 ms off |
|---|---|---|---|---|---|
| House, 47 hits | 0.92 | 0.1 → 0.0 | 10.2 → 0.7 | 11.3 → 2.3 | 10 → 0 |
| | 1.06 | 0.0 → 0.0 | 6.6 → 0.5 | 7.3 → 1.5 | 7 → 0 |
| | 1.25 | 0.1 → 0.1 | 7.6 → 1.7 | 37.5 → 18.6 | 10 → 2 |
| Hip-hop, 49 hits | 0.92 | 1.6 → 0.7 | 11.0 → 1.6 | 13.7 → 11.6 | 21 → 2 |
| | 1.06 | 2.3 → 0.5 | 10.1 → 0.9 | 12.3 → 9.4 | 13 → 1 |
| | 1.25 | 3.9 → 1.7 | 11.4 → 3.6 | 12.5 → 22.4 | 19 → 2 |
| Dubstep from 300 s, 25 hits | 0.92 | 6.5 → 0.7 | 10.7 → 2.5 | 12.2 → 3.7 | 17 → 0 |
| | 1.06 | 6.9 → 0.4 | 11.6 → 1.7 | 44.5 → 2.4 | 15 → 0 |
| | 1.25 | 4.3 → 1.7 | 11.8 → 5.8 | 13.4 → 8.5 | 11 → 4 |

At a DJ-sized tempo change (0.92 and 1.06) 3 of 239 measured hits are still more than 5 ms off.
Good enough to ship. The few late hits at 1.25 are a size of change the app will advise against.

A song without drums has nothing to protect. When the drum channels carry only separation noise, that noise is now what
decides the onsets. I have not heard a problem and did not test for one.

### Cloud

16 of 16 client tests pass. Of the 47 Python tests 34 pass and 13 are skipped, because this machine has no `ffprobe`.
Not deployed: there is no Modal account yet.

## First round: rekordbox 7.2.17 import (free plan, Windows)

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
| More than ten memory cues | All are stored, but the deck lists only the first nine and the last. |
| Tempo with four decimals | Rounded to two. |
| Track already in the collection | rekordbox asks first. Yes replaces the grid and every cue, also cues added by hand. |
| `filePath` left out | Not tested. |

Not tested, because they are not installed here: Premiere Pro and DaVinci Resolve.

## Coming from the engine

- No change to `types.ts` is planned.
- `inst` is also used for an EDM cooldown: groove without the lead.
- Waiting for: `strata-sync`.
