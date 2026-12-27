"""Export the All-In-One music structure model (Kim & Nam, WASPAA 2023; MIT code and weights).

The original needs NATTEN, a CUDA/C++ extension. Its dilated neighbourhood attention is
rewritten here with plain Gather/MatMul, following NATTEN 0.15's window rules: a window that
would cross an edge slides inwards (it is not padded), and the relative position bias follows
the shifted window.

The `all-fold*` checkpoints were trained on Harmonix (pop: verse/chorus/...) and Raveform
(EDM: buildup/drop/breakdown/...) together, so one model carries both label sets.

  in   spec       [1, 4, T, 81]   log-filterbank per stem at 100 fps, order bass drums other vocals
  out  beat       [T]             logits
       downbeat   [T]
       section    [T]
       pop        [10, T]         HARMONIX_LABELS logits
       edm        [11, T]         RAVEFORM_LABELS logits
       style      [2]             (pop, edm) logits, averaged over time
"""
import argparse
from pathlib import Path

import numpy as np
import onnx
import torch
import torch.nn as nn
import torch.nn.functional as F
from huggingface_hub import hf_hub_download

OUT = Path(__file__).resolve().parent.parent / "work" / "models"
ALL_FOLDS = ["0-40pa2vpn", "1-ixhnrlbv", "2-b9yx1jtt", "3-ri1y9ns9", "4-u6l5vhox", "5-m7dx7spr", "6-4j7nqihf", "7-f0qjbkoz"]
K, HEADS, DIM = 5, 2, 24
HD = DIM // HEADS


def length_of(x, dim):
    return torch._shape_as_tensor(x)[dim]


def windows(T, dilation):
    """Key indices of every query's window and their places in the position-bias table, both flattened from [T, K]."""
    i = torch.arange(T)
    pooled = torch.div(i, dilation, rounding_mode="trunc")  # nothing is negative here, and "floor" costs seven nodes each time
    phase = i - pooled * dilation
    # how many same-phase positions exist for this query
    n = torch.div(T - 1 - phase, dilation, rounding_mode="trunc") + 1
    first = torch.minimum(torch.clamp(pooled - K // 2, min=0), n - K)
    j = torch.arange(K)[None]
    return ((first * dilation + phase)[:, None] + j * dilation).reshape(-1), ((first - pooled + K - 1)[:, None] + j).reshape(-1)


class Attention(nn.Module):
    """All K keys of a window are gathered in one step. Written out one by one, as before, the graph had 4,300 nodes and a
    browser needed 20 to 40 seconds to open it."""

    def __init__(self, dilation, two_d):
        super().__init__()
        self.dilation, self.two_d = dilation, two_d
        self.self = nn.Module()
        shape = (HEADS, 2 * K - 1, 2 * K - 1) if two_d else (HEADS, 2 * K - 1)
        self.self.rpb = nn.Parameter(torch.zeros(*shape))
        self.self.query, self.self.key, self.self.value = (nn.Linear(DIM, DIM) for _ in range(3))
        self.output = nn.Module()
        self.output.dense = nn.Linear(DIM, DIM)
        if two_d:
            rows = torch.arange(5)[None, :] - torch.arange(5)[:, None] + K - 1  # [query row, key row]
            self.register_buffer("rows", rows, persistent=False)

    def forward(self, x, at=None):
        return self.output.dense(self.forward_2d(x, at) if self.two_d else self.forward_1d(x))

    def forward_1d(self, x):  # [4, T, C]
        idx, bias = windows(length_of(x, 1), self.dilation)
        q = (self.self.query(x) / HD**0.5).view(4, -1, 1, HEADS, HD)
        k = self.self.key(x).index_select(1, idx).view(4, -1, K, HEADS, HD)
        v = self.self.value(x).index_select(1, idx).view(4, -1, K, HEADS, HD)
        table = self.self.rpb.T.index_select(0, bias).view(1, -1, K, HEADS)
        p = ((q * k).sum(-1) + table).softmax(2)
        return (p[..., None] * v).sum(2).view(4, -1, DIM)

    def forward_2d(self, x, at):  # [1, 4, T, C]; the 4 stems are zero-padded to 5 rows, so every row sees all rows
        idx, bias = at
        x = F.pad(x, (0, 0, 0, 0, 0, 1))
        split = lambda t: t.view(5, -1, HEADS, HD).permute(2, 1, 0, 3)  # [h, T, 5, d]
        q = split(self.self.query(x)) / HD**0.5
        k = split(self.self.key(x)).index_select(1, idx).reshape(HEADS, -1, 5 * K, HD)
        v = split(self.self.value(x)).index_select(1, idx).reshape(HEADS, -1, 5 * K, HD)
        table = self.self.rpb[:, self.rows].index_select(3, bias).view(HEADS, 5, 5, -1, K).permute(0, 3, 1, 4, 2).reshape(HEADS, -1, 5, 5 * K)
        p = (q @ k.transpose(-1, -2) + table).softmax(-1)
        return (p @ v).permute(2, 1, 0, 3).reshape(1, 5, -1, DIM)[:, :4]


class Layer(nn.Module):
    def __init__(self, dilation, two_d):
        super().__init__()
        self.two_d = two_d
        self.window = K * dilation * (1 if two_d else 2)
        self.layernorm_before = nn.LayerNorm(DIM, eps=1e-5)
        self.attention = Attention(dilation, two_d)
        if not two_d:
            self.attention2 = Attention(dilation * 2, two_d)
        wide = DIM if two_d else DIM * 2
        self.layernorm_after = nn.LayerNorm(wide, eps=1e-5)
        self.intermediate, self.output = nn.Module(), nn.Module()
        self.intermediate.dense = nn.Linear(wide, wide * 4)
        self.output.dense = nn.Linear(wide * 4, DIM)

    def forward(self, x, at=None):
        shortcut = x
        h = self.layernorm_before(x)
        if self.two_d:
            h = shortcut + self.attention(h, at)
            shortcut = h
        else:
            T = length_of(h, 1)
            short = torch.clamp(self.window - T, min=0)  # clips shorter than the window get zeros
            h = torch.cat([h, torch.zeros(4, 1, DIM).index_select(1, torch.zeros(short, dtype=torch.long))], 1)
            a = shortcut + self.attention(h)[:, :T]
            b = shortcut + self.attention2(h)[:, :T]
            h, shortcut = torch.cat([a, b], -1), (a + b) / 2
        h = self.output.dense(F.gelu(self.intermediate.dense(self.layernorm_after(h))))
        return shortcut + h


class Block(nn.Module):
    def __init__(self, dilation):
        super().__init__()
        self.timelayer, self.instlayer = Layer(dilation, False), Layer(1, True)

    def forward(self, x, at):  # [4, T, C]
        x = self.timelayer(x)
        return self.instlayer(x[None], at)[0]


class Embeddings(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv0 = nn.Conv2d(1, 12, (3, 3), padding=(1, 0))
        self.conv1 = nn.Conv2d(12, 24, (1, 12))
        self.conv2 = nn.Conv2d(24, 24, (3, 3), padding=(1, 0))
        self.norm = nn.LayerNorm(DIM)

    def forward(self, x):  # [4, 1, T, 81]
        for conv in (self.conv0, self.conv1, self.conv2):
            x = F.elu(F.max_pool2d(conv(x), (1, 3)))
        return self.norm(x.squeeze(-1).permute(0, 2, 1))


def head(n):
    m = nn.Module()
    m.classifier = nn.Linear(4 * DIM, n)
    return m


class AllInOne(nn.Module):
    def __init__(self):
        super().__init__()
        self.embeddings = Embeddings()
        self.encoder = nn.Module()
        self.encoder.layers = nn.ModuleList(Block(2**i) for i in range(11))
        self.norm = nn.LayerNorm(DIM, eps=1e-5)
        self.beat_classifier, self.downbeat_classifier, self.section_classifier = head(1), head(1), head(1)
        self.function_classifier = nn.ModuleDict({"harmonix": head(10), "raveform": head(11)})
        self.dataset_classifier = nn.Linear(4 * DIM, 2)

    def forward(self, spec):
        x = self.embeddings(spec.permute(1, 0, 2, 3))
        at = windows(length_of(x, 1), 1)  # the same for every layer that looks across the stems
        for layer in self.encoder.layers:
            x = layer(x, at)
        x = self.norm(x).permute(1, 0, 2).reshape(-1, 4 * DIM)  # [T, 96]
        return (
            self.beat_classifier.classifier(x)[:, 0],
            self.downbeat_classifier.classifier(x)[:, 0],
            self.section_classifier.classifier(x)[:, 0],
            self.function_classifier["harmonix"].classifier(x).T,
            self.function_classifier["raveform"].classifier(x).T,
            self.dataset_classifier(x).mean(0),
        )


class Ensemble(nn.Module):
    def __init__(self, models):
        super().__init__()
        self.models = nn.ModuleList(models)

    def forward(self, spec):
        outs = [m(spec) for m in self.models]
        return tuple(sum(o) / len(outs) for o in zip(*outs))


def load(fold):
    path = hf_hub_download("taejunkim/allinone", f"all-fold{fold}.pth")
    ck = torch.load(path, map_location="cpu", weights_only=False)
    m = AllInOne()
    m.load_state_dict(ck["state_dict"], strict=True)
    return m.eval()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--folds", type=int, default=8)
    a = ap.parse_args()
    model = Ensemble([load(f) for f in ALL_FOLDS[: a.folds]]).eval()
    path = OUT / f"structure{a.folds}.onnx"
    names = ["beat", "downbeat", "section", "pop", "edm", "style"]
    axes = {"spec": {2: "T"}, "beat": {0: "T"}, "downbeat": {0: "T"}, "section": {0: "T"}, "pop": {1: "T"}, "edm": {1: "T"}}
    torch.manual_seed(1)
    with torch.no_grad():
        torch.onnx.export(model, (torch.rand(1, 4, 12000, 81),), str(path), opset_version=17, dynamo=False,
                          input_names=["spec"], output_names=names, dynamic_axes=axes)
        import onnxruntime as ort

        s = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        for T in (4321, 13777):  # one shorter than the widest window, one longer
            x = torch.rand(1, 4, T, 81)
            want, got = model(x), s.run(None, {"spec": x.numpy()})
            print(T, "max |diff|", max(float(np.abs(w.numpy() - g).max()) for w, g in zip(want, got)))
    onnx.checker.check_model(onnx.load(str(path)))
    print(path.name, round(path.stat().st_size / 1e6, 2), "MB")


if __name__ == "__main__":
    main()
