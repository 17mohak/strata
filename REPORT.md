# Strata modules: report

Replies and defects: write them in `FEEDBACK.md`, on the branch `feedback`. Each package has a README with how to use it,
what was measured, and its choices. This report has what does not belong there.

## Packages and tests

- `frontend/lib/export`: beat grids, cues and markers for rekordbox, Premiere Pro and Resolve. WAV, ZIP, share links.
- `frontend/lib/mix`: lays one song over another. Keys, tempo, bars, clashes, time stretching.
- `cloud` and `frontend/lib/cloud`: splits a song on a rented GPU, with a spending guard, and the client for it.
- `frontend/lib/sync`: accounts and sync. Signed out, everything stays on the device.

Run on 27 December 2026 from a clean unpack of the archive, with the contract's `types.ts` added by hand. Node 24.24.0,
Python 3.13 and 3.12 with ffmpeg, Linux.

```
node --test "frontend/lib/export/**/*.test.ts"           tests 50  pass 50  fail 0
node --test "frontend/lib/mix/**/*.test.ts"              tests 38  pass 38  fail 0
node --test "frontend/lib/cloud/**/*.test.ts"            tests 16  pass 16  fail 0
node --test "frontend/lib/sync/**/*.test.ts"             tests 38  pass 38  fail 0
python -m pip install fastapi==0.169.0 httpx
python -m unittest discover -s cloud/tests -t .          Ran 47 tests  OK
```

Asked for in the brief: the stretcher costs a mean of 7 to 34 µs per block of 128 frames with 8 channels, **in Node, not
in a browser**. A share link has 682 characters for a steady 242 s song and 2,805 for a busy one, both synthetic.

Also checked by hand: pyrekordbox, OpenTimelineIO, libsndfile, ffprobe, unzip and Apple's DTD accept the exported files.
The cloud client ran against the Python service on one machine, with a copy of the song in place of HTDemucs. `separate()`
ran on a CPU with an untrained HTDemucs, as the real weights could not be fetched. `supabase.sql` passed its 22 checks on
a plain Postgres 16.

## Never run, or UNVERIFIED

| What | How to check |
| --- | --- |
| Import into Premiere Pro: markers, and whether it finds `C:/…` | Import the `.xml`. The markers are on the sequence it creates |
| Import into DaVinci Resolve, above all drop frame at 59.94 | Timelines > Import > Timeline Markers from EDL, with the same rate and start timecode |
| rekordbox when `filePath` is missing. The rest was tested on 7.2.17 by the owner's side | Export one song without it |
| WAV label encoding, network paths in `Location` | Open a WAV with a Japanese cue name. Export a song from a network drive |
| How the stretcher sounds. Its timing was measured on three real songs, but no listening test is on record | Listen at 0.92 and 1.06, drums and voice alone |
| **Anything on Modal**: start-up, speed, memory, upload time, cost | `cloud/README.md`, steps 1 to 7, then its table of five assumptions |
| Upload progress in a real browser. Tested with a stand-in for `XMLHttpRequest` | Upload 60 MB on a slow line, cancel once |
| **Anything on Supabase**: the emails, the answers, the right to delete a user | `frontend/lib/sync/README.md`, set-up, then the check with two browsers |
| Several tabs at once with `navigator.locks` | Two tabs, one account, edit in both |

## Decisions the brief did not cover, or where this departs from it

- **Ten memory cues at most**, not one per section. rekordbox stores more, but a deck shows ten.
- **More than one `TEMPO` on some steady songs.** rekordbox keeps two decimals, so 83.4567 BPM drifts away. Tested by the
  owner's side: the worst of 245 beats is 3.2 ms off.
- **Splice points come from the drums when the app names them**, not from the sum. In a dense mix the sum is late.
- **Each cloud job has its ID from the client**, so a repeated request cannot start or charge a second job. A job that
  dies is charged in full. The ledger has to be opened once by hand, so one that vanished cannot come back empty.
- **A deletion wins over an edit that did not know of it.** Signing out clears the account's data from the device.
- **Feedback:** every point of both rounds is dealt with. New since then: noise in the drum channels of a song without
  drums no longer decides the cuts, as the second round had warned.

## What was awkward in the contract

- Imports end in `.ts`, so `frontend/tsconfig.json` needs `"allowImportingTsExtensions": true`.
- `Analysis.relief` holds typed arrays, so an `Analysis` is not plain JSON. It has to come off before sync and share
  links. A type of its own for the part that is stored, `Omit<Analysis, "relief">`, would say so.
- A section has both `start` and `bar`, and they can disagree: the first one may start before the first downbeat. The
  exports go by `bar`. The contract could say which one leads.
- `StemStretcher` had no way to say which channels are the drums. `onsetChannels` and `prepare()` were added.
- Four key relations put 9B, which shares six of seven notes with 8A, in the same class as a real clash.

---

# Appendix: demo songs

Eight, not twelve. **Chosen by reading, not by listening, and no page describes a drop.** Read on 27 December 2026.

All are on ccMixter. Each song's page says "Licensed under Creative Commons Attribution (3.0)" and links
[CC BY 3.0](http://creativecommons.org/licenses/by/3.0/). The sources a page lists are on ccMixter under
the same licence. The vocal of Hot Core was itself written over a loop and a sample by others, which were not followed up.

**A listener or a tag hints at a build**

| Song | Length, BPM | Voice | Build or drop | File |
| --- | --- | --- | --- | --- |
| [Let's Sing](https://ccmixter.org/files/SackJo22/38362), SackJo22 | 3:18, 125 | Lyrics on the page. The artist: "It was fun to sing!" | A review names a "spoken word breakdown", another a "techno assault" | [mp3](<https://ccmixter.org/content/SackJo22/SackJo22_-_Let_s_Sing_(ft._George_Ellinas_with_Snowflake).mp3>) |
| [The Weekend](https://ccmixter.org/files/AlexBeroza/37551), Alex | 3:55, 130 | Tag `male_vocals`, reviews of the autotune. Sung or rapped is not stated | The singer likes how the autotune leads into the chorus. A review: trance, "just for summer clubs" | [mp3](<https://ccmixter.org/content/AlexBeroza/AlexBeroza_-_The_Weekend.mp3>) |
| [Hot Core (down below)](https://ccmixter.org/files/L4M/30649), l4m | 4:51, 135 | Reviews of the [vocal](https://ccmixter.org/files/snowflake/29878) praise the singing | Tag `anthem_trance`. Reviews: "powerful" | [mp3](<https://ccmixter.org/content/L4M/L4M_-_L4M_feat._Snowflake_-_Hot_Core_(down_below).mp3>) |

**Dance music with a voice, but nothing on the page about a build**

| Song | Length, BPM | Voice | Style | File |
| --- | --- | --- | --- | --- |
| [Waking Me Softly](https://ccmixter.org/files/party_redlight/51666), P7R7L5 | 4:02, 140 | The [vocal](https://ccmixter.org/files/snowflake/39574) has lyrics on its page | Techno. "Great energy, always moving forward." | [mp3](<https://ccmixter.org/content/party_redlight/party_redlight_-_Waking_Me_Softly.mp3>) |
| [Come Inside (My House)](https://ccmixter.org/files/musikpirat/70247), musikpirat | 4:17, 124 | The [vocal](https://ccmixter.org/files/snowflake/59563) is tagged `female_vocals`, `harmonies` | "A classic house track", says the artist | [mp3](<https://ccmixter.org/content/musikpirat/musikpirat_-_Come_Inside_(My_House).mp3>) |
| [Road Back To You](https://ccmixter.org/files/Allerlei_von_Nicolai/61840), Allerlei von Nicolai | 4:23, 128 | Reviews of the [vocal](https://ccmixter.org/files/admiralbob77/61493): "each word you sang" | Tags `edm`, `house`, also `chill` | [mp3](<https://ccmixter.org/content/Allerlei_von_Nicolai/Allerlei_von_Nicolai_-_Road_Back_To_You_1.mp3>) |
| [Hang Low](https://ccmixter.org/files/zep_hurme/60074), Zep Hurme | 4:52, 125 on the vocal's page | The main vocal line of [another song](https://ccmixter.org/files/DustyZonda/60053) | Tags `dance`, `edm` | [mp3](<https://ccmixter.org/content/zep_hurme/zep_hurme_-_Hang_Low.mp3>) |
| [Drunk With You](https://ccmixter.org/files/Allerlei_von_Nicolai/60752), Allerlei von Nicolai | 3:24, 78. The vocal's page says 155 to 160 | The vocal line of [a song by The Spin Wires](https://ccmixter.org/files/Thespinwires/45243) | Tags `edm`, `house` | [mp3](<https://ccmixter.org/content/Allerlei_von_Nicolai/Allerlei_von_Nicolai_-_Drunk_With_You.mp3>) |

Credit lines, as ccMixter gives them. The licence also asks for a link to it and for a note of changes, so add
`http://creativecommons.org/licenses/by/3.0/` and `Split into stems.`

```
Let's Sing (ft. George Ellinas with Snowflake) by SackJo22 (c) copyright 2012 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/SackJo22/38362 Ft: George Ellinas, Snowflake
The Weekend by Alex (c) copyright 2012 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/AlexBeroza/37551 Ft: Donnie Ozone
L4M feat. Snowflake - Hot Core (down below) by l4m (c) copyright 2011 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/L4M/30649 Ft: Snowflake
Waking Me Softly by P7R7L5 (DJ Yegor) (c) copyright 2015 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/party_redlight/51666 Ft: snowflake
Come Inside (My House) by musikpirat (c) copyright 2025 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/musikpirat/70247
Road Back To You by Allerlei_von_Nicolai (c) copyright 2020 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/Allerlei_von_Nicolai/61840 Ft: Admiral Bob
Hang Low by Zep Hurme (c) copyright 2019 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/zep_hurme/60074 Ft: Liv Mircea
Drunk With You by Allerlei_von_Nicolai (c) copyright 2019 Licensed under a Creative Commons Attribution (3.0) license. https://dig.ccmixter.org/files/Allerlei_von_Nicolai/60752 Ft: The Spin Wires
```

**Left out because the licence contradicts itself.** [Straight To The Light](https://ccmixter.org/files/AlexBeroza/29630)
by Alex and [Waking Me Softly](https://ccmixter.org/files/Ghost_k/39570) by Ghost_k have the best reviews for this
purpose: a "breakdown in the middle" and a "dubstep break". Their pages say CC BY 3.0, which allows commercial use, and
also "This track can be used for commercial purposes if you buy a license". Ask the artists.

**The same doubt, one step back.** Snowflake's voice in Let's Sing (the spoken part), Hot Core, Waking Me Softly and Come Inside come from
pages with the tag `ccplus`, which marks that offer. The songs' own pages do not have it. The other four are free of it.

**Not searched:** SoundCloud and ccMixter's own search refuse automated readers. YouTube and most of
free-stock-music.com did not open. There may be better songs there.
