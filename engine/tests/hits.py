"""Exact count from the cut trace: how often is each drum hit played, and is its attack whole? hits.py <song id...>"""
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, "tests")
sys.argv, songs = sys.argv[:1], sys.argv[1:]
from solo import SR, attacks, cuts, db, dips, rd  # noqa: E402

D = Path("work/solo")
tot = {0.92: [0, 0, 0, 0, 0], 1.06: [0, 0, 0, 0, 0]}
for song in songs:
    x = rd(song, "drums", "src").mean(0)
    env = np.sqrt(np.convolve(x**2, np.ones(44) / 44, "same"))
    hits = []
    for t in attacks(x):
        a = max(0, int(t * SR) - 900)
        w = env[a : a + 1500]
        i = a + int(np.argmax(w > 0.25 * w.max()))  # where the hit really starts
        if not hits or i - hits[-1][0] > 0.03 * SR:
            hits.append((i, w.max()))
    top = np.percentile([h[1] for h in hits], 95)
    for ratio in (0.92, 1.06):
        read = np.fromfile(D / f"{song}.read.{ratio}.f64", "<f8")
        c = {"loud": [0, 0, 0, 0], "quiet": [0, 0, 0, 0]}
        for i, lvl in hits:
            if i > read.max() - SR * 0.1 or i < 2000:
                continue
            k = c["loud" if lvl > 0.25 * top else "quiet"]
            at = np.flatnonzero(np.diff((read >= i).astype(int)) == 1)  # moments the trace passes the hit going forward
            whole = sum(1 for p in at if p + 441 < len(read) and p >= 22 and abs(read[p + 441] - read[p] - 441) < 2 and abs(read[p] - read[p - 22] - 22) < 2)
            k[0] += 1
            k[1] += len(at) == 0
            k[2] += len(at) > 1
            k[3] += whole == 0 and len(at) > 0
        print(f"{song} x{ratio}: loud hits {c['loud'][0]}, skipped {c['loud'][1]}, played twice {c['loud'][2]}, cut within 0.5 ms before to 10 ms after {c['loud'][3]} | quiet hits {c['quiet'][0]}, skipped {c['quiet'][1]}, twice {c['quiet'][2]}, cut {c['quiet'][3]}")
print()
for song in songs:
    v = rd(song, "vocals", "src").mean(0)
    for ratio in (0.92, 1.06):
        r = [dips(v, np.fromfile(D / f"{song}.{n}.{ratio}.f64", "<f8"), db(np.mean(v**2)) - 25) for n in ("read", "read-voice")]
        print(f"{song} x{ratio}: voice cuts losing over 6 dB: with all layers {(r[0] < -6).sum()} of {len(r[0])}, median {np.median(r[0]):.1f} dB | fed the voice alone {(r[1] < -6).sum()} of {len(r[1])}, median {np.median(r[1]):.1f} dB")
