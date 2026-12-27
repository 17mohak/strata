# Strata

Drop in a song. It cracks into its layers. Play it like a piece of hardware.

Strata is a stem deck in the browser. A song is split into drums, bass, vocals and everything else, on the visitor's own
graphics chip, and becomes four layers of rock you can fly over, cut into, solo, loop and mix. It finds the beat grid, the
sections, the drops, the key and the chords, tells you what goes with the song, lays a second song on top and shows where the
two fight.

![The deck, split open](docs/media/deck.jpg)

A ten second clip of the split, recorded by the app itself: [docs/media/split.mp4](docs/media/split.mp4)

## Run it

```
cd frontend
npm install
npm run dev          # http://localhost:3000
```

The demo songs work right away. Splitting your own song needs four model files, 160 MB in all, in `frontend/public/models`.
They are too large for this repository: `engine/README.md` says how to make them. Node 24, and a browser with WebGPU for
speed (Chrome or Edge). Without WebGPU it splits on the processor, a few times slower. Without WebGL the picture is gone and
everything else still works.

Space plays, X splits, V changes the view, 1 to 4 solo. The KEYS tab in the drawer has the rest. Every control can be
reached from the keyboard.

## What is in it

| | |
|---|---|
| **Deck** | Jog wheel with weight, four channel strips with real meters, pads for every drop, vocal entry and section, loops on bar lines |
| **Two views** | The layers in space, with a flythrough, and a flat cross-section for precise work. One clock, one loop, one mix |
| **WHY IT HITS** | One plain line about a moment, filled from measurements. No measurement, no sentence |
| **Match** | What mixes with this song, what sounds like it layer by layer, and a map. @LIBRARY@ songs plus your crate |
| **Stack** | A second song on top, bars locked together, tempo matched. Two voices or two bass lines at once glow red until you fade one out |
| **Tune** | Correct the grid, key, sections and drops. Corrections go into every export |
| **Export** | Stems as WAV, rekordbox XML, markers for Premiere and Resolve, a link, a video of the split |
| **Crate** | Your songs stay on your device. Accounts are optional |

## How it works

**One engine, two homes.** All signal processing and decoding is TypeScript in `frontend/lib/engine`. The browser runs it, and
so do the benchmarks in Node. The numbers below therefore describe the code a visitor gets. Python only exports models, fetches
datasets and does the scoring.

```
song ─ HTDemucs (WebGPU) ─┬─ four stems ─ audio thread, one position counter ─ speakers, meters, picture
                          ├─ All-In-One ─ beats, bars, section changes ─ dynamic programming ─ grid, sections, drops
                          ├─ BTC ─ chords ─┐
                          │                └─ linear key model, shared by all twelve keys ─ key with a real confidence
                          └─ CLAP, per layer ─ matches
```

- **Separation** runs in 7.8 s windows and streams: the song plays while it is being split.
- **The grid** is found by a bar-pointer model over the network's output, then pulled onto the drum attacks.
- **Sections** are cut where the network hears a change, weighed against the fact that music comes in fours and eights.
- **Drops** are events in the separated layers: which ones came in, after how many bars away, how much louder.
- **The audio thread** plays every layer from one counter, so layers cannot drift. At normal speed samples are copied untouched.
- **Art**: the hardware is modelled and rendered in Blender by the scripts in `art/`, with every press as its own render.

## How accurate it is

Measured with `engine/bench`, on songs that none of these models was trained on.

**RWC Popular, 99 of its 100 songs** (one file would not download)

| | Mean | Median song |
|---|---|---|
| Beats, F at 70 ms | 0.94 | 1.00 |
| Beats, half and double time forgiven | 0.98 | 1.00 |
| Downbeats, F at 70 ms | 0.92 | 1.00 |
| Tempo within 1 BPM | 89% of songs | |
| Tempo within 4%, half and double time forgiven | 99% of songs | |
| Section changes, F within one bar | 0.73 | 0.74 |
| Section changes, F within 0.5 s | 0.58 | 0.57 |
| Chord root / major or minor / sevenths | 0.78 / 0.77 / 0.65 | 0.82 / 0.82 / 0.70 |

The five numbers in the section search were chosen on 50 of these songs. On the other 49 alone, F within one bar is 0.70; it was 0.65
without the search.

**GiantSteps, two-minute clips of electronic music**

| | |
|---|---|
| Key exactly right | 70% of 574 clips, 10-fold cross-validated |
| Key, MIREX weighted score | 0.76 |
| Tempo within 1 BPM | 71% of 125 clips |
| Tempo within 4%, half and double time forgiven | 98% |

When the key model says it is 90% sure or more, it is right 89% of the time. Below 50% the display adds a question mark.

**Engine against the original PyTorch models:** separation agrees to 83 to 90 dB on the processor and 35 to 50 dB in 16-bit on WebGPU.
CLAP embeddings have a cosine of 1.0000, and 0.998 in the 8-bit version the browser loads.

**Matches:** another song by the same artist is among the ten nearest for @ARTIST@ of songs. By chance it would be @CHANCE@.

### Where it is weak

- **Half and double time.** Nearly every tempo miss is a factor of two, mostly at 60 to 75 and above 180 BPM. TUNE has a button for it.
- **A saxophone can end up in the vocals.** So can other lead instruments that sing. We tried a 900 MB model made for voices. In a
  listening test it was not clearly better on any of four songs, so it is not here.
- **Section names** are the network's opinion and are not scored above. The changes are scored, the names are not.
- **Stretching a solo voice** by 6 to 8% is audible. A listener called the drums clean and the voice in need of work.
- **Matches** come from 22 second clips, so they speak about a track and never about which parts to blend.
- The owner's own test, 20 songs they know, **has not been done**. `engine/bench/owner.py` is ready for it.

### What has not been tested

- Importing into Premiere Pro and DaVinci Resolve. rekordbox 7.2.17 was: titles, cues and grids arrive correctly.
- Cloud splitting on Modal. The service ran on one computer with the real splitter behind it.
- Accounts on Supabase. The app uses a stand-in that lives in the browser, and says so on screen.

## Models, data and licences

| | Used for | Code | Weights or data |
|---|---|---|---|
| [HTDemucs](https://github.com/facebookresearch/demucs) | Separation | MIT | Released by Meta for personal and research use. Fine here, not for something that is sold |
| [All-In-One](https://github.com/mir-aidj/all-in-one) | Beats, sections | MIT | MIT |
| [BTC](https://github.com/jayg996/BTC-ISMIR19) | Chords | MIT | In the MIT repository |
| [CLAP](https://huggingface.co/laion/clap-htsat-unfused) | Matches | Apache 2.0 | Apache 2.0 |
| Key model | Key | here | Trained here on GiantSteps annotations |
| [Free Music Archive dataset](https://github.com/mdeff/fma) | Match library | | Creative Commons, per song. Only numbers derived from clips are in this repository, no audio |
| RWC, GiantSteps | Scoring | | Not redistributed |

Apple does not allow its previews to be analysed for a library like this, so popular songs are not in it.

Demo songs, each split into stems: @DEMOS@

Fonts: Archivo and JetBrains Mono, OFL. Textures, renders and sounds were made for this project.

## Layout

```
frontend/lib/engine     the engine: separation, grid, sections, drops, chords, key, fingerprints
frontend/lib/audio      the audio thread
frontend/lib/screen     the picture: three.js and GLSL
frontend/lib/export     rekordbox, Premiere, Resolve, WAV, ZIP, links
frontend/lib/mix        laying one song over another, time stretching
frontend/lib/cloud      client for the cloud splitter in cloud/
frontend/lib/sync       accounts and sync
engine/                 model export, datasets, benchmarks, training
art/                    the hardware, as Blender scripts
```
