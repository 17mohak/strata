# Strata: progress

Working branch: `rebuild/stem-deck`. Nothing has been pushed or deployed.

> The plain-language summary goes here when the run is finished. Until then, this file is a working log.

## Where things stand

| Stage | State |
|---|---|
| 0. Prove it | Models, speeds, licences and preview terms settled. Hardware art rendered. Full-device still pending. |
| 1. Engine | Separation done and verified. Analysis code written, not yet scored. |
| 2 to 6 | Not started |

## Rebuild or evolve: rebuild

The old backend runs hand-written rules on a server; the new product runs trained models in the visitor's
browser. Almost nothing carries over except Next.js itself. The old code stays in git history on `main`.

**One engine, two homes.** All signal processing and decoding is TypeScript in `frontend/lib/engine`. The
browser runs it, and so do the benchmarks, so the published numbers describe the code visitors get. Python is
used only to export models, fetch datasets and compute scores.

## Measured so far

| What | Result |
|---|---|
| Separation in Chrome, Radeon 780M, fp16 WebGPU | 1.1 s per 7.8 s window (about 5x real time with 25% overlap) |
| Separation in Chrome, CPU only (WASM, 16 threads) | 4.3 s per window (about 1.4x real time) |
| Model download for separation | 108 MB |
| TypeScript engine against original demucs | 83 to 90 dB on CPU, 35 to 47 dB on fp16 WebGPU |
| STFT, structure filterbank against originals | 135 dB, 151 dB |

Traps found, so nobody hits them twice:
- onnxruntime-web 1.31 returns **wrong values for fp16 `ConvTranspose` on WebGPU**. Speed looked great and half of
  every stem was garbage. Those 8 nodes run in fp32 (`engine/export/htdemucs.py`).
- fp16 mean/std over the whole window overflows to NaN, so normalisation stays outside the model.
- DirectML returns garbage for this model on the 780M. Do not use it.
- Two GPU jobs at once exhaust the 16 GB of RAM.
- The laptop also has an RTX 4060 (the brief says it does not). It was held at 10 W of 90 W during this run.

## Licences

| Piece | Code | Weights |
|---|---|---|
| HTDemucs (separation) | MIT | Released by Meta for personal and research use. Fine for a portfolio piece, not for selling. |
| All-In-One (beats, sections) | MIT | MIT |
| BTC (chords) | MIT | In the MIT repository |
| Archivo, JetBrains Mono | OFL | |
| Hardware art, textures, sounds | Made here (`art/`) | |

## Preview clips: not allowed, so not used

Apple's iTunes Search API documentation allows previews "only to promote store content and not for entertainment
purposes", beside a store badge. Analysing them to build a match library is neither. The library will use the
Free Music Archive dataset, where every track carries its own Creative Commons licence.

## Resume here

1. `engine/work/` holds models, datasets and caches (git-ignored). Rebuild with `engine/export/*.py` and
   `engine/datasets/fetch.py rwc giantsteps demos`.
2. Another agent is writing exports, mixing logic, the cloud fallback and sync from `docs/DUET_PROMPT.md`. Its result
   lands in `inbox/strata-duet.zip`. Review and test it before moving anything in. If it does not arrive, build those here.
