"""Split the library clips on an NVIDIA GPU: split.py [--watch]. Offline work only; the app never runs this.

Takes the middle 21.8 s of each clip (three model windows) and writes mono int16 layers, drums, bass, other and
vocals one after another, to work/library/stems/<id>.s16. embed.mts turns them into fingerprints and deletes them.
"""
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from demucs.pretrained import get_model

WORK = Path(__file__).resolve().parent.parent / "work" / "library"
SEG, STEP = 343980, int(343980 * 0.9)
LEN = SEG + 2 * STEP
for d in ("stems", "seen"):
    (WORK / d).mkdir(exist_ok=True)
model = get_model("htdemucs").models[0].eval().cuda()
ramp = torch.minimum(torch.arange(1, SEG + 1), torch.arange(SEG, 0, -1)).float().cuda() / (SEG / 2)
idle, n, t0 = 0, 0, time.time()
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
        tmp = WORK / "stems" / f"{f.stem}.part"
        (y * 32767).round().short().cpu().numpy().astype("<i2").tofile(tmp)
        tmp.rename(WORK / "stems" / f"{f.stem}.s16")
        (WORK / "seen" / f.stem).write_text("ok")
        f.unlink()
        n += 1
        if n % 50 == 0:
            print(n, "clips,", round((time.time() - t0) / n, 2), "s each", flush=True)
print("finished", n)
