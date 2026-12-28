# Feedback on the module branches

Tested on Windows 11, Node 24.14.0, against the real engine. Every number below was measured.

## Third round: `strata-final`

Merged. All 142 TypeScript tests pass, types and lint are clean. Python: 46 of 47 pass, none skipped, now that `ffprobe`
is here. The one failure is in the test, see F3.

**The owner has listened**, to four songs at 0.92 and 1.06, drums and voice alone, each after its original:

- Drums: clean. The double hits of F1 did not stand out to them, so F1 can wait.
- Voice: "needs some work". **F2 comes first.**
- They then heard the voice of the same songs without any stretching. 097037 and 131965 are near perfect there, so what
  needs work in those two comes from the stretching. 064334 already sounds odd before it.
- The passage of 093518 has no singing. The splitter took a saxophone for a voice. Its row counts as an instrument, not a
  singer.

Everything else below is measured, not heard.

Method: 20 s from each of four real songs with drums and singing, split by the real engine. All eight channels go through the
deck's stretcher together, then one layer is judged alone. Two pairs of extra channels carry the reading position and its
negative. They cancel in the sum, so they decide nothing, and they show every cut exactly.

| | | Result |
|---|---|---|
| F1 | Drums alone, 0.92 | **14 of 330 hits are played twice**, 10 to 26 ms apart. The first pass sounds for 5 to 13 ms, 3 to 17 dB under the hit. That is a flam. |
| | Drums alone, 1.06 | No hit is played twice. |
| | Both | No hit is skipped. |
| F2 | Voice alone | 145 of 2,263 cuts during singing lose more than 6 dB in the middle of the handover, the worst 15 dB. About one a second. |
| | | Pitch stays within 10 cents in the median and 20 to 40 cents at 95%. Rubber Band on the voice alone: 20 to 70. |
| F3 | `cloud/tests/test_audio.py` | Fails on Windows only. |

### F1. Hits played twice at 0.92

Not the onsets you find: those are played once. I think these are hits the detector misses, and a cut then jumps back over
them. To reproduce, `seek` to the start and run at 0.92 with `onsetChannels: [0, 1]`. Times are seconds in the song. The
songs are in the Free Music Archive under these numbers, all CC BY.

| Song | Start | Hits played twice |
|---|---|---|
| 064334, Pierlo, Everybody Dance | 67 | 74.10, 74.46, 75.38, 77.43, 77.54, 78.57 |
| 093518, Moon Veil, Mantilla | 343 | 345.87, 347.58, 357.90, 359.72, 361.45 |
| 131965, Michett, Running Free | 32 | 33.16, 42.87 |
| 097037, Wordsmith, Stronger Living | 181 | 192.82 |

A cheap guard: before a jump back, compare the energy of the drum channels in the stretch that would be heard again. If it
rises there, cut elsewhere or wait.

Smaller, and it depends on where a hit is said to start (I take 25% of its peak): in 111 of 660 hits a handover still
runs more than 3 ms into the hit.

### F2. More cuts than the tempo needs

| Song | Ratio | Cuts per second | Jumps back, forward, per second | Distance jumped, ms per second | Needed |
|---|---|---|---|---|---|
| 064334 | 0.92 | 19.0 | 12.2, 6.8 | 285 | 80 |
| | 1.06 | 16.2 | 2.9, 13.3 | 122 | 60 |
| 097037 | 0.92 | 10.8 | 7.5, 3.3 | 161 | 80 |
| | 1.06 | 9.0 | 1.7, 7.3 | 99 | 60 |
| 131965 | 0.92 | 15.9 | 9.9, 6.0 | 242 | 80 |
| | 1.06 | 12.8 | 2.1, 10.8 | 118 | 60 |
| 093518 | 0.92 | 17.5 | 11.2, 6.3 | 265 | 80 |
| | 1.06 | 14.9 | 2.7, 12.2 | 157 | 60 |

At 0.92 the reading position goes two to four times as far as it has to. It jumps back by about 17 ms and then forward by
about 13 ms to meet the next onset. Each of those is a chance for a dip in the voice. Going back only as far as the next
onset allows would save most of the forward jumps.

Sharing the cuts between the layers is not the main cause of the dips. Fed the voice and nothing else, the stretcher still
loses more than 6 dB in 94 of 2,185 cuts.

For scale, the mean difference to the original spectrum, once time is mapped back: 1.2 to 1.7 dB on the voice and 1.0 to
1.4 dB on the drums. ffmpeg's `atempo` gives 0.9 to 1.2 and 1.0 to 2.1, Rubber Band 1.9 to 3.2 and 1.8 to 2.8. That is a
distance, not a verdict on the sound.

None of this stops the app from using it. The preview is of two full songs, where a dip in one layer is mostly covered.

### F3. One test cannot pass on Windows

`test_accepts_songs_whatever_they_are_called`, line 33: `Path.rename` refuses to replace an existing file there, so the
second format fails with `FileExistsError`. `Path.replace` does the same on every system. The service itself is not affected.

### Sync in the app

Wired to the crate with the stand-in, and run through in a clean Chrome: asking for a link, opening it, the status line, the
crate list, signing out, deleting the account after a second press. When someone signs out, songs whose sound is on the device
stay, entries that only came from the account go. Not tested: two tabs, two devices.

### Sync with the real Supabase

- `supabase.sql` applied without changes. 15 of 15 access checks passed. The email link and the first sync work on the live site.
- **F4. Records made under the stand-in never reach a real account.** They sit in the stand-in user's space, and `open` only takes
  along the signed-out space, so the app said "Synced." with songs in the crate and nothing on the server. Handled outside the
  module, in `lib/state/movein.ts`: it files them as signed out before the engine starts.
- **F5. A tab that waits for the link does not notice the sign-in in another tab.** Handled in `lib/state/account.ts`: it calls
  `open` again when the tab comes back into view. Tested only by type check, not in a browser.
- After deleting an account the songs that stay are filed as signed out again, so a new account takes them. Not tested yet.

### Cloud in the app

The app asks before it uploads anything. The real service ran on one computer, with a dictionary in place of Modal's store and
the real HTDemucs behind it: upload from a real browser, progress, four layers back, nothing left on disk. An address without
the right origin got 403.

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
- Waiting for: nothing. `strata-final` is the last branch I know of.
