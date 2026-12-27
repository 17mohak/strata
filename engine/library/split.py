"""Split and fingerprint the library clips on an NVIDIA GPU: split.py [--watch] [--gentle]. Offline work only; the app never runs this.

Takes the middle 21.8 s of each clip (three model windows) and writes mono int16 layers, drums, bass, other and
vocals one after another, to work/library/stems/<id>.s16, and four CLAP embeddings to work/library/dna/<id>.f32.
embed.mts then finds tempo and key with the shipping engine and deletes the audio. The fingerprint follows
frontend/lib/engine/dna.ts step by step: same windows, same model, same averaging. check() compares the two.
"""
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio
from demucs.pretrained import get_model
from transformers import ClapModel

WORK = Path(__file__).resolve().parent.parent / "work" / "library"
SEG, STEP = 343980, int(343980 * 0.9)
LEN = SEG + 2 * STEP
for d in ("stems", "seen", "dna"):
    (WORK / d).mkdir(exist_ok=True)
model = get_model("htdemucs").models[0].eval().cuda()
ramp = torch.minimum(torch.arange(1, SEG + 1), torch.arange(SEG, 0, -1)).float().cuda() / (SEG / 2)
clap = ClapModel.from_pretrained("laion/clap-htsat-unfused").eval().cuda()
up = torchaudio.transforms.Resample(44100, 48000, lowpass_filter_width=16).cuda()
fbank = torchaudio.functional.melscale_fbanks(513, 50.0, 14000.0, 64, 48000, norm="slaney", mel_scale="slaney").cuda()
hann = torch.hann_window(1024).cuda()


def fingerprint(y, windows=2):
    """(4, samples) at 44.1 kHz -> (4, 512); zeros where a layer is not really there"""
    secs = y.shape[1] // 44100
    e = y[:, : secs * 44100].reshape(4, secs, 44100).pow(2).mean(2).cpu().numpy()
    picks, rms = [], []
    for k in range(4):
        c = np.concatenate([[0], np.cumsum(e[k])])
        free, starts = set(range(max(1, secs - 9))), []
        while free and len(starts) < windows:
            s = max(sorted(free), key=lambda s: c[min(secs, s + 10)] - c[s])
            if not starts:
                rms.append(((c[min(secs, s + 10)] - c[s]) / min(secs, 10)) ** 0.5)
            starts.append(s)
            free -= {f for f in free if abs(f - s) < 10}
        picks.append(starts)
    top, out = max(*rms, 1e-6), torch.zeros(4, 512, device="cuda")
    jobs = [(k, s) for k in range(4) if rms[k] > top * 0.02 for s in picks[k]]
    x = up(torch.stack([y[k, s * 44100 : (s + 10) * 44100] for k, s in jobs]))[:, :480000]
    x = torch.nn.functional.pad(x, (0, 480000 - x.shape[1]))
    spec = torch.stft(x, 1024, 480, window=hann, center=True, pad_mode="reflect", return_complex=True).abs().pow(2)
    mel = 10 * torch.log10(torch.clamp(spec.transpose(1, 2) @ fbank, min=1e-10))
    v = clap.get_audio_features(input_features=mel[:, None], is_longer=torch.zeros(len(jobs), 1, dtype=torch.bool, device="cuda"))
    v = torch.nn.functional.normalize(v if isinstance(v, torch.Tensor) else v.pooler_output, dim=1)
    for (k, _), e_ in zip(jobs, v):
        out[k] += e_
    return torch.nn.functional.normalize(out, dim=1)


idle, n, t0 = 0, 0, time.time()
began = time.time()
while True:
    todo = [f for f in sorted((WORK / "audio").glob("*.mp3")) if not (WORK / "seen" / f.stem).exists()]
    if not todo:
        idle += 1
        if "--watch" not in sys.argv or idle > 60:
            break
        time.sleep(5)
        continue
    idle = 0
    for f in todo:
        if "--gentle" in sys.argv:  # rest as long as the last clip took, so the graphics card is idle half the time
            time.sleep(min(6.0, time.time() - began))
        began = time.time()
        while len(list((WORK / "stems").glob("*.s16"))) > 60:  # let the CPU half catch up instead of filling the disk
            time.sleep(1)
        try:
            x, sr = sf.read(f, dtype="float32", always_2d=True)
            x = torch.from_numpy((np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]).T.copy())
            if sr != 44100:
                x = torch.nn.functional.interpolate(x[None], scale_factor=44100 / sr, mode="linear")[0]
            if x.shape[1] < LEN or x.abs().max() < 0.02:
                raise ValueError("too short or silent")
        except Exception as e:
            (WORK / "seen" / f.stem).write_text(str(e))
            f.unlink()
            continue
        at = (x.shape[1] - LEN) // 2
        x = x[:, at : at + LEN].cuda()
        mix = x.mean(0)
        x = (x - mix.mean()) / (mix.std() + 1e-8)
        acc, w = torch.zeros(4, 2, LEN, device="cuda"), torch.zeros(LEN, device="cuda")
        with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
            y = model(torch.stack([x[:, s : s + SEG] for s in (0, STEP, 2 * STEP)])).float()
        for k, s in enumerate((0, STEP, 2 * STEP)):
            acc[..., s : s + SEG] += y[k] * ramp
            w[s : s + SEG] += ramp
        y = ((acc / w).mean(1) * mix.std() + mix.mean() / 4).clamp(-1, 1)
        with torch.no_grad():
            fingerprint(y).cpu().numpy().astype("<f4").tofile(WORK / "dna" / f"{f.stem}.f32")
        tmp = WORK / "stems" / f"{f.stem}.part"
        (y * 32767).round().short().cpu().numpy().astype("<i2").tofile(tmp)
        tmp.rename(WORK / "stems" / f"{f.stem}.s16")
        (WORK / "seen" / f.stem).write_text("ok")
        f.unlink()
        n += 1
        if n % 50 == 0:
            print(n, "clips,", round((time.time() - t0) / n, 2), "s each", flush=True)
print("finished", n)
