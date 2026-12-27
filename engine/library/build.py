"""Pack the fingerprints for the browser: build.py [--report]

Writes frontend/public/library: songs.json (title, artist, page, licence, tempo, key, place on the map), vectors.bin
(64 signed bytes per layer and song) and basis.bin (per layer: mean and 64 axes, float16). No audio, only numbers.
"""
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.manifold import TSNE

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "train"))
from key import KEYMODEL, rotations  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
W, OUT = ROOT / "work/library", ROOT.parent / "frontend/public/library"
LAYERS, D = ("drums", "bass", "other", "vocals"), 64
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def read():
    plan = json.loads((W / "plan.json").read_text(encoding="utf8"))
    songs, V = [], []
    for f in sorted((W / "dna").glob("*.json")):
        v = W / "dna" / f"{f.stem}.f32"
        if v.exists():
            songs.append({**plan[int(f.stem)], **json.loads(f.read_text())})
            V.append(np.fromfile(v, "<f4").reshape(4, 512))
    return songs, np.stack(V)


def squeeze(V):
    """Per layer: centre, keep the 64 strongest axes, back to unit length. Centring matters: raw CLAP vectors all lean one way."""
    on = np.linalg.norm(V, axis=2) > 0.5
    basis, Z = [], np.zeros((*V.shape[:2], D), np.float32)
    for k in range(4):
        x = V[on[:, k], k]
        mean = x.mean(0)
        axes = np.linalg.svd(x - mean, full_matrices=False)[2][:D]
        basis.append((mean, axes))
        Z[on[:, k], k] = unit((x - mean) @ axes.T)
    return Z, on, basis


def whole(Z, on, w=(1, 0.7, 1, 0.8)):
    """One vector per song: its layers side by side, the missing ones left out."""
    return unit((Z * np.array(w)[None, :, None] * on[..., None]).reshape(len(Z), -1))


def test(name, Z, songs):
    """How often is a song by the same artist, or of the same genre, among the ten nearest? Against chance."""
    has = np.linalg.norm(Z, axis=1) > 0.5
    Z, S = Z[has], [s for s, h in zip(songs, has) if h]
    artist, top = np.array([s["artist"] for s in S]), np.array([s["top"] for s in S])
    sim = Z @ Z.T
    np.fill_diagonal(sim, -9)
    near = np.argsort(-sim, 1)[:, :10]
    more = np.array([(artist == a).sum() > 1 for a in artist])
    hit = np.array([(artist[n] == a).any() for n, a in zip(near, artist)])[more].mean()
    n = len(S)
    luck = np.mean([1 - np.prod([1 - (c - 1) / (n - 1 - i) for i in range(10)]) for c in [(artist == a).sum() for a in artist[more]]])
    genre = np.mean(top[near] == top[:, None])
    print(f"  {name:22s} same artist in the ten nearest {hit:.3f} (chance {luck:.3f}, n={more.sum()}), same genre {genre:.3f} (chance {np.mean([(top == t).mean() for t in top]):.3f})")


if __name__ == "__main__":
    songs, V = read()
    Z, on, basis = squeeze(V)
    print(len(songs), "songs; layers present:", dict(zip(LAYERS, on.sum(0).tolist())))
    for k, name in enumerate(LAYERS):
        test(name + " raw", V[:, k], songs)
        test(name + f" centred, {D} axes", Z[:, k], songs)
    test("all layers", whole(Z, on), songs)
    rng = np.random.default_rng(0)
    test("shuffled (control)", whole(Z, on)[rng.permutation(len(Z))], songs)
    if "--report" in sys.argv:
        sys.exit()
    w, b = KEYMODEL()
    xy = TSNE(2, metric="cosine", perplexity=30, init="pca", random_state=4).fit_transform(whole(Z, on))
    xy = (xy - xy.min(0)) / (xy.max(0) - xy.min(0))
    names = json.loads((W / "licences.json").read_text())
    out = []
    for s, (x, y) in zip(songs, xy):
        r = rotations(np.array(s["key"], np.float32)) @ w + b
        r = r.reshape(-1)
        p = np.exp(r - r.max())
        out.append([s["title"], s["artist"], s["url"].replace("http://", "https://"), names[str(s["license"])], s["genre"], s["top"], round(s["bpm"], 2), round(s["beat"], 2), int(r.argmax()), round(float(1 / p.sum()), 2), round(float(x), 4), round(float(y), 4)])
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "songs.json").write_text(json.dumps({"fields": ["title", "artist", "url", "licence", "genre", "top", "bpm", "beat", "key", "keySure", "x", "y"], "songs": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    np.clip(np.round(Z * 127), -127, 127).astype(np.int8).tofile(OUT / "vectors.bin")
    np.concatenate([np.concatenate([m[None], a]) for m, a in basis]).astype("<f2").tofile(OUT / "basis.bin")
    print({p.name: f"{p.stat().st_size / 1e6:.2f} MB" for p in OUT.iterdir()})
