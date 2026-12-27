"""Train the key estimator: one linear scorer, shared by all twelve transpositions.

  key.py            cross-validated accuracy on the GiantSteps key clips, then weights for the app
  key.py --dry      accuracy only

Input: node/keyfeatures.mts output (192 numbers per clip: bass and treble pitch profiles, chord profile).
Every clip is rotated to all twelve candidate tonics, so the model sees each clip in every key and cannot
prefer the keys that happen to be common in the training set.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import torch

HERE = Path(__file__).resolve().parent
WORK = HERE.parent / "work"
OUT = HERE.parent.parent / "frontend" / "lib" / "engine" / "keymodel.ts"
PITCH = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}


def parse(text):
    m = re.fullmatch(r"\s*([A-G][#b]?)\s+(major|minor)\s*", text)
    return (PITCH[m[1]], int(m[2] == "minor")) if m else None


def rotations(f):
    """(192,) -> (12, 192): the features as seen from each candidate tonic. Mirrors rotate() in harmony.ts."""
    p, c = f[:24].reshape(2, 12), f[24:].reshape(12, 14)
    return np.stack([np.concatenate([np.roll(p, -t, 1).ravel(), np.roll(c, -t, 0).ravel()]) for t in range(12)])


def load(features, keys):
    rows = [(i, np.array(f, np.float32), keys[i]) for i, f in features.items() if keys.get(i)]
    X = np.stack([rotations(f) for _, f, _ in rows])
    y = np.array([t * 2 + m for _, _, (t, m) in rows])
    return [i for i, _, _ in rows], X, y


def giantsteps():
    keys = {f.name.removesuffix(".key"): parse(f.read_text()) for f in (WORK / "giantsteps/key/annotations/key").glob("*.key")}
    return load(json.loads((WORK / "giantsteps/keyfeatures.json").read_text()), keys)


def mtg():
    file = WORK / "gsmtg/keyfeatures.json"
    if not file.exists():
        return None
    keys = {}
    for line in (WORK / "gsmtg/annotations/annotations.txt").read_text(encoding="utf8").splitlines()[1:]:
        i, key, sure = (line.split("\t") + ["", ""])[:3]
        if sure.strip() == "2":  # the annotators' own "certain" mark
            keys[f"{i}.LOFI"] = parse(key)
    return load(json.loads(file.read_text()), keys)


def fit(X, y, l2_pitch=2e-3, l2_chord=6e-3, steps=400):
    X, y = torch.tensor(X), torch.tensor(y)
    w, b = torch.zeros(192, 2, requires_grad=True), torch.zeros(2, requires_grad=True)
    scale = torch.cat([torch.full((24,), 40.0), torch.full((168,), 20.0)])[:, None]
    opt = torch.optim.LBFGS([w, b], max_iter=steps, line_search_fn="strong_wolfe")

    def closure():
        opt.zero_grad()
        s = (X @ (w * scale) + b).reshape(len(X), 24)
        loss = torch.nn.functional.cross_entropy(s, y) + l2_pitch * (w[:24] ** 2).sum() + l2_chord * (w[24:] ** 2).sum()
        loss.backward()
        return loss

    opt.step(closure)
    return (w * scale).detach().numpy(), b.detach().numpy()


def scores(X, model):
    return (X @ model[0] + model[1]).reshape(len(X), 24)


def relation(truth, guess):
    """MIREX: same 1, fifth 0.5, relative 0.3, parallel 0.2."""
    t, m = divmod(truth, 2)
    u, n = divmod(guess, 2)
    if truth == guess:
        return "right"
    if m == n and (u - t) % 12 in (5, 7):
        return "fifth"
    if m != n and u == (t + (3 if m else 9)) % 12:
        return "relative"
    if m != n and t == u:
        return "parallel"
    return "other"


WEIGHT = {"right": 1, "fifth": 0.5, "relative": 0.3, "parallel": 0.2, "other": 0}


def report(name, y, s):
    p = np.exp(s - s.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    guess, conf = s.argmax(1), p.max(1)
    r = [relation(int(a), int(b)) for a, b in zip(y, guess)]
    print(f"{name}: {len(y)} clips, right {np.mean([x == 'right' for x in r]):.3f}, MIREX {np.mean([WEIGHT[x] for x in r]):.3f}, " + ", ".join(f"{k} {r.count(k)}" for k in WEIGHT if k != "right"))
    right = guess == y
    for lo, hi in [(0, 0.3), (0.3, 0.4), (0.4, 0.5), (0.5, 0.6), (0.6, 0.7), (0.7, 0.8), (0.8, 0.9), (0.9, 1.01)]:
        k = (conf >= lo) & (conf < hi)
        if k.any():
            print(f"    says {lo:.1f}-{min(hi, 1):.1f}: {k.sum():4d} clips, right {right[k].mean():.2f}")
    return right.mean()


def KEYMODEL():
    """The weights in keymodel.ts as (192, 2) and (2,), for scoring offline."""
    s = OUT.read_text(encoding="utf8")
    get = lambda k: np.array(json.loads(re.search(rf"{k}: (\[[^\]]*\])", s)[1]), np.float32)
    return np.stack([get("major"), get("minor")], 1), get("bias")


def folds(ids, k=10):
    return np.random.default_rng(7).permutation(len(ids)) % k


if __name__ == "__main__":
    ids, X, y = giantsteps()
    extra = mtg()
    PROFILE = [np.array(p) for p in ([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])]
    w = np.zeros((192, 2), np.float32)
    for m, p in enumerate(PROFILE):
        w[:12, m] = 10 * (p - p.mean()) / np.sqrt(((p - p.mean()) ** 2).sum())
    report("textbook profiles (before)", y, scores(X, (w, np.zeros(2, np.float32))))
    fold = folds(ids)
    best = None
    for lp, lc in [(5e-4, 2e-3), (2e-3, 6e-3), (4e-3, 1.2e-2), (8e-3, 3e-2), (2e-3, 1e3)]:
        s = np.zeros((len(y), 24), np.float32)
        for k in range(10):
            tr = fold != k
            A, b = (X[tr], y[tr]) if extra is None else (np.concatenate([X[tr], extra[1]]), np.concatenate([y[tr], extra[2]]))
            s[~tr] = scores(X[~tr], fit(A, b, lp, lc))
        acc = report(f"10-fold, l2 {lp:g} / {lc:g}", y, s)
        if best is None or acc > best[0]:
            best = (acc, lp, lc, s)
    if extra is not None and len(extra[2]) >= 200:
        for lp, lc in [(2e-3, 6e-3), (4e-3, 1.2e-2), (8e-3, 3e-2)]:
            report(f"trained on {len(extra[2])} other clips only, l2 {lp:g} / {lc:g}", y, scores(X, fit(extra[1], extra[2], lp, lc)))
    print("best", best[:3])
    if "--dry" not in sys.argv:
        A, b = (X, y) if extra is None else (np.concatenate([X, extra[1]]), np.concatenate([y, extra[2]]))
        W, bias = fit(A, b, best[1], best[2])
        arr = lambda v: "[" + ", ".join(f"{x:.3f}".rstrip("0").rstrip(".") for x in v) + "]"
        OUT.write_text(
            'import type { KeyModel } from "./harmony.ts";\n\n'
            f"/** Written by engine/train/key.py: a linear scorer shared by all twelve transpositions, trained on {len(b)} clips. */\n"
            f"export const KEY_MODEL: KeyModel = {{\n  major: {arr(W[:, 0])},\n  minor: {arr(W[:, 1])},\n  bias: {arr(bias)},\n}};\n",
            encoding="utf8", newline="\n")
        print("wrote", OUT)
