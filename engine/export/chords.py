"""Export BTC (Bi-directional Transformer for Chord recognition, Park et al., ISMIR 2019; MIT).

  in   cqt     [B, 108, 144]  log(|CQT| + 1e-6), 24 bins/octave from C1, 22050 Hz, hop 2048
  out  logits  [B, 108, 170]  12 roots x 14 qualities, then X (other) and N (no chord)

The dataset mean and std are baked into the graph. Usage: chords.py <checkout of jayg996/BTC-ISMIR19>
"""
import sys
from pathlib import Path

import numpy as np
import torch

OUT = Path(__file__).resolve().parent.parent / "work" / "models"


class Wrapped(torch.nn.Module):
    def __init__(self, model, mean, std):
        super().__init__()
        self.model, self.mean, self.std = model, float(mean), float(std)

    def forward(self, cqt):
        hidden, _ = self.model.self_attn_layers((cqt - self.mean) / self.std)
        return self.model.output_layer.output_projection(hidden)


def main():
    root = Path(sys.argv[1])
    sys.path.insert(0, str(root))
    import functools

    import yaml

    np.float, np.int = float, int  # so do these numpy aliases

    yaml.load = functools.partial(yaml.load, Loader=yaml.SafeLoader)  # the 2019 code predates this argument
    from btc_model import BTC_model
    from utils.hparams import HParams

    config = HParams.load(str(root / "run_config.yaml"))
    config.model["num_chords"] = 170
    model = BTC_model(config=config.model)
    ck = torch.load(root / "test" / "btc_model_large_voca.pt", map_location="cpu", weights_only=False)
    model.load_state_dict(ck["model"])
    net = Wrapped(model.eval(), ck["mean"], ck["std"]).eval()
    print("mean", ck["mean"], "std", ck["std"])
    x = torch.randn(3, 108, 144) * 2 - 3
    path = OUT / "chords.onnx"
    with torch.no_grad():
        torch.onnx.export(net, (x,), str(path), opset_version=17, dynamo=False, input_names=["cqt"],
                          output_names=["logits"], dynamic_axes={"cqt": {0: "B"}, "logits": {0: "B"}})
        import onnxruntime as ort

        x = torch.randn(5, 108, 144) * 2 - 3
        got = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"]).run(None, {"cqt": x.numpy()})[0]
        print("max |diff|", np.abs(got - net(x).numpy()).max(), round(path.stat().st_size / 1e6, 1), "MB")


main()
