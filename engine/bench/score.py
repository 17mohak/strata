"""Score bench/run.mts output against public annotations with mir_eval.

  score.py rwc <results dir>          beats, downbeats, tempo, sections, chords
  score.py giantsteps <results dir>   key and tempo
"""
import json
import re
import sys
import warnings
from pathlib import Path

import mir_eval
import numpy as np

warnings.filterwarnings("ignore")
WORK = Path(__file__).resolve().parent.parent / "work"
SHORT = {"": "maj", "m": "min", "6": "maj6", "m6": "min6", "m7": "min7", "mMaj7": "minmaj7", "m7b5": "hdim7"}


def harte(label):
    if label == "N":
        return "N"
    root, q = re.match(r"([A-G]#?)(.*)", label).groups()
    return f"{root}:{SHORT.get(q, q)}"


fixed = []


def legal(label):
    """The annotations hold a few typing errors such as `E:7(`. Trim to the longest legal label; keep count."""
    for end in range(len(label), 0, -1):
        try:
            mir_eval.chord.validate_chord_label(label[:end])
        except mir_eval.chord.InvalidChordException:
            continue
        if end < len(label):
            fixed.append(label)
        return label[:end]
    fixed.append(label)
    return "X"  # unscorable; mir_eval leaves it out


def table(title, rows):
    print(f"\n{title}")
    for name, v in rows:
        v = np.asarray(v, float)
        print(f"  {name:44s} {np.nanmean(v):6.3f}   median {np.nanmedian(v):6.3f}   worst tenth {np.nanpercentile(v, 10):6.3f}   n={np.sum(~np.isnan(v))}")


def rwc(res):
    ann, arc = WORK / "rwc/annotations/01_annotations_preprocessed", WORK / "rwc/archive/AIST_RWC-MDB-P-2001_CHORUS"
    s = {k: [] for k in ("beat", "beat_o", "down", "tempo1", "tempo4", "b05", "b3", "bar", "root", "majmin", "sev", "steady")}
    detail, offsets = [], []
    for f in sorted(res.glob("*.json")):
        r = json.loads(f.read_text())
        t = np.genfromtxt(ann / f"beats/RWC-P/{f.stem}.csv", delimiter=";", skip_header=1)
        ref, down = t[:, 0], t[t[:, 1] == 1, 0]
        est, ed = np.array(r["beats"]), np.array(r["downbeats"])
        lo, hi = ref[0] - 0.1, ref[-1] + 0.1  # the annotation covers the music, not the silence around it
        est, ed = est[(est >= lo) & (est <= hi)], ed[(ed >= lo) & (ed <= hi)]
        s["beat"].append(mir_eval.beat.f_measure(ref, est))
        double = np.sort(np.concatenate([ref, (ref[1:] + ref[:-1]) / 2]))
        s["beat_o"].append(max(mir_eval.beat.f_measure(v, est) for v in (ref, double, ref[::2], ref[1::2])))
        s["down"].append(mir_eval.beat.f_measure(down, ed))
        near = [e - ref[np.argmin(abs(ref - e))] for e in est]
        offsets += [d for d in near if abs(d) < 0.07]
        # annotated beats are rounded to 10 ms, so read the tempo off the whole song, ignoring gaps
        gaps = np.diff(ref)
        bpm = 60 / gaps[abs(gaps - np.median(gaps)) < 0.1 * np.median(gaps)].mean()
        s["tempo1"].append(abs(r["bpm"] - bpm) <= 1)
        s["tempo4"].append(any(abs(r["bpm"] / (bpm * k) - 1) < 0.04 for k in (1, 2, 0.5)))
        s["steady"].append(r["steady"])
        lines = [x.split("\t") for x in (arc / f"RM-P{f.stem[-3:]}.CHORUS.TXT").read_text(errors="ignore").splitlines()]
        seg = np.array([[int(x[0]) / 100, int(x[1]) / 100] for x in lines if len(x) > 2 and x[0].strip().isdigit() and '"nothing"' not in x[2]])
        got = np.array([[a, b] for a, b, *_ in r["sections"]])
        got = np.clip(got, seg[0, 0], seg[-1, 1])
        got = got[got[:, 1] - got[:, 0] > 0.05]
        s["b05"].append(mir_eval.segment.detection(seg, got, window=0.5, trim=True)[2])
        s["b3"].append(mir_eval.segment.detection(seg, got, window=3, trim=True)[2])
        s["bar"].append(mir_eval.segment.detection(seg, got, window=float(np.median(np.diff(down))), trim=True)[2])
        c = np.genfromtxt(ann / f"chords/RWC-P/{f.stem}.csv", delimiter=";", skip_header=1, dtype=str)
        ri, rl = c[:, :2].astype(float), [legal(x.replace("*", "")) for x in c[:, 2]]
        ei, el = np.array([x[:2] for x in r["chords"]], float), [harte(x[2]) for x in r["chords"]]
        ei, el = mir_eval.util.adjust_intervals(ei, el, ri.min(), ri.max(), "N", "N")
        iv, a, b = mir_eval.util.merge_labeled_intervals(ri, rl, ei, el)
        d = mir_eval.util.intervals_to_durations(iv)
        for k, fn in (("root", mir_eval.chord.root), ("majmin", mir_eval.chord.majmin), ("sev", mir_eval.chord.sevenths)):
            s[k].append(mir_eval.chord.weighted_accuracy(fn(a, b), d))
        detail.append((f.stem, bpm, r["bpm"], s["beat"][-1], s["down"][-1], s["bar"][-1], s["majmin"][-1], r["confidence"]))
    table("RWC Popular (held out from every model used here)", [
        ("beat F (70 ms)", s["beat"]), ("beat F, half/double time forgiven", s["beat_o"]), ("downbeat F (70 ms)", s["down"]),
        ("tempo within 1 BPM", s["tempo1"]), ("tempo within 4%, octaves forgiven", s["tempo4"]), ("treated as steady", s["steady"]),
        ("section boundaries F, 0.5 s", s["b05"]), ("section boundaries F, 3 s", s["b3"]), ("section boundaries F, within 1 bar", s["bar"]),
        ("chord root", s["root"]), ("chord major/minor", s["majmin"]), ("chord sevenths", s["sev"])])
    o = np.array(offsets) * 1000
    print(f"  beat timing against annotation: median {np.median(o):+.1f} ms, spread {np.percentile(abs(o - np.median(o)), 68):.1f} ms")
    print(f"  annotation labels repaired: {len(fixed)} {sorted(set(fixed))}")
    if "-v" in sys.argv:
        for d in sorted(detail, key=lambda x: x[4]):
            print("  {} ref {:.1f} est {:.2f} beat {:.2f} down {:.2f} bound {:.2f} chord {:.2f} conf {:.2f}".format(*d))


PITCH = {n: i for i, ns in enumerate((("C",), ("C#", "Db"), ("D",), ("D#", "Eb"), ("E",), ("F",), ("F#", "Gb"), ("G",), ("G#", "Ab"), ("A",), ("A#", "Bb"), ("B",))) for n in ns}


def giantsteps(res):
    root, s = WORK / "giantsteps", {k: [] for k in ("exact", "mirex", "fifth", "rel", "par", "conf", "t1", "t2", "tb")}
    for f in sorted(res.glob("*.json")):
        r = json.loads(f.read_text())
        k = root / f"key/annotations/key/{f.stem}.key"
        if k.exists():
            tonic, mode = k.read_text().split()[:2]
            ref, est = (PITCH[tonic], mode), (r["key"]["tonic"], r["key"]["mode"])
            names = "C C# D D# E F F# G G# A A# B".split()
            s["mirex"].append(mir_eval.key.weighted_score(f"{names[ref[0]]} {ref[1]}", f"{names[est[0]]} {est[1]}"))
            s["exact"].append(ref == est)
            s["conf"].append(r["key"]["confidence"])
        t = root / f"tempo/annotations_v2/tempo/{f.stem}.bpm"
        if t.exists() and float(t.read_text().split()[0]) > 0:
            bpm = float(t.read_text().split()[0])
            s["tb"].append(abs(r["bpm"] - bpm) <= 1)
            s["t1"].append(abs(r["bpm"] / bpm - 1) < 0.04)
            s["t2"].append(any(abs(r["bpm"] / (bpm * m) - 1) < 0.04 for m in (1, 2, 3, 0.5, 1 / 3)))
    table("GiantSteps (2-minute EDM clips)", [
        ("key exact", s["exact"]), ("key, MIREX weighted", s["mirex"]), ("tempo within 1 BPM", s["tb"]), ("tempo within 4%", s["t1"]), ("tempo within 4%, octaves forgiven", s["t2"])])
    c, e = np.array(s["conf"]), np.array(s["exact"])
    if len(c):
        for lo, hi in ((0, 0.35), (0.35, 0.6), (0.6, 1.01)):
            m = (c >= lo) & (c < hi)
            print(f"  key when confidence is {lo:.2f} to {hi:.2f}: {e[m].mean() if m.any() else float('nan'):.2f} correct, n={m.sum()}")


{"rwc": rwc, "giantsteps": giantsteps}[sys.argv[1]](Path(sys.argv[2]))
