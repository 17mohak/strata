"""Decode clips to 44.1 kHz mono int16 for the key features: mono.py <audio dir> <out dir>"""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

src, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)


def one(f):
    dst = out / f"{f.stem}.s16"
    if dst.exists():
        return
    try:
        x, sr = sf.read(f, dtype="float32", always_2d=True)
    except Exception as e:
        return print("cannot decode", f.name, e)
    x = x.mean(1)
    if sr != 44100:
        x = librosa.resample(x, orig_sr=sr, target_sr=44100)
    part = dst.with_suffix(".part")
    (np.clip(x, -1, 1) * 32767).astype("<i2").tofile(part)
    part.rename(dst)


with ThreadPoolExecutor(3) as ex:
    list(ex.map(one, sorted(src.glob("*.mp3"))))
