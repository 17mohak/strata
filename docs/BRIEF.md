# Strata: vision, spec and build plan

Brief for the agent that builds Strata. It records decisions made with the owner on 2026-12-27.
It replaces `C:\Users\MOHAK\Downloads\CONTEXT.md` and the README roadmap wherever they differ.

**Read this first**
- **Decided** items are the owner's choices. Change them only by asking.
- **Proposed** items were filled in by the brief writer. Use them unless the owner objects; show them at the first gate.
- **Verify** items are claims nobody has tested. Check them before building on them.

---

## 1. The vision

> Drop in a song. It cracks into its layers. Play it like a piece of hardware.

Strata is a **stem deck in the browser**: a song is split into drums, bass, vocals and other,
shown as strata you can fly over and cut into, with the sections and drops marked, and controls
that look and behave like physical gear.

**Why it exists (decided):** a jaw-drop portfolio piece. It must impress both
**ML/AI** reviewers (real models, honest accuracy numbers) and **frontend/creative** reviewers
(the visual world, motion, craft).

**Why the old version failed (decided):** results felt wrong, and it looked generic. It was also
four shallow features with nothing to do after looking.

**Who it is for, in order (decided)**
1. **DJ / video editor:** needs sections, drops, beat grid, loops, exports, what mixes.
2. **Musician / student:** needs key, chords, BPM, isolated parts.
3. **Curious listener:** gets one or two plain lines on why a moment hits. Nothing more.

**Priority when things conflict (decided):** 1st **hardware feel**, 2nd **accuracy**.

**Never (decided)**
- AI-slop look: purple gradients, generic dashboard cards, emoji, sparkle icons.
- Fake numbers: invented scores or confident claims the system cannot back.
- Chatbot features: no LLM chat, no generated essays.
- Forced sign-in: deck, demos and uploads work without an account.
- A paywall (considered and dropped).

---

## 2. The experience

### 2.1 First ten seconds (decided)
No marketing page. The link opens **the instrument itself**, with a demo song loaded.
Press play, or drop your own file on the device.

**Proposed:** the demo starts closed (one solid layer) with a single lit SPLIT control, so the
visitor triggers the split themselves. Never autoplay audio.

### 2.2 Layout (decided)
**One fixed, full-screen device. Not a scrolling page.** Desktop first.

```
+--------------------------------------------------------------+
| STRATA   [track name]        [time] [BPM] [KEY]   [account]  |
+--------------------------------------------------------------+
|                                                              |
|   MAIN SCREEN: one switch between                            |
|   DECK (3D layers)  <->  CROSS-SECTION (flat work view)      |
|                                                              |
+-------------+----------------------------------+-------------+
|  JOG WHEEL  |  4 CHANNEL STRIPS                |  PADS       |
|             |  VU, fader, solo, mute           |  drops,     |
|             |                                  |  loops      |
+-------------+----------------------------------+-------------+
|  DRAWER (pull up): matches / crate / export                  |
+--------------------------------------------------------------+
```

Phones (decided): a simpler play-and-solo version of the demos.

### 2.3 The two views (decided: both)
- **Cross-section (work view):** side-on geological strata, one band per stem, time left to
  right, section and bar markers, drop markers, playhead. Click to seek, drag to loop on bar
  boundaries. This is the precise view.
- **Deck (3D):** the same data pulled apart into four layers in space.

Both share one playhead, one loop and one mixer state.

### 2.4 The four moments of drama (decided: all)
1. **The split.** When stems are ready the song physically cracks into four layers, with sound
   and a camera move. This is the screen-recording moment.
2. **Flythrough.** The camera rides the playhead along the layers; drops loom ahead.
3. **Layers breathe.** Terrain and glow react to each stem's audio; drops shake the deck.
4. **Two-song collision.** A second song's layers slide into the first; clashes light up red.
   (Ships in stage 6.)

**Proposed:** respect `prefers-reduced-motion`; the split becomes a cross-fade, no shake.

### 2.5 What a user can do (decided)
- Solo, mute, fade and loop any stem over any bars.
- Jump by moment: each drop, vocal entry, breakdown.
- Export (section 5.4).
- Stack two songs and see whether they mix.
- Find what matches the song.

### 2.6 Voice (decided: both, by mode)
- Labels are dry gear-manual text: `DROP 1 · BAR 33. Bass and drums enter.`
- A **WHY IT HITS** switch adds one friendly line: `Here's the drop: the bass was gone for 8 bars.`
- Every line is a template filled from measured events (stem enters or leaves, level change,
  section boundary). No generated prose.

---

## 3. Design direction

### 3.1 Art style (decided)
**iOS 6-era skeuomorphism**, applied to **club decks crossed with a dark groovebox**.
Think GarageBand and Voice Memos of that period: brushed metal, stitched leather, glossy
pads, glass screens, real faders, LEDs, screws.

The bar is that every control looks, sounds and moves like a physical object. Borrow the feel
of real gear; do not copy any maker's product design, logo or name.

| Material | Where | Behaviour |
|---|---|---|
| Stitched leather | Surround / table the device sits on | Static |
| Brushed graphite metal | Faceplates, with screws in corners | Soft top highlight, deep lower shadow |
| Glass | All screens | Inset shadow, diagonal glare, faint scanlines, amber LCD glow |
| Glossy rubber/plastic pads | Buttons, cue pads | Two-tone gloss; visibly travel down when pressed; lit state glows |
| Machined metal | Jog wheel, knobs, fader caps | Grooves, conic reflections, drag with inertia |
| Segmented meters | VU per channel | Driven by real audio |

**Proposed:** graphite finish only. Light comes from the top, everywhere. Short, soft
mechanical click sounds on buttons and detents, with a mute switch, never over playback.
Textures and sounds are made in-house or CC0.

### 3.2 Colour (proposed)
| Token | Hex |
|---|---|
| vocals | `#e9e4d6` |
| other | `#35d49a` |
| bass | `#ffc21c` |
| drums | `#ff5a1f` |
| LCD / accent amber | `#ff8a1f` |
| mute / clash red | `#ff3b30` |
| screen black | `#07090a` |
| graphite | `#54585d` to `#1a1b1e` |

Stem colours mean stems everywhere and nothing else.

### 3.3 Type (decided)
**Archivo**, expanded width (125%), heavy caps, for the wordmark and labels.
**JetBrains Mono** for readouts and data. Self-host both.

### 3.4 Reference file
`docs/design/concepts.html` is a rough mockup with invented data and a toy synth.
- **Keep from it:** material direction, stem colours, type, split and fly ideas, control set.
- **Reject:** its scrolling stacked layout. The owner wants one fixed device.
- Its fidelity is far below the target. Do not treat its code as a starting point.

**Proposed:** before building the real UI, show the owner one high-fidelity still or prototype
of the full device and get approval.

---

## 4. Current state of the repo

FastAPI + librosa backend, Next.js 16 frontend, 2,700 lines. **The agent decides** whether to
rebuild or evolve, and justifies it in its first report. `frontend/AGENTS.md` and
`frontend/CLAUDE.md` exist; read them before touching Next.js.

Known defects, found by reading the code (not by running it):
- `dna_engine.py`: the 1-D "rhythm" group always scores cosine 1.0, so match reasons credit
  rhythm regardless of sound.
- The DNA library is 50 songs from 30-second previews, compared against full uploads.
- `reason` (backend) vs `explanation` (frontend): hit-moment text never renders.
- `seg-prechorus` vs `seg-pre-chorus`: pre-chorus has no colour.
- `TheoryMoment` in `types.ts` expects `chord` and `roman`, which the backend never sends.
- Sections are labelled by loudness; first is always Intro, last always Outro.
- Chords are major/minor triads only; time signature is hardcoded `4/4`; "valence" is a
  made-up formula.
- Jobs live in memory forever.

Untracked files `analyzer_alt_draft.py` and `build_doc.js` are the owner's; ask before removing.

---

## 5. Functionality and technical direction

### 5.1 Stem separation (decided)
**Browser first, cloud fallback.**
1. Run the separation model in the visitor's browser (WebGPU). Free and unlimited.
2. Devices that cannot use **Modal** on its free monthly credit, behind a hard spending cap.
3. If the credit runs out, uploads are browser-only until it renews. Say so plainly in the UI.
4. Demo songs are pre-processed and load instantly.

The owner creates the Modal account and enters any credentials.

**Proposed:** 4 stems (HTDemucs family); cache results by file hash; show progress and reveal
audio as chunks finish if quality allows; cap file size and length; rate-limit the cloud
endpoint; delete uploaded audio after processing.

**Verify**
- Browser speed. One project reports about 3x faster than real time on its author's machine
  (https://github.com/bakkot/demucs-js). Measure on the owner's AMD 780M and a weak laptop.
- Model download size and caching.
- Modal's current free credit ($30/month reported) and real billed seconds per song.
- Licences of the code **and the pretrained weights** you ship.

### 5.2 Analysis (decided scope: sections and drops, key, chords, BPM)
- Beats and **downbeats**, bar grid, BPM.
- Sections in DJ terms: intro, verse, build, drop, breakdown, chorus, bridge, outro.
- Events: drops, vocal entries, stems entering and leaving. Use the separated stems for this.
- Key (show Camelot and musical name), chords.
- Cut: emotional arc, tension, valence, DNA-style "tension curve" claims.

**Proposed:** use trained models for beats, downbeats, structure and chords, not hand rules
(candidate to evaluate: `mir-aidj/all-in-one` for beats and structure). Show low confidence
honestly, and let the user correct the grid and section labels; corrections flow into exports.
The browser-first path needs analysis too, so decide early where each model runs.

### 5.3 Accuracy gate (decided: both)
1. **Owner's set:** 20 songs the owner knows, with tempo, key, downbeats and drops labelled.
   Build a small labelling tool; the owner checks the labels.
2. **Public benchmarks:** report scores on standard research datasets you can legally obtain.
   Publish them in the README for ML reviewers, weaknesses included.

**Proposed pass marks on the owner's set**
| Measure | Pass |
|---|---|
| Tempo within 1 BPM | 19 of 20 songs |
| Key correct | 16 of 20 songs |
| Downbeat F-measure | 0.90 or better |
| Drops within 1 bar | 85% |
| Section boundaries within 1 bar | 75% |

The owner also listens. Numbers that pass while results sound wrong do not pass.

### 5.4 Export (decided: all four)
- **Stem audio:** WAV per stem, or just the looped bars of chosen layers.
- **rekordbox XML:** beat grid, sections and drops as cues.
- **Video editor markers** for Premiere and Resolve, so cuts land on drops.
  **Verify** which formats each actually imports, and test a real import.
- **Share:** a short video of the split, or a link that reopens the analysis. A link carries no
  uploaded audio, so only demo songs play for other people.

### 5.5 Matching, "DNA" (decided: keep)
A hybrid of three:
1. **What mixes with this:** compatible key and tempo plus similar feel.
2. **Sounds like this:** ML audio embeddings, judged per layer (similar drums, bass, vocal).
3. **A map:** songs as points in a sonic space; yours lands in it and you explore.

**Library (decided):** popular songs from 30-second preview clips, **plus the user's own crate**.
It needs thousands of songs to be any good.

**Verify before building:** the preview provider's terms. The old seeder uses the iTunes Search
API, and its terms may not allow analysing or reusing clips this way. If they do not, stop and
ask the owner. Do not quietly switch sources.

**Honest limits (proposed):** a clip match is track-level only. Never claim which sections to
blend for a clip-only song; do that for crate songs with full audio. Every match reason must
come from features that actually differ between matches.

Precompute the library offline (Modal credit or a free notebook GPU).

### 5.6 Two-song stacking
Align second song by tempo and downbeat, show key compatibility, overlay sections, light up
clashes (**proposed:** overlapping vocals, competing bass, incompatible key). Preview the blend
with tempo matching.

### 5.7 Accounts and storage
- Accounts with cloud sync (decided). Hosting stays free (decided).
- **Proposed:** sync analyses, corrections, cues and crate list only. Audio and stems stay on
  the device; re-add the file on a new one. (The owner had wanted audio sync behind a paywall,
  then dropped the paywall.)
- Use a managed auth provider; never build password handling. Offer account deletion.

### 5.8 Demo songs
Owner has nothing suitable yet. **Proposed:** shortlist openly licensed tracks with clear drops
and vocals, check each licence allows this use, credit them on the device, owner approves.
Make swapping in the owner's music a one-file change.

---

## 6. Build plan

No deadline (decided). Each stage ends with something the owner can try; wait for their OK
before the next one. **First public version is stage 2** (decided: the split deck).

| Stage | Build | Done when |
|---|---|---|
| 0. Prove it | Audit; rebuild-or-evolve decision; spikes for browser separation, Modal, analysis models, preview terms; full-device design still | Report with measured times and licences; owner approves the design |
| 1. Engine | Separation (browser + Modal) and analysis; labelling tool; test sets | Accuracy gate passes on real songs |
| 2. **The split deck (public)** | The device, both views, split, flythrough, breathing layers, mixer, jog, loops, moment jumps, WHY IT HITS, demos, uploads, phone demo mode | Deployed; a stranger can play a demo and split their own file |
| 3. Take it away | All four exports | Each import tested in the real target app |
| 4. Yours | Accounts, sync, crate | Works signed out; syncs signed in |
| 5. DNA | Library of thousands, three match modes, map | Owner finds matches believable; reasons are true |
| 6. Collision | Two-song stacking | Owner can judge a mix from it |

**Cross-cutting**
- 60 fps target for the deck on the owner's laptop while four stems play.
- Keyboard control for every transport and mixer action; visible focus; labelled controls.
- A device without WebGPU or WebGL still gets a usable path and a clear message.
- README for reviewers: how it works, model choices, accuracy numbers, a short demo video.

---

## 6a. Unattended run (owner is away)

This overrides the "wait for their OK" gates above. Run all stages without stopping.

- At each gate, write the result, screenshots and how to try it to `docs/PROGRESS.md`, then continue.
- Design: self-review against section 3, keep screenshots of each iteration, and proceed.
- Anything needing the owner (accounts, credentials, money, deploying, song labels, demo
  approval) goes in `docs/NEEDS_OWNER.md` with exact steps. Build around it with a local
  stand-in behind a clean interface, label it as a stand-in, and keep going.
- No Modal account: ship the browser path, and leave the cloud path written but marked untested.
- No auth/database account: build accounts and sync against a local stand-in.
- No owner test set: score on public datasets and build the labelling tool. Never report the
  owner's gate as passed.
- Preview terms forbid the match library, or cannot be confirmed: build it from an openly
  licensed catalogue plus the user's crate, and record why.
- Anything impossible or failing: record what was measured, take the closest working option,
  flag it at the top of `PROGRESS.md`, and continue.

## 7. Working with the owner

- They want to be shown, not told: screens and playable builds over descriptions.
- Plain language, short reports. Push back once with the consequence, then follow their call.
- Environment: Windows 11, PowerShell, Python 3.12, 16 GB RAM, AMD Radeon 780M (no NVIDIA).
  `essentia` has no reliable Windows wheels.
- Commits use the owner's identity only; **no AI co-author or "generated with" lines**.
- Ask before deleting their files, rewriting history, or anything that costs money.

**Needed from the owner, when the time comes:** a Modal account (stage 0), 20 test songs
(stage 1), approval of demo tracks (stage 2), an auth/database account (stage 4).
