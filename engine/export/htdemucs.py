"""Export HTDemucs (4 stems) to ONNX for onnxruntime-web / DirectML.

The STFT and inverse STFT need complex tensors, which ONNX cannot express well, so they
stay outside the graph: the caller passes the packed spectrogram and gets back a packed
spectrogram plus the time branch. The global mean/std normalisation also stays outside,
because averaging 2.7 million values overflows half precision and turned the whole output
into NaN on WebGPU. Both ends live in `strata_engine/separate.py` (Python)
and `frontend/lib/engine/separate.ts` (browser).

  in   mix  [1, 2, N]            N = 343980 (7.8 s at 44.1 kHz), zero mean, unit std
       spec [1, 4, 2048, 336]    (Lre, Lim, Rre, Rim), zero mean, unit std
  out  freq [1, 4, 4, 2048, 336] still normalised: multiply by std, add mean
       time [1, 4, 2, N]         same
"""
import sys
from pathlib import Path

import numpy as np
import onnx
import torch
from demucs.pretrained import get_model

torch.backends.mha.set_fastpath_enabled(False)  # the fused attention kernel has no ONNX form
OUT = Path(__file__).resolve().parent.parent / "work" / "models"


def core_forward(m, mix, spec):
    """HTDemucs.forward, minus STFT, minus normalisation. Mirrors demucs 4.1.0."""
    x, xt = spec, mix
    B, _, Fq, T = x.shape
    length = mix.shape[-1]
    saved, saved_t, lengths, lengths_t = [], [], [], []
    for idx, encode in enumerate(m.encoder):
        lengths.append(x.shape[-1])
        inject = None
        if idx < len(m.tencoder):
            lengths_t.append(xt.shape[-1])
            tenc = m.tencoder[idx]
            xt = tenc(xt)
            if not tenc.empty:
                saved_t.append(xt)
            else:
                inject = xt
        x = encode(x, inject)
        if idx == 0 and m.freq_emb is not None:
            emb = m.freq_emb(torch.arange(x.shape[-2])).t()[None, :, :, None].expand_as(x)
            x = x + m.freq_emb_scale * emb
        saved.append(x)
    b, c, f, t = x.shape
    x = m.channel_upsampler(x.reshape(b, c, f * t)).reshape(b, -1, f, t)
    xt = m.channel_upsampler_t(xt)
    x, xt = m.crosstransformer(x, xt)
    x = m.channel_downsampler(x.reshape(b, -1, f * t)).reshape(b, c, f, t)
    xt = m.channel_downsampler_t(xt)
    for idx, decode in enumerate(m.decoder):
        x, pre = decode(x, saved.pop(-1), lengths.pop(-1))
        offset = m.depth - len(m.tdecoder)
        if idx >= offset:
            tdec = m.tdecoder[idx - offset]
            length_t = lengths_t.pop(-1)
            if tdec.empty:
                xt, _ = tdec(pre[:, :, 0], None, length_t)
            else:
                xt, _ = tdec(xt, saved_t.pop(-1), length_t)
    return x.view(B, 4, 4, Fq, T), xt.view(B, 4, 2, length)


class Core(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.m = model

    def forward(self, mix, spec):
        return core_forward(self.m, mix, spec)


def normalise(x):
    mean, std = x.mean(), x.std()
    return (x - mean) / (1e-5 + std), mean, std


def run_full(run_core, model, mix):
    """Full separation of one segment through any `run_core(mix, spec) -> freq, time`."""
    z = model._spec(mix)
    spec, ms, ss = normalise(model._magnitude(z))
    wave, mt, st = normalise(mix)
    freq, time = run_core(wave, spec)
    # the original scales by the raw std, without the epsilon used when dividing
    freq, time = freq * ss + ms, time * st + mt
    return time + model._ispec(model._mask(z, freq), mix.shape[-1])


def check(path, model, mix, reference, provider="CPUExecutionProvider"):
    import onnxruntime as ort

    s = ort.InferenceSession(str(path), providers=[provider])

    def core(a, b):
        out = s.run(None, {"mix": a.numpy().astype(np.float32), "spec": b.numpy().astype(np.float32)})
        return torch.from_numpy(out[0]), torch.from_numpy(out[1])

    est = run_full(core, model, mix)
    err = (est - reference).pow(2).mean(dim=(0, 2, 3)).clamp_min(1e-20)
    snr = 10 * torch.log10(reference.pow(2).mean(dim=(0, 2, 3)) / err)
    print(f"{path.name:24s} {provider[:3]}  SNR against PyTorch per stem (dB):", [round(float(v), 1) for v in snr])


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    bag = get_model("htdemucs")
    model = bag.models[0].eval()
    assert list(bag.sources) == ["drums", "bass", "other", "vocals"]
    n = int(model.segment * model.samplerate)
    if len(sys.argv) > 1:
        import soundfile as sf

        audio, _ = sf.read(sys.argv[1], always_2d=True, dtype="float32", start=44100 * 60, frames=n)
        mix = torch.from_numpy(audio.T.copy())[None]
    else:
        torch.manual_seed(0)
        mix = torch.randn(1, 2, n) * 0.1
    with torch.no_grad():
        reference = model(mix)
        wave, spec = normalise(mix)[0], normalise(model._magnitude(model._spec(mix)))[0]
        raw = OUT / "htdemucs_raw.onnx"
        torch.onnx.export(
            Core(model), (wave, spec), str(raw), opset_version=17, dynamo=False,
            input_names=["mix", "spec"], output_names=["freq", "time"], do_constant_folding=True,
        )
    import onnxslim

    slim = onnxslim.slim(str(raw))
    onnx.save(slim, str(OUT / "htdemucs.onnx"))
    raw.unlink()
    from onnxruntime.transformers.float16 import DEFAULT_OP_BLOCK_LIST, convert_float_to_float16

    # onnxruntime-web 1.31's WebGPU ConvTranspose returns wrong values in fp16. The CPU provider
    # hides it (57+ dB there) but in Chrome the time branch came out at -2.7 dB SNR. Running only
    # those 8 nodes in fp32 restores 42 dB at no measurable cost. Re-check with `export/parity`.
    half = convert_float_to_float16(
        slim, keep_io_types=True, disable_shape_infer=False,
        op_block_list=[*DEFAULT_OP_BLOCK_LIST, "ConvTranspose"],
    )
    onnx.save(half, str(OUT / "htdemucs_fp16.onnx"))
    for name in ("htdemucs.onnx", "htdemucs_fp16.onnx"):
        p = OUT / name
        print(name, round(p.stat().st_size / 1e6, 1), "MB")
        check(p, model, mix, reference)


if __name__ == "__main__":
    main()
