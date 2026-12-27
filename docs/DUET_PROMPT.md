# Prompt for the parallel agent

Copy everything below the line.

---

You are building four self-contained modules for **Strata**, a stem deck in the browser: a song is split into drums, bass, vocals and other, and you play it like a piece of DJ hardware. It is a portfolio piece for ML and frontend reviewers. Another agent is building the audio engine, the app and the interface on the owner's machine right now. You work in parallel, in your own sandbox. You cannot see its repository, so this prompt contains everything you need. Work without stopping to ask questions: make a sensible choice, write it down in the report, and carry on.

## Ground rules

1. **Create files only inside these folders.** They do not exist yet on the other side, so nothing you write can collide:
   - `frontend/lib/export/`
   - `frontend/lib/mix/`
   - `frontend/lib/sync/`
   - `frontend/lib/cloud/` and `cloud/`
   - `REPORT.md` at the root
2. **No interface work.** No React, no CSS, no components, no Next.js files. Pure modules and tests only.
3. **TypeScript that Node 24 runs directly, with no build step.** Strict mode, ES modules, relative imports that include the `.ts` extension, `import type` for types, and only erasable syntax (no `enum`, no `namespace`, no constructor parameter properties). Browser APIs are fine where stated, but every module must be importable in Node.
4. **No runtime dependencies.** Tests use the built-in `node:test` and `node:assert`. `typescript` as a dev dependency for type checking is fine.
5. **Never fake anything.** Do not invent numbers, file format details, prices or test results. If you did not run it, say so. If a format detail comes from documentation, link it. If you cannot verify something, label it `UNVERIFIED` in the code comment and in the report. This is the rule the owner cares about most.
6. **Comments explain why, not what.** Keep code compact and readable. Reviewers will read it.
7. **No AI attribution** anywhere: no co-author trailers, no "generated with" lines, no AI names in files.
8. Do not create accounts, enter credentials, spend money or deploy.
9. Any text a user might see is short, dry and factual, like a gear manual (`DROP 1 · BAR 33`). No exclamation marks, no emoji, no marketing tone.

## The data contract

This is the real type file from the engine. Copy it to `frontend/lib/engine/types.ts` in your sandbox so your code compiles, import from `../engine/types.ts`, but **do not deliver it and do not change it**.

```ts
export const STEMS = ["drums", "bass", "other", "vocals"] as const;
export type Stem = (typeof STEMS)[number];
/** Interleaving-free stereo audio at 44.1 kHz. */
export type Stereo = [Float32Array, Float32Array];
export type StemAudio = Record<Stem, Stereo>;
export const SAMPLE_RATE = 44100;

export type SectionLabel =
  | "intro" | "verse" | "build" | "drop" | "breakdown" | "chorus" | "bridge" | "outro" | "inst" | "solo";

export interface Section {
  start: number; end: number;      // seconds
  bar: number;                     // 0-based bar index of the start on the grid
  label: SectionLabel;
  confidence: number;              // 0..1
}
export interface Grid {
  beats: number[];                 // seconds
  downbeats: number[];             // index into `beats` of every downbeat
  beatsPerBar: number;             // 3 or 4
  bpm: number;
  steady: boolean;                 // true when one tempo fits the whole song to a few milliseconds
  confidence: number;
}
export interface KeyEstimate {
  tonic: number;                   // 0 = C ... 11 = B
  mode: "major" | "minor";
  name: string;                    // "Am"
  camelot: string;                 // "8A"
  confidence: number;
  runnerUp: { name: string; camelot: string };
}
export interface Chord { start: number; end: number; label: string; confidence: number }

export type EventKind = "drop" | "vocal-in" | "breakdown" | "stem-in" | "stem-out";
export interface SongEvent {
  kind: EventKind;
  time: number; bar: number;       // seconds, 0-based bar
  index?: number;                  // drops and vocal entries are numbered from 1
  stems: Stem[];
  facts: {
    lowEndGoneBars?: number; bassGoneBars?: number; drumsGoneBars?: number; vocalsGoneBars?: number;
    liftDb?: number;
  };
  confidence: number;
}
export interface Relief {          // drawing data; ignore except for size
  rate: number; columns: number; bands: number;
  level: Record<Stem, Float32Array>; bandLevel: Record<Stem, Uint8Array>;
}
export interface Analysis {
  version: number;
  duration: number;                // seconds
  grid: Grid;
  sections: Section[];
  style: { edm: number; pop: number };
  key: KeyEstimate;
  chords: Chord[];
  events: SongEvent[];
  relief: Relief;
}
```

Also available to you as an input type (define it yourself in `mix/types.ts`):

```ts
export interface BarLevels {
  bars: number;
  db: Record<Stem, Float32Array>;  // level per bar, dB
  mix: Float32Array;               // whole mix per bar, dB
  on: Record<Stem, Uint8Array>;    // 1 when the stem is audibly playing in that bar
}
```

Bars are 0-based in data and **1-based in anything a person reads**.

## Work packages, in this order

Finish, test and deliver each one before starting the next, so it can be integrated early.

### A. `frontend/lib/export/` (highest value)

```ts
export interface ExportSong {
  title: string; artist: string;
  fileName: string;                // "song.wav"
  filePath?: string;               // absolute path if known, e.g. "C:/Music/song.wav"
  sampleRate: number;
  analysis: Analysis;
}
```

1. `rekordbox.ts`: `rekordboxXml(songs: ExportSong[]): string`. The `DJ_PLAYLISTS` XML that rekordbox 6 and 7 import: `TRACK`, `TEMPO` nodes for the beat grid, `POSITION_MARK` for cues. One `TEMPO` node when `grid.steady`; otherwise as many as the drift needs. `Inizio` and `Battito` must put the downbeats where the grid says. Drops and vocal entries become hot cues (at most 8, drops first, then in time order); every section becomes a memory cue named like `DROP 1 · BAR 33`. Encode `Location` correctly, including spaces, `#`, `&`, `%` and non-Latin characters. Include a playlist so the import is easy to find.
2. `fcpxml7.ts`: Final Cut Pro 7 XML (`xmeml`) with a sequence, an audio clip and markers, for Premiere Pro. Support 23.976, 24, 25, 29.97, 30, 50, 59.94 and 60 fps with the right `ntsc` and `timebase` values. Rounding must never drift: compute each marker from its time, never by accumulation.
3. `resolveEdl.ts`: the timeline-marker EDL that DaVinci Resolve imports, with correct drop-frame timecode where it applies and a configurable start timecode (Resolve timelines start at 01:00:00:00).
4. `wav.ts`: `encodeWav(channels: Float32Array[], sampleRate: number, options)` for 16-bit (with TPDF dither), 24-bit and 32-bit float. Optional loop range in samples, optional `smpl` loop chunk and `cue ` markers. Return `Uint8Array` parts suitable for a `Blob`, so a 10-minute file does not need one giant allocation. Add `barsToSamples(grid, startBar, endBar, sampleRate)` that is sample-exact and rounds both ends the same way, so consecutive loops tile without gaps.
5. `zip.ts`: a store-only ZIP writer (CRC-32, UTF-8 names) that yields parts for a `Blob`, so all stems download as one file.
6. `shareLink.ts`: put an analysis in a URL fragment and read it back. Drop `relief`, quantise times to milliseconds, compress with `CompressionStream`, base64url. Aim for under 8 KB for a 4-minute song and report the size you measure. `decodeShare` must treat its input as hostile: check version, lengths, ranges and types, cap the decompressed size, and return `null` rather than throw.
7. `README.md`: for Premiere Pro, DaVinci Resolve and rekordbox, state which formats each one actually imports for markers and cues, through which menu, in which versions, with links to primary documentation. Say plainly which claims you could not confirm. The other agent has rekordbox 7 installed and will do the real import tests.

Tests must include: XML well-formedness with awkward titles (`AC/DC & "Friends" <live>`, Japanese, emoji), 3/4 songs, songs whose first downbeat is not at zero, non-steady grids, drop-frame timecode checked against published reference values, a WAV round trip, and a ZIP that a standard tool in your sandbox can open and verify.

### B. `frontend/lib/mix/` (two-song stacking)

1. `camelot.ts`: `keyRelation(a: KeyEstimate, b: KeyEstimate, semitones = 0)` returning `same`, `adjacent`, `relative`, `far`, with one gear-manual line explaining it. Include how the key moves when tempo is changed without key lock.
2. `align.ts`: `planMix(a: Analysis, b: Analysis, options)`. Match tempo (consider half and double time, and report the percentage change), choose the bar in A where bar X of B should land so that downbeats line up and section boundaries meet, and return ranked candidates with the reasons as data, not prose. Output must include a function or table that maps B's time to A's time exactly, including for non-steady grids.
3. `clash.ts`: `findClashes(plan, a, b, levelsA, levelsB)`: per bar of A, flag two vocals at once, two basses at once, and incompatible key while both songs have pitched layers playing. Merge neighbouring bars into spans with a severity from measured levels. Every number must come from the inputs.
4. `stretch.ts`: tempo change without pitch change, for the preview. A plain class usable inside an AudioWorklet, with no allocation in `process`. Important: four stems are stretched together, so **all stems must share the same splice points**, decided from their sum, or the drums will smear against the bass. WSOLA with transient protection is a good fit. Ratios 0.5 to 2. Suggested shape:

```ts
export class StemStretcher {
  constructor(options: { channels: number; sampleRate: number });   // channels = 8 for four stereo stems
  /** Read `frames` source frames starting at `at` into `into`; silence outside the song. */
  source: (at: number, frames: number, into: Float32Array[]) => void;
  seek(frame: number): void;
  process(out: Float32Array[], frames: number, ratio: number): void;  // ratio > 1 plays faster
  /** Source position currently heard, for the playhead. */
  readonly position: number;
}
```

Tests on synthetic signals: a sine keeps its pitch within 3 cents; output length is right within one window; a click train keeps every click within 5 ms of where it should be; stretching four stems and summing equals stretching the sum, within floating-point error; ratio 1 is transparent. Report measured cost per 128-frame block for 8 channels at 44.1 kHz in Node, and say it is Node, not a browser.

### C. `cloud/` and `frontend/lib/cloud/` (separation fallback for devices without a usable GPU)

A Modal app that runs HTDemucs (`htdemucs`, 4 stems) on an uploaded song. The owner has no Modal account yet, so this ships **written and unit-tested with Modal stubbed, and clearly marked as never run on Modal**.

- `cloud/app.py`: one endpoint to submit, one to poll or stream results. Cap file size (60 MB) and length (10 minutes). Validate the file by decoding it, not by its name. Delete uploaded audio and results after delivery and on a timer. Restrict CORS to configured origins. Rate-limit per client.
- **A hard spending guard that fails closed.** Keep a ledger of estimated GPU seconds for the calendar month, reserve before starting a job, settle afterwards, refuse when the configured budget would be exceeded, and refuse if the ledger cannot be read. Prices are configuration with a comment linking Modal's own pricing page and the date you read it.
- `frontend/lib/cloud/client.ts`: typed client with states `ready`, `out-of-credit`, `offline`, `not-configured`, plus upload with progress, cancellation and retry with backoff. Text for the out-of-credit state: say that cloud splitting is used up until the first of next month and that splitting in the browser still works.
- `cloud/README.md`: exact steps for the owner, in plain language, including how to set a spending limit in Modal's own dashboard as a second safety net. Link the documentation page.
- Tests for the budget guard: concurrent reservations cannot overspend, a crashed job is settled, month rollover, unreadable ledger refuses.

### D. `frontend/lib/sync/` (accounts and sync)

Signed out, everything works. Signed in, **analyses, the user's corrections, cues and the crate list sync. Audio and stems never leave the device.**

- `types.ts`: `AuthProvider` (sign in by emailed link, sign out, current user, delete account) and `SyncStore` (pull since a cursor, push changes).
- `merge.ts`: deterministic merging for records edited on two devices: last writer wins per field with a hybrid logical clock, deletions as tombstones. Prove with property-style tests that merging is commutative, associative and idempotent.
- `engine.ts`: offline queue, retry, and a `status` the interface can show.
- `standin.ts`: a local stand-in for both interfaces over an injected key-value store (IndexedDB in the app, a `Map` in tests). It must identify itself: `isStandIn: true`.
- `supabase.ts`: a real adapter using `fetch` against Supabase's REST and auth endpoints, no SDK, written but never run. `supabase.sql`: tables, row-level security so a user only reaches their own rows, and account deletion that removes everything.
- A guard, with a test, that refuses to push any record containing audio-sized binary data.

### E. Demo song shortlist (only if you can browse the web, and only after A to D)

Find 12 full songs that are licensed CC BY or CC0, have **sung vocals** and a **clear build and drop**, between 2:30 and 5:00, from electronic, pop or hip-hop. For each: title, artist, page link, direct download link, exact licence name and version with a link to where the page states it, the credit line the licence requires, and what evidence suggests it has vocals and a drop (tags, description, lyrics). Exclude NC, ND and SA licences, anything sampled from commercial music, and any page where the licence is ambiguous. Do not download audio and do not claim you listened. Write it to `REPORT.md`. Fewer than 12 honest entries is better than 12 doubtful ones.

## Delivery

One archive named `strata-duet.zip` whose paths start at `frontend/`, `cloud/` and `REPORT.md`, exactly as listed above. No `node_modules`, and leave out `frontend/lib/engine/`. If you can deliver after each package, do.

`REPORT.md`, in plain language, at most two pages:
1. What each package does and the exact command to run its tests, with the real output.
2. Everything marked `UNVERIFIED` or never run, and how to check it.
3. Decisions you made that this prompt did not cover.
4. Anything in the contract above that made your work awkward, so it can be fixed.

Before you finish, re-read each package as a hostile reviewer: run every test again from a clean checkout, open every link you cite, and delete anything you cannot stand behind.
