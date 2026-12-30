# Mix

Lays song B over song A: how the keys relate, how the tempos match, where the bars meet, where the two clash, a
stretcher that changes tempo without changing pitch, and a way to move a song to another key. No dependencies.

```
node --test "frontend/lib/mix/**/*.test.ts"
```

## In the app

- `planMix(a, b, { bBar })` returns plans, best first, each with its reasons as data. `timeInA(plan.warp, t)` and
  `timeInB(plan.warp, t)` convert between the songs. `warp[i].ratio` is the stretcher's speed from that point on.
  `plan.tempo.percent` is the size of the tempo change. How much is too much is left to the app.
- `findClashes(plan, a, b, levelsA, levelsB)` takes one of those plans.
- `new StemStretcher({ channels: 8, sampleRate, onsetChannels: [0, 1] })` when 0 and 1 are the drums. Feed it the raw
  stems and apply mutes and volumes after it.
- After `seek`, call `prepare(8)` once per block until it returns true, then start. `seek` does not fade. The caller
  hides the jump.

## Mashups

- `planMash(voice, beat)` finds the bar where a phrase of the singer and the strongest part of the beat begin together, and how
  many semitones the beat moves. `null` when there is no singer, no beat, or no common ground. 40 ms or less for any pair of the demos.
- `lay(pcm, how, from, start, to)` works out the second song ahead of time, from `start` on and then what lies before it. The deck
  plays the result like any other layer, so nothing has to be computed while it plays.
- `slide.ts` moves the second song under the first one after that: `heardAt` says where one of its bars lies, `barAt` and `barFrom` where the
  next bar of the first song begins, and `slid` is the plan with that difference in it. Nothing is worked out again, so a part comes in with
  the next bar. That needs a first song that keeps its tempo. Under one that does not, the second song is laid once more.
- `shift.ts` moves the pitch. A layer is taken apart into what rings and what is struck. What rings goes through a phase vocoder
  that keeps the partials of a tone together. What is struck keeps its pitch and its moment. The bass is a single line, so it is stretched
  with the note starts as cutting points and then played faster or slower. Drums only follow the tempo.

What was measured, by the tests on synthetic signals:

| Moving the key | Result |
| --- | --- |
| Pitch of a tone | right to 0.001 cents, level to 0.01 dB |
| Picks in a melody, moved by 2 semitones at 1.06 times the speed | worst 0.39 ms from the beat |
| Drums, when only the key changes | the same to 1e-6 |
| Same tempo and key | a copy, to the sample |
| Low notes, 33 to 82 Hz | everything else at least 22 dB below the note |

UNVERIFIED: how it sounds. The numbers say that it is in tune, in time and free of clicks. Nobody has listened to it. Bass notes that slide
into each other can change up to about 15 ms early or late.

The weights in `planMash` and `bestShift` are a judgement, tried on the five demos. The key of a song is a guess that is right for seven songs
in ten, so the chords that will sound together count for as much.

## Measured

On synthetic signals, by the tests:

| Stretcher | Result |
| --- | --- |
| Pitch of a tone, 41 Hz to 4.2 kHz | within 0.32 cents |
| Clicks, 86 ms and 370 ms apart | each played once, within 0.011 ms |
| Kicks and snares under a loud bass, chords and voice, `onsetChannels` set | worst 0.5 ms |
| Four stems stretched and summed, against the sum stretched | differ by 1.3e-7 at most |
| Ratio 1 | bit for bit the source |
| Cost, 8 channels, 128 frames, **in Node, not in a browser** | mean 7 to 34 µs over several runs, of 2,902 µs available |

On three real songs, by the owner's side (`FEEDBACK.md`, branch `feedback`): at ratios 0.92 and 1.06, 3 of 239 drum hits
were more than 5 ms from their place. At 1.25 it was 8 of about 120, the worst by 22 ms.

## Choices

- All stems share every cut. Where to cut is decided from the drums if `onsetChannels` names them, otherwise from the
  sum. From the sum of a dense mix the median error was 2 to 4.5 ms, with the drums 0.1 ms or less.
- Drum channels that hold only what a separator leaves behind, 40 dB or more below the loudest recent moment of the song, decide nothing.
- A plan's score is a weighted mean: landing on a section start 3, section edges that meet 4, bars in the same kind of
  section 2, length of the overlap 1. These weights are a judgement, not a measurement.
- A plan does not look at clashes. Run `findClashes` on each plan to rank by them.
- 9B counts as "far" from 8A, because the contract has four relations. `sharedNotes` shows that it is mild: 6 of 7.
- A steady grid is read as one straight line, so rounded beat times do not make the speed flutter.
