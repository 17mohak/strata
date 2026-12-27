"""Compare tests/dna.mts output with the reference: the Hugging Face feature extractor and the PyTorch CLAP model."""
import numpy as np
import torch
from transformers import ClapFeatureExtractor, ClapModel

r = lambda n: np.fromfile(f"work/dna/{n}.f32", "<f4")
x = r("x48")
f = ClapFeatureExtractor.from_pretrained("laion/clap-htsat-unfused")(x, sampling_rate=48000, return_tensors="pt", truncation="rand_trunc", padding="repeatpad")["input_features"]
ours = r("mel").reshape(1001, 64)
print("mel", f.shape, "max difference dB", np.abs(ours - f[0, 0].numpy()).max(), "mean", np.abs(ours - f[0, 0].numpy()).mean())
m = ClapModel.from_pretrained("laion/clap-htsat-unfused").eval()
with torch.no_grad():
    o = m.get_audio_features(input_features=f, is_longer=torch.tensor([[False]]))
o = (o if isinstance(o, torch.Tensor) else o.pooler_output)[0].numpy()
c = lambda a, b: float(a @ b / np.linalg.norm(a) / np.linalg.norm(b))
print("embedding cosine with PyTorch: full", c(o, r("clap")), "8-bit", c(o, r("clap_q8")))
