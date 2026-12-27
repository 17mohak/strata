"""Decode audio to 44.1 kHz stereo WAV: decode.py <out dir> <file...>"""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def one(f):
    f = Path(f)
    dst = out / f"{f.stem}.wav"
    if dst.exists():
        return
    try:
        x, sr = sf.read(f, dtype="float32", always_2d=True)
    except Exception as e:
        print("cannot decode", f.name, e)
        return
    x = np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]
    if sr != 44100:
        x = librosa.resample(x.T, orig_sr=sr, target_sr=44100).T
    sf.write(dst, np.clip(x, -1, 1), 44100, subtype="PCM_16")


with ThreadPoolExecutor(4) as ex:
    list(ex.map(one, sys.argv[2:]))
