# Mix

Lays song B over song A: how the keys relate, how the tempos match, where the bars meet, where the two clash, and a
stretcher that changes tempo without changing pitch. No dependencies.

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
