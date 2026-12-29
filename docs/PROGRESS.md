# Strata: where it stands

**All six stages are built and work together on this computer.** Last full check: 28 December 2026.

## Try it

```
cd C:\Users\MOHAK\strata\frontend
npm run dev
```

Open http://localhost:3000. Press SPLIT, then play. Then drop one of your own songs on the deck. The drawer at the bottom has matches, your
crate, a second song on top, corrections, exports and the account.

## What works

- **The deck.** Split, solo, mute, faders, loops on bar lines, jog wheel, jumps to every drop, vocal entry and section. 60 frames a second or
  more. The main screen is a fluorescent display of four glass tubes that SPLIT unlocks. It fits every window from a small phone to an ultrawide screen. Phones get the same deck one panel at a time:
  mixer, pads, jog, sign-in, your songs, match, stack, tune and share. Only splitting needs a computer.
- **Your own songs.** A 2:23 song was split, analysed and open after 58 seconds, in a clean Chrome on this laptop's built-in graphics. It is
  saved in the crate and opens again in under a second.
- **A second song on top.** Bars lock, tempo follows, and two voices or bass lines at once burn red in their tube until you fade one out.
- **Matches.** What mixes with the song, what sounds like it by layer, and a map. 1,355 openly licensed songs so far.
- **Exports.** WAV, rekordbox, Premiere, Resolve, a link and a video of the split. rekordbox was tested in the real program.
- **Without WebGPU** it splits on the processor, or asks before using the cloud.

## What is a stand-in, or not tested

- **Accounts** are real on the live site: the link arrives by email from strata@mohak.codes and the crate reaches Supabase. Signing
  out and deleting were only tried on a pretend server.
- **Cloud splitting** ran on this computer with the real splitter behind it. Never on Modal.
- **Premiere and Resolve** imports: the files are made and valid, but were never opened in either program.
- **A real phone.** Phone screens were simulated, never held in a hand. Firefox and Safari were not tried either.
- **Sound in the account** is for accounts with room, which is yours only: 900 MB. A song is compressed to about 4 MB a minute, goes up by
  itself and plays on any device you sign in on. Tested with two browsers on one computer: 0.2 ms off, over 99.6% alike per layer.
- **Your accuracy test** with 20 songs has not been done, so that gate is open.

## How accurate it is

| | |
|---|---|
| Beats and bar lines (99 songs) | 0.94 and 0.92 out of 1 |
| Tempo within 1 BPM | 89% of those songs, 71% of 125 electronic clips. Nearly every miss is half or double time |
| Section changes within one bar | 0.73 out of 1. Your pass mark is 0.75, so this is the weakest part |
| Key exactly right (574 clips) | 70% |
| Chords, major or minor | 77% of the time |

You heard two limits yourself: a lone saxophone is taken for a voice, and a voice alone sounds rough when its tempo is changed.

## What I need from you

The list with steps is in [NEEDS_OWNER.md](NEEDS_OWNER.md). The three that matter most: your 20 songs, a home for the 160 MB of model files, and
your word on deploying.

---

# Working notes

Branch: `stem-deck`.

## Rebuild or evolve: rebuild

The old backend ran hand-written rules on a server; the new product runs trained models in the visitor's browser. Almost nothing carried
over except Next.js itself. The old code is in the git history on `main`.

**One engine, two homes.** All signal processing and decoding is TypeScript in `frontend/lib/engine`. The browser runs it, and so do the
benchmarks, so the published numbers describe the code visitors get.

## Decisions, and why

| Decision | Why |
|---|---|
| HTDemucs in the browser, 16-bit on WebGPU | 1.1 s per 7.8 s window on the Radeon 780M. WASM needs 4.3 s |
| Beat model exported again with its windows gathered in one step | It opened in 20 to 40 s in a browser. Now it takes about 3, with the same output to within 0.00001 |
| Two workers | The splitter starts at once while the listening models open |
| The picture slows to 24 frames while a song is split | Both use the same graphics chip. Splitting got twice as fast |
| One All-In-One model instead of the ensemble of eight | 2.7 MB instead of 22. About 5 s of processor time for a four minute song. The ensemble was not scored, so what it would add is not known |
| Own key model | Textbook key profiles got 39% of the GiantSteps clips right, the trained one 70% (cross-validated) |
| Section cuts by dynamic programming over bars | F within a bar rose from 0.65 to 0.70 on songs it was not tuned on |
| No separate voice model | Mel-Band RoFormer leaked less in numbers (5 and 18 dB on two songs without singing). The owner heard no clear gain on four songs |
| Library from the Free Music Archive | Apple's terms allow previews only to promote its store |
| CLAP per layer for matches | Its verdict on one layer can be shown as a reason. Apache licence, 34 MB |
| The main screen is a display the machine could really have, not a 3D picture of rock | The owner found that rock and glass did not belong on it. Four tubes, fixed lamps, and the machine itself opens at the split. It needs no 3D library and takes 2 to 4 ms a frame |
| A song being split fills the display lamp by lamp | The owner's idea. The share that is lit is the share that is split |
| The cloud asks first | The crate promises that nothing is uploaded |
| Demos: Running Free first | The owner's choice. Pierlo came out: odd voice, and possibly a sample of the Chic song |

## Traps, so nobody hits them twice

- onnxruntime-web 1.31 returns **wrong values for 16-bit `ConvTranspose` on WebGPU**. Those 8 nodes run in 32-bit (`engine/export/htdemucs.py`).
- Mean and deviation over a whole window overflow in 16-bit, so normalisation stays outside the model.
- DirectML returns garbage for this model on the 780M.
- `public/worklets/deck.js` is a bundle of its own. An old one fails silently: songs were not saved to the crate for that reason. `npm run
  dev` now rebuilds it on every change.
- Levels per bar are in spectral units, up to about +50 dB. The demo files once stored them with a ceiling of 37.5, which made every bar
  equally loud and the clash strengths wrong.
- A Hugging Face dataset may number its genres by their place in a list, not by the original ids. The first library plan was 56% rock because of that.
- The first CSS transform on the case made Chrome redraw all of it: the split froze for half a second at the crack. The case keeps a layer of its own now (`will-change`).
- The WebGPU build of the runtime handles one call at a time. A second call meanwhile, even for another model, can hang both.
- Where a browser blocks nested workers the runtime waits for its threads for ever. The app asks first and then uses one thread.
- A browser may accept a video format and record sound without a picture. The recorder checks the file before handing it over.
- The laptop holds the RTX 4060 at 10 W on USB-C power.
- Heavy jobs made this laptop unusable once. Run them through `engine/capped.ps1`.
