"""Encode a song's four stems as Opus for the web: pack_demo.py <stems dir> <id> <out dir>"""
import sys
from fractions import Fraction
from pathlib import Path

import av
import librosa
import numpy as np

src, song, out = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
RATE = {"drums": 128000, "bass": 80000, "other": 112000, "vocals": 96000}
for stem, rate in RATE.items():
    x = np.fromfile(src / f"{song}.{stem}.s16", "<i2").reshape(-1, 2).T.astype("f4") / 32767
    y = librosa.resample(x, orig_sr=44100, target_sr=48000, res_type="soxr_hq")
    with av.open(str(out / f"{stem}.ogg"), "w", format="ogg") as f:
        s = f.add_stream("libopus", rate=48000, layout="stereo")
        s.bit_rate = rate
        for at in range(0, y.shape[1], 960):
            part = y[:, at : at + 960]
            if part.shape[1] < 960:
                part = np.pad(part, ((0, 0), (0, 960 - part.shape[1])))
            fr = av.AudioFrame.from_ndarray(np.ascontiguousarray(np.clip(part, -1, 1).T.reshape(1, -1).astype("f4")), format="flt", layout="stereo")
            fr.sample_rate, fr.pts, fr.time_base = 48000, at, Fraction(1, 48000)
            f.mux(s.encode(fr))
        f.mux(s.encode(None))
print(song, {p.name: f"{p.stat().st_size / 1e6:.1f} MB" for p in sorted(out.glob("*.ogg"))})
