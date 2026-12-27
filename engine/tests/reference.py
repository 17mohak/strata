"""Write reference tensors from the original Python implementations, for tests/parity.mts."""
import sys
import types
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "work" / "parity"
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(HERE.parent / "export"))


def save(name, x):
    np.asarray(x, dtype="<f4").tofile(OUT / f"{name}.f32")
    print(name, np.asarray(x).shape)


def madmom_spec(x):
    """madmom's own filterbank code, imported from a source checkout without its C extensions."""
    root = Path(sys.argv[2])
    sys.path.insert(0, str(root))
    for m in ("madmom", "madmom.audio", "madmom.processors"):
        sys.modules[m] = types.ModuleType(m)
        sys.modules[m].__path__ = [str(root / m.replace(".", "/"))]
    sys.modules["madmom.processors"].Processor = type("Processor", (), {})
    np.float, np.int = float, int  # removed from numpy; madmom still uses them
    from madmom.audio.filters import LogarithmicFilterbank

    freqs = np.fft.fftfreq(2048, 1 / 44100)[:1024]
    fb = np.asarray(LogarithmicFilterbank(freqs, num_bands=12, fmin=30, fmax=17000, norm_filters=True))
    n = int(np.ceil(len(x) / 441))
    pad = np.concatenate([np.zeros(1024), x, np.zeros(4096)])
    frames = np.stack([pad[t * 441 : t * 441 + 2048] for t in range(n)]) * np.hanning(2048)
    return np.log10(1 + np.abs(np.fft.rfft(frames)[:, :1024]) @ fb)


def main():
    import htdemucs as H
    from demucs.pretrained import get_model

    x, sr = sf.read(sys.argv[1], dtype="float32", always_2d=True, start=44100 * 40, frames=343980)
    assert sr == 44100
    save("clip", x.T)
    m = get_model("htdemucs").models[0].eval()
    mix = torch.from_numpy(x.T.copy())[None]
    with torch.no_grad():
        save("packed", m._magnitude(m._spec(mix))[0])
        save("stems", m(mix)[0])
    save("filterbank", madmom_spec(x.mean(1)))
    import librosa

    y = librosa.resample(x.mean(1), orig_sr=44100, target_sr=22050)
    save("cqt", np.abs(librosa.cqt(y, sr=22050, n_bins=144, bins_per_octave=24, hop_length=2048)).T)


main()
