"""Bulk separation on an NVIDIA GPU with the original PyTorch model, for offline work only.

The shipping engine is the TypeScript one; tests/parity.mts shows the two agree to 35 dB or better,
far below what the analysis can notice. Writes <id>.<stem>.s16 (interleaved stereo int16) or, with
--flac, compact files. Usage: separate_cuda.py <audio dir> <out dir> [limit]
"""
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from demucs.pretrained import get_model

src, out = Path(sys.argv[1]), Path(sys.argv[2])
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 10**9
out.mkdir(parents=True, exist_ok=True)
model = get_model("htdemucs").models[0].eval().cuda()
SEG, STEP, BATCH = 343980, int(343980 * 0.9), 4
ramp = torch.minimum(torch.arange(1, SEG + 1), torch.arange(SEG, 0, -1)).float().cuda() / (SEG / 2)
todo = [f for f in sorted(src.iterdir()) if f.suffix in (".wav", ".mp3", ".flac") and not (out / f"{f.stem}.vocals.s16").exists()][:limit]
audio = wall = 0.0
for k, f in enumerate(todo):
    try:
        x, sr = sf.read(f, dtype="float32", always_2d=True)
    except Exception as e:
        print(f.name, "unreadable", e, flush=True)
        continue
    assert sr == 44100, f
    x = torch.from_numpy((np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]).T.copy()).cuda()
    t0, n = time.time(), x.shape[1]
    ref = x.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    x = (x - mean) / std
    starts = list(range(0, max(1, n - SEG + STEP), STEP)) if n > SEG else [0]
    starts = [min(s, max(0, n - SEG)) for s in starts]
    acc, w = torch.zeros(4, 2, max(n, SEG), device="cuda"), torch.zeros(max(n, SEG), device="cuda")
    with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
        for i in range(0, len(starts), BATCH):
            part = starts[i : i + BATCH]
            y = model(torch.stack([torch.nn.functional.pad(x[:, s : s + SEG], (0, max(0, SEG - (n - s)))) for s in part])).float()
            for s, yy in zip(part, y):
                acc[..., s : s + SEG] += yy * ramp
                w[s : s + SEG] += ramp
    y = (acc / w)[..., :n] * std + mean / 4
    pcm = (y.clamp(-1, 1) * 32767).round().short().cpu().numpy()
    torch.cuda.synchronize()
    audio += n / 44100
    wall += time.time() - t0
    for name, z in zip(("drums", "bass", "other", "vocals"), pcm):
        z.T.astype("<i2").tofile(out / f"{f.stem}.{name}.s16")
    if k < 2 or k % 10 == 9:
        print(f"{k + 1}/{len(todo)} {f.stem} {audio / wall:.1f}x real time", flush=True)
print("finished", f"{audio / max(wall, 1e-9):.1f}x real time", flush=True)
