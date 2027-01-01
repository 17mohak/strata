<div align="center">

<a href="https://strata.mohak.codes"><img src="docs/media/hero.jpg" alt="The Strata nameplate in polished metal above a wall of coloured lights, beside four glowing faders" width="100%"></a>

<h3>Drop in a song. Crack it into its layers. Play it like a piece of hardware.</h3>

<a href="https://strata.mohak.codes"><b>Play it now at strata.mohak.codes</b></a><br>
<sub>No sign-up, nothing to install. The demo songs are ready to go.</sub>

<br><br>

<img src="docs/media/split.webp" alt="One teal wall of lamps cracks open into four glass tubes, and each layer of the song lights its own in its own colour" width="100%">

</div>

Strata is a stem deck that lives in a browser tab. Your own graphics chip splits a song into **drums, bass, vocals and everything
else**. Its display is four glass tubes locked together: press SPLIT and they are thrown apart, and each layer lights its own. Solo them,
loop them, mix them. It finds the beat, the sections, the drops, the key and the chords. Then it tells you what goes with the song, lays a second one on top, and shows you where the two fight.

## Things to try

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/media/fill.webp" alt="Amber lamps fill the display from left to right while a song is split, then the full wall cracks open" width="100%">
<h4>Feed it a song</h4>
Every lamp stands for a piece of your song and burns once that piece is split. When the wall is full, it cracks open. (Shown twelve times as fast.)
</td>
<td width="50%" valign="top">
<img src="docs/media/fight.jpg" alt="Two songs in the same tubes, one from the foot and one from the top. Where they clash the lamps burn red" width="100%">
<h4>Make two songs fight</h4>
Lay a second song on top, bars locked and tempo matched. It hangs from the top of the same tubes. Where two voices or two bass lines clash, the lamps burn red until you fade one out.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/media/needle.jpg" alt="The close-up: four waveforms running past a fixed needle, with bars, chords and section names" width="100%">
<h4>Get surgical</h4>
A close-up with one lane per layer, running past a fixed needle. Bars, chords and sections are marked, and loops land on bar lines.
</td>
<td width="50%" valign="top">
<img src="docs/media/mixes.jpg" alt="The match drawer: songs that mix with the one on the deck, with the reasons" width="100%">
<h4>Find its match</h4>
What mixes with it, what sounds like it layer by layer, and a map of 1,355 openly licensed songs plus your own.
</td>
</tr>
</table>

**Mash two songs.** MASH keeps the singer of one song and puts the drums, bass and music of another under them. The voice stays as it was
recorded; the beat moves to its speed and its key. Both songs play in full for two bars and every layer they share burns red. For one beat only
the voice is left. Then the beat drops and the red is gone. SWAP trades the two, and SAVE VIDEO makes a 15 second upright clip with the sound in
it. It works on a phone, with the demos and with songs from your account.

**Turn the deck over.** With two songs on it, FLIP hands every control to the other one. The faders are its layers, so its singer comes in,
or its drums go out for those of the first song. The pads are its parts: press CHORUS and its chorus comes in with the next bar. MOVE shifts
it by a beat or a bar and changes its key and its level. MASH AGAIN and the video keep that mix, with the part you called in last on the drop.

## In your pocket

<img align="right" src="docs/media/phone.webp" alt="The phone deck: four tubes, each above its own fader" width="270">

The same machine, one panel at a time: **four tubes, each right above its own fader.** The next drop is counted down in bars. Mute a
layer and its tube goes dark.

- **Tap** the display and it fills the screen
- **Drag** across it to pull the song along like tape
- **Pinch** in SECTION to see more of the song, or less
- **Scratch** with your thumb on the jog wheel
- **Turn it sideways** for the wide view

Songs are split on a computer. Sign in on your phone and the ones you kept are there, already split, if your account has been given room
for sound or, once Google sign-in is switched on, through a Strata folder in your own Google Drive. On an iPhone, add it to the home screen and it opens like an app.

<br clear="right">

## What is in the box

| | |
|---|---|
| **Deck** | A jog wheel with weight, four channel strips with real meters, pads for every drop, vocal entry and section |
| **WHY IT HITS** | One plain line about a moment, filled in from measurements. No measurement, no sentence |
| **Tune** | Correct the grid, key, sections and drops by hand. Corrections are kept, in the demo songs too, and go into every export |
| **Export** | Stems as WAV, rekordbox XML, markers for Premiere and Resolve, a link, a video of the split |
| **Crate** | Drop one song, many, or a whole folder. They are split one after another while you keep playing |
| **Yours** | Songs are split on your device. Titles are counted, without names attached, and you can turn that off. Accounts are optional. Visits are counted without cookies |

Space plays, X splits, V changes the view, 1 to 4 solo, F flips. The KEYS tab has the rest, and every control can be reached from the keyboard.

## How it works

```mermaid
flowchart LR
  song([Your song]) --> demucs[HTDemucs<br>on your GPU]
  demucs --> stems[Four stems]
  stems --> audio[Audio thread<br>one clock] --> out([Speakers, meters, picture])
  stems --> aio[All-In-One] --> grid[Beats, bars,<br>sections, drops]
  stems --> btc[BTC] --> key[Chords and key]
  stems --> clap[CLAP,<br>per layer] --> match[Matches]
```

- **It plays while it splits.** The song is separated in 7.8 second windows and streams. On a first visit in Chrome, on a laptop's built-in
  Radeon 780M, splitting began 4 s after the file was dropped, and a song of 2:23 was open after 58 s with the picture at 60 frames a second.
  (Models served from the same computer. The download is 123 MB, once.)
- **Layers cannot drift.** The audio thread plays all of them from one counter. At normal speed samples are copied untouched.
- **One engine, two homes.** The signal processing is TypeScript in `frontend/lib/engine`. The browser runs it, and so do the benchmarks,
  so the numbers below describe the code you get.
- **Sections** are cut where the network hears a change, weighed against the fact that music comes in fours and eights. **Drops** are
  measured in the separated layers: which ones came in, after how many bars away, how much louder.
- **Real hardware, sort of.** Every key, knob and fader is modelled and rendered in Blender by the scripts in `art/`. Each press is its own render.

## How accurate is it?

Measured on songs that none of these models was trained on.

| Beats | Tempo | Key | Section changes |
|:---:|:---:|:---:|:---:|
| **0.94** | **99%** | **70%** | **0.73** |
| F at 70 ms, 99 songs | within 4%, half and double time forgiven | exactly right, 574 electronic clips | F within one bar, 99 songs |

<details>
<summary><b>All the numbers</b></summary>
<br>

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

**Matches:** another song by the same artist is among the ten nearest for 49% of the 936 songs that have one. By chance
it would be 2%, and with the songs shuffled it is 2%.

</details>

### Where it is weak

- **Half and double time.** Nearly every tempo miss is a factor of two, mostly at 60 to 75 and above 180 BPM. TUNE has a button for it.
- **A saxophone can end up in the vocals.** So can other lead instruments that sing. We tried a 900 MB model made for voices. In a
  listening test it was not clearly better on any of four songs, so it is not here.
- **Section names** are the network's opinion and are not scored above. The changes are scored, the names are not.
- **Stretching a solo voice** by 6 to 8% is audible. A listener called the drums clean and the voice in need of work.
- **Matches** come from 22 second clips, so they speak about a track and never about which parts to blend.
- The owner's own test, 20 songs they know, **has not been done**. `engine/bench/owner.py` is ready for it.

<details>
<summary><b>What has not been tested</b></summary>
<br>

- Importing into Premiere Pro and DaVinci Resolve. rekordbox 7.2.17 was: titles, cues and grids arrive correctly.
- Cloud splitting on Modal. The service ran on one computer with the real splitter behind it.
- Google sign-in and Google Drive with a real key. They were rehearsed in Chromium against a pretend Google, see `frontend/lib/drive/README.md`.
- Phones beyond one. The owner signed in on an iPhone in Safari and played a song from the account there. The new display came after that and was
  tried with simulated fingers at five screen sizes (`engine/harness/phone.mjs`). No Android phone and no Firefox yet.
- The mashup and its clip on a real phone. They were tried in Chromium, at phone and computer size (`engine/harness/mash.mjs`). Nobody has
  judged by ear how well the changed key sounds or how well the pairs go together.

</details>

## Run it yourself

```bash
cd frontend
npm install
npm run dev          # http://localhost:3000
```

The demo songs work right away. To split your own you need four model files, 160 MB in all, in `frontend/public/models`. Get them from
[Hugging Face](https://huggingface.co/m0hak/strata-models), or make them as `engine/README.md` says. Use Node 24, and a browser with WebGPU
for speed (Chrome or Edge). Without WebGPU it splits on the processor, a few times slower.

<details>
<summary><b>Where things are</b></summary>
<br>

```
frontend/lib/engine     the engine: separation, grid, sections, drops, chords, key, fingerprints
frontend/lib/audio      the audio thread
frontend/lib/screen     the display: tubes, lamps and the close-up, on a plain canvas
frontend/lib/export     rekordbox, Premiere, Resolve, WAV, ZIP, links
frontend/lib/mix        laying one song over another, time stretching, changing key, mashups
frontend/lib/cloud      client for the cloud splitter in cloud/
frontend/lib/sync       accounts and sync
frontend/lib/google     Continue with Google, the half on the server
frontend/lib/drive      songs in the person's own Google Drive
engine/                 model export, datasets, benchmarks, training
art/                    the hardware, as Blender scripts
```

</details>

## Models, data and licences

The code in this repository is licensed under [AGPL-3.0](LICENSE): you can use and change it, and if you run a changed version as a
service, you publish your source too. The models, the datasets and the demo songs below keep their own terms.

<details>
<summary><b>What it is built on, and the demo songs</b></summary>
<br>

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

Demo songs, from the Free Music Archive, each split into stems. Licences as shown on their pages on 27 December 2026:
[Running Free](https://freemusicarchive.org/music/Michett_featuring_Kalipluche/single/Running_Free/) by Michett feat. Kalipluche, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
[New Mercedes](https://freemusicarchive.org/music/Luce/MUZM_SZN/New_Mercedes) by Luce Lutu,
[Yojimbo](https://freemusicarchive.org/music/Quaro/EP_1573/Quaro_-_Yojimbo) by Quaro,
[Stronger Living](https://freemusicarchive.org/music/CuzOH_Black_Feat_Wordsmith/FrostWire_Creative_Commons_Mixtape_Volume_4/05_Wordsmith_Stronger_Living_The_Backstage_EP_FROSTCLICK_FROSTWIRE_CREATIVE_COMMONS_MIXTAPE_VOL_4) by Wordsmith and
[Feet on the Ground](https://freemusicarchive.org/music/To_Eris/Escape_1609/Feet_on_the_ground) by To Eris, all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Fonts: Archivo and JetBrains Mono, OFL. Textures, renders and sounds were made for this project.

</details>
