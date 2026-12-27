# Strata: where it stands

@SUMMARY@

---

# Working notes

Branch: `stem-deck`. Nothing pushed except `FEEDBACK.md` (branch `feedback`). Nothing deployed.

## Rebuild or evolve: rebuild

The old backend ran hand-written rules on a server; the new product runs trained models in the visitor's browser. Almost nothing carried
over except Next.js itself. The old code is in the git history on `main`.

**One engine, two homes.** All signal processing and decoding is TypeScript in `frontend/lib/engine`. The browser runs it, and so do the
benchmarks, so the published numbers describe the code visitors get.

## Decisions, and why

| Decision | Why |
|---|---|
| HTDemucs in the browser, 16-bit on WebGPU | 1.1 s per 7.8 s window on the Radeon 780M. WASM needs 4.3 s |
| One All-In-One model instead of the ensemble of eight | 2.7 MB instead of 22. About 5 s of processor time for a four minute song. The ensemble was not scored, so what it would add is not known |
| Own key model | Textbook key profiles got 39% of the GiantSteps clips right, the trained one 70% (cross-validated) |
| Section cuts by dynamic programming over bars | F within a bar rose from 0.65 to 0.70 on songs it was not tuned on |
| No separate voice model | Mel-Band RoFormer leaked less in numbers (5 and 18 dB on two songs without singing). The owner heard no clear gain on four songs |
| Library from the Free Music Archive | Apple's terms allow previews only to promote its store |
| CLAP per layer for matches | Its verdict on one layer can be shown as a reason. Apache licence, 34 MB |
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
- The laptop holds the RTX 4060 at 10 W on USB-C power.
