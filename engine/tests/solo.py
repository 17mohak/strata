"""What a listener could notice when one layer of a stretched song is soloed: solo.py <song id...>

Reads tests/solo.mts output. Rubber Band (through ffmpeg), given the layer alone, is the yardstick. Nobody listened: every
number here is measured. Clips for listening are written to work/solo/clips.
"""
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

D, SR = Path("work/solo"), 44100
(D / "clips").mkdir(exist_ok=True)
db = lambda p: 10 * np.log10(p + 1e-12)
rd = lambda song, layer, v: np.stack([np.fromfile(D / f"{song}.{layer}{c}.{v}.f32", "<f4") for c in (0, 1)])


def ff(x, chain):
    r = subprocess.run([str(Path("work/ffbin/ffmpeg.exe").resolve()), "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-af", chain, "-f", "f32le", "-"], input=x.T.astype("<f4").tobytes(), capture_output=True, check=True)
    return np.frombuffer(r.stdout, "<f4").reshape(-1, 2).T


def cuts(read):
    """(output frame, length of the handover, jump in frames) of every splice"""
    off = np.abs(np.diff(read) - 1) > 0.004
    edge = np.flatnonzero(np.diff(np.concatenate([[0], off.astype(int), [0]])))
    out = []
    for a, b in zip(edge[::2], edge[1::2]):
        if out and a - (out[-1][0] + out[-1][1]) < 64:
            a = out.pop()[0]
        out.append((a, b - a, (read[min(b + 1, len(read) - 1)] - read[a]) - (min(b + 1, len(read) - 1) - a)))
    return [c for c in out if c[0] > 64 and abs(c[2]) > 2]


def dips(x, read, floor):
    """Level lost in the middle of each handover, dB, because the two pieces of this layer do not line up."""
    out = []
    for a, n, jump in cuts(read):
        i, j = int(round(read[a - 32])) + 32, int(round(read[a - 32] + jump)) + 32
        if min(i, j) < 0 or max(i, j) + n >= len(x) or n < 64:
            continue
        p, q = x[i : i + n], x[j : j + n]
        e = (np.mean(p**2) + np.mean(q**2)) / 2
        if db(e) > floor:
            out.append(db(np.mean(((p + q) / 2) ** 2)) - db(e))
    return np.array(out)


def pitch(x):
    f, v, _ = librosa.pyin(librosa.resample(x, orig_sr=SR, target_sr=22050), fmin=80, fmax=900, sr=22050, frame_length=2048, hop_length=128)
    return np.where(v, f, np.nan)


def cents(f0, f1, ratio):
    t = np.arange(len(f1)) * ratio
    ok = t < len(f0) - 1
    a = f0[np.round(t[ok]).astype(int)]
    c = 1200 * np.log2(f1[ok] / a)
    both = ~np.isnan(c)
    lost = np.mean(np.isnan(f1[ok]) & ~np.isnan(a)) / max(1e-9, np.mean(~np.isnan(a)))
    c = c[both]
    return np.median(np.abs(c)), np.percentile(np.abs(c), 95), 100 * lost


def mel(x, hop):
    return db(librosa.feature.melspectrogram(y=x, sr=SR, n_fft=2048, hop_length=hop, n_mels=64, fmin=60, fmax=14000))


def colour(x, y, ratio):
    """Mean difference between the spectrograms once time is mapped back, dB, over what is audible."""
    a, b = mel(x, 256), mel(y, 256)
    best = 1e9
    for lag in range(-10, 11):  # ffmpeg's filters start a little early or late
        t = np.round((np.arange(b.shape[1]) + lag) * ratio).astype(int)
        ok = (t >= 0) & (t < a.shape[1])
        A, B = a[:, t[ok]], b[:, ok]
        m = A > a.max() - 45
        best = min(best, np.abs(A - B)[m].mean())
    return best


def attacks(x):
    e = librosa.onset.onset_strength(y=x, sr=SR, hop_length=128, n_fft=1024)
    f = librosa.onset.onset_detect(onset_envelope=e, sr=SR, hop_length=128, delta=0.12, wait=6, backtrack=False)
    lvl = np.array([np.sqrt(np.mean(x[max(0, i * 128 - 128) : i * 128 + 900] ** 2)) for i in f])
    keep = lvl > 0.08 * (lvl.max() if len(lvl) else 1)
    return f[keep] * 128 / SR


def hits(a, b, ratio, tol=0.02):
    goal = a / ratio
    gone = [g for g in goal if len(b) == 0 or np.min(np.abs(b - g)) > tol]
    extra = [h for h in b if np.min(np.abs(goal - h)) > tol]
    return len(gone), len(extra)


def main():
    print("cuts".ljust(26), "all/s   back/s (median ms)   forward/s (median ms)   travelled ms/s, needed ms/s")
    for song in sys.argv[1:]:
        for ratio in (0.92, 1.06):
            read = np.fromfile(D / f"{song}.read.{ratio}.f64", "<f8")
            j, s = np.array([c[2] for c in cuts(read)]) / SR * 1000, len(read) / SR
            b, f = -j[j < 0], j[j > 0]
            print(f"{song} x{ratio}".ljust(26), f"{len(j) / s:5.1f} {len(b) / s:8.1f} ({np.median(b):4.1f}) {len(f) / s:14.1f} ({np.median(f):4.1f}) {np.abs(j).sum() / s:14.0f}, {abs(ratio - 1) * 1000:.0f}")
    print()
    print("voice alone".ljust(26), "cuts/s  active  dip>6dB  worst | pitch off, cents: median  95%  lost% | spectrum off, dB: ours  RubberBand  atempo")
    total = []
    for song in sys.argv[1:]:
        v = rd(song, "vocals", "src")
        vm = v.mean(0)
        f0 = pitch(vm)
        for ratio in (0.92, 1.06):
            y, read = rd(song, "vocals", ratio), np.fromfile(D / f"{song}.read.{ratio}.f64", "<f8")
            d = dips(vm, read, db(np.mean(vm**2)) - 25)
            rb, at = ff(v, f"rubberband=tempo={ratio}"), ff(v, f"atempo={ratio}")
            with ThreadPoolExecutor(2) as ex:
                c, cr = [cents(f0, f, ratio) for f in ex.map(pitch, (y.mean(0), rb.mean(0)))]
            total.append((len(d), int((d < -6).sum())))
            print(f"{song} x{ratio}".ljust(26), f"{len(cuts(read)) / (len(read) / SR):6.1f} {len(d):7d} {(d < -6).sum():8d} {d.min():7.1f} |{c[0]:28.1f} {c[1]:5.0f} {c[2]:5.0f}% (RubberBand {cr[0]:.1f}, {cr[1]:.0f}, {cr[2]:.0f}%) |{colour(vm, y.mean(0), ratio):22.1f} {colour(vm, rb.mean(0), ratio):11.1f} {colour(vm, at.mean(0), ratio):7.1f}", flush=True)
            for name, z in (("ours", y), ("rubberband", rb)):
                sf.write(D / "clips" / f"{song} voice {ratio} {name}.wav", np.clip(z.T, -1, 1), SR, subtype="PCM_16")
        sf.write(D / "clips" / f"{song} voice original.wav", np.clip(v.T, -1, 1), SR, subtype="PCM_16")
    n, bad = np.sum(total, 0)
    print(f"{bad} of {n} cuts during singing lose more than 6 dB ({100 * bad / n:.1f}%)\n")

    print("drums alone".ljust(26), "hits  missing  doubled (RubberBand) | cuts in 10 ms after a hit | tail dips>6dB | spectrum off, dB: ours  RubberBand  atempo")
    for song in sys.argv[1:]:
        v = rd(song, "drums", "src")
        vm = v.mean(0)
        a = attacks(vm)
        for ratio in (0.92, 1.06):
            y, read = rd(song, "drums", ratio), np.fromfile(D / f"{song}.read.{ratio}.f64", "<f8")
            rb, at = ff(v, f"rubberband=tempo={ratio}"), ff(v, f"atempo={ratio}")
            inside = [x for x in a if x < len(read) * ratio / SR - 0.05]
            g, h = hits(np.array(inside), attacks(y.mean(0)), ratio), hits(np.array(inside), attacks(rb.mean(0)), ratio)
            near = sum(1 for p, n_, _ in cuts(read) if any(0 <= p / SR - x / ratio < 0.010 for x in a))
            d = dips(vm, read, db(np.mean(vm**2)) - 30)
            print(f"{song} x{ratio}".ljust(26), f"{len(inside):4d} {g[0]:8d} {g[1]:8d}  ({h[0]}, {h[1]}) |{near:27d} |{(d < -6).sum():8d} of {len(d):3d} |{colour(vm, y.mean(0), ratio):22.1f} {colour(vm, rb.mean(0), ratio):11.1f} {colour(vm, at.mean(0), ratio):7.1f}", flush=True)
            for name, z in (("ours", y), ("rubberband", rb)):
                sf.write(D / "clips" / f"{song} drums {ratio} {name}.wav", np.clip(z.T, -1, 1), SR, subtype="PCM_16")
        sf.write(D / "clips" / f"{song} drums original.wav", np.clip(v.T, -1, 1), SR, subtype="PCM_16")


if __name__ == "__main__":
    main()
