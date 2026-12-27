"""Do split.py (PyTorch, GPU) and dna.ts (ONNX, what the browser runs) give the same fingerprint? Run embed.mts --clap first."""
from pathlib import Path
import numpy as np
D, c = Path("work/library/dna"), []
for f in D.glob("*.node.f32"):
    a, b = (np.fromfile(p, "<f4").reshape(4, 512) for p in (f, D / f.name.replace(".node", "")))
    for x, y in zip(a, b):
        if x.any() != y.any():
            print("only one side heard a layer in", f.name)
        elif x.any():
            c.append(x @ y)
print(len(c), "layers compared, cosine: worst", round(min(c), 4), "median", round(float(np.median(c)), 4))
