# Engine workshop

Everything that is needed to make and measure the engine. Nothing in here ships. The engine itself is `frontend/lib/engine`.

## Set up

```
uv venv .venv --python 3.12
uv pip install --python .venv torch torchaudio --index-url https://download.pytorch.org/whl/cpu
uv pip install --python .venv onnx onnxruntime demucs librosa soundfile mir_eval scikit-learn requests remotezip pyarrow huggingface_hub transformers av
npm install
```

An NVIDIA card is optional. With one, a second environment `.venv-cuda` with CUDA builds of torch and demucs makes the bulk jobs faster.

## Models for the app, about 160 MB

```
.venv/Scripts/python export/htdemucs.py                                    # work/models/htdemucs_fp16.onnx, 108 MB
.venv/Scripts/python export/structure.py --folds 1                          # structure1.onnx
git clone --depth 1 https://github.com/jayg996/BTC-ISMIR19 work/btc
.venv/Scripts/python export/chords.py work/btc                              # chords.onnx
curl -L -o work/models/clap_q8.onnx https://huggingface.co/Xenova/clap-htsat-unfused/resolve/main/onnx/audio_model_quantized.onnx
.venv/Scripts/python export/pack.py                                         # the three small ones as .ort, which open far faster
```

`npm run dev` and `npm run build` in `frontend` copy them to `public/models`. To host them elsewhere set `NEXT_PUBLIC_MODEL_BASE`.

## Benchmarks

```
.venv/Scripts/python datasets/fetch.py rwc giantsteps
bash node/queue.sh rwc                                        # split, features
node node/activations.mts work/rwc/features structure1
node bench/run.mts work/rwc/features work/rwc/results
.venv/Scripts/python bench/score.py rwc work/rwc/results
.venv/Scripts/python train/key.py                             # cross-validates the key model, then writes its weights
.venv/Scripts/python bench/owner.py <folder with SAVE LABELS files>
```

## Match library

```
.venv/Scripts/python library/fetch.py plan 3200 && .venv/Scripts/python library/fetch.py audio
.venv-cuda/Scripts/python library/split.py --watch            # split and fingerprint
node library/embed.mts                                        # tempo and key, deletes the audio as it goes
.venv/Scripts/python library/build.py                         # tests it, then writes frontend/public/library
```

## Without choking the computer

`capped.ps1 -Limit 90 -Own 60 -Command "..."` runs anything heavy under a hard processor limit for the whole computer. Whatever other
programs need comes off this job's share, once a second.

## Checks

| | |
|---|---|
| `tests/parity.mts`, `tests/reference.py` | the engine against the original PyTorch models |
| `tests/dna.mts`, `tests/dna.py` | fingerprints against the reference CLAP |
| `tests/labels.mts` | how the order of the electronic section labels was recovered |
| `tests/solo.mts`, `tests/solo.py`, `tests/hits.py` | what a soloed layer goes through when it is stretched |
| `tests/cloud_local.py` | the cloud service on this computer, with the real splitter |
| `harness/with-app.mjs harness/app.mjs <song>` | a first visit in a clean Chrome: demo, drop a song, split, crate, reopen |
| `harness/with-app.mjs harness/mash.mjs` | the mashup: the demo pair, the deck turned over to the beat, two songs from an account on a phone, swap, and the clip |
| `harness/with-app.mjs harness/last.mjs` | account, sign-out, deletion, shared link, recorded clip |
| `harness/with-app.mjs harness/sizes.mjs` | does everything fit, at 16 window sizes |
| `harness/with-app.mjs harness/media.mjs` | the pictures in the README |
