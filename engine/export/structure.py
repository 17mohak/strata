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
    """First key index of each query's window, and its offset into the position-bias table."""
    i = torch.arange(T)
    pooled = torch.div(i, dilation, rounding_mode="floor")
    phase = i - pooled * dilation
    # how many same-phase positions exist for this query
    n = torch.div(T - 1 - phase, dilation, rounding_mode="floor") + 1
    first = torch.minimum(torch.clamp(pooled - K // 2, min=0), n - K)
    return first * dilation + phase, first - pooled + K - 1


class Attention(nn.Module):
    def __init__(self, dilation, two_d):
        super().__init__()
        self.dilation, self.two_d = dilation, two_d
        self.self = nn.Module()
        shape = (HEADS, 2 * K - 1, 2 * K - 1) if two_d else (HEADS, 2 * K - 1)
        self.self.rpb = nn.Parameter(torch.zeros(*shape))
        self.self.query, self.self.key, self.self.value = (nn.Linear(DIM, DIM) for _ in range(3))
        self.output = nn.Module()
        self.output.dense = nn.Linear(DIM, DIM)

    def forward(self, x):
        out = self.forward_2d(x) if self.two_d else self.forward_1d(x)
        return self.output.dense(out)

    def forward_1d(self, x):  # [N, T, C]
        N = x.shape[0]
        split = lambda t: t.view(N, -1, HEADS, HD).permute(0, 2, 1, 3)
        q, k, v = split(self.self.query(x)) / HD**0.5, split(self.self.key(x)), split(self.self.value(x))
        start, bias = windows(length_of(x, 1), self.dilation)
        idx = [start + j * self.dilation for j in range(K)]
        scores = torch.stack(
            [(q * k.index_select(2, idx[j])).sum(-1) + self.self.rpb.index_select(1, bias + j)[None] for j in range(K)], -1
        )
        p = scores.softmax(-1)
        ctx = sum(p[..., j : j + 1] * v.index_select(2, idx[j]) for j in range(K))
        return ctx.permute(0, 2, 1, 3).reshape(N, -1, DIM)

    def forward_2d(self, x):  # [1, 4, T, C]; the 4 stems are zero-padded to 5 rows, so every row sees all rows
        x = F.pad(x, (0, 0, 0, 0, 0, 1))
        split = lambda t: t.view(5, -1, HEADS, HD).permute(2, 1, 0, 3)  # [h, T, 5, d]
        q, k, v = split(self.self.query(x)) / HD**0.5, split(self.self.key(x)), split(self.self.value(x))
        start, bias = windows(length_of(x, 2), 1)
        rows = torch.arange(5)[None, :] - torch.arange(5)[:, None] + K - 1  # [query row, key row]
        table = self.self.rpb[:, rows]  # [h, 5, 5, 9]
        scores = torch.cat(
            [
                q @ k.index_select(1, start + j).transpose(-1, -2)
                + table.index_select(3, bias + j).permute(0, 3, 1, 2)
                for j in range(K)
            ],
            -1,
        )
        p = scores.softmax(-1)
        ctx = sum(p[..., 5 * j : 5 * j + 5] @ v.index_select(1, start + j) for j in range(K))
        return ctx.permute(2, 1, 0, 3).reshape(1, 5, -1, DIM)[:, :4]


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

    def forward(self, x):
        shortcut = x
        h = self.layernorm_before(x)
        if self.two_d:
            h = shortcut + self.attention(h)
            shortcut = h
        else:
            T = length_of(h, 1)
            short = torch.clamp(self.window - T, min=0)  # clips shorter than the window get zeros
            h = torch.cat([h, torch.zeros(1, 1, 1).expand(h.shape[0], short, DIM)], 1)
            a = shortcut + self.attention(h)[:, :T]
            b = shortcut + self.attention2(h)[:, :T]
            h, shortcut = torch.cat([a, b], -1), (a + b) / 2
        h = self.output.dense(F.gelu(self.intermediate.dense(self.layernorm_after(h))))
        return shortcut + h


class Block(nn.Module):
    def __init__(self, dilation):
        super().__init__()
        self.timelayer, self.instlayer = Layer(dilation, False), Layer(1, True)

    def forward(self, x):  # [4, T, C]
        x = self.timelayer(x)
        return self.instlayer(x[None])[0]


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
        for layer in self.encoder.layers:
            x = layer(x)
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
