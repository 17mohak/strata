"""Turn the small models into the runtime's own format: pack.py

Loading the beat model as .onnx took a browser 20 to 40 seconds, all of it spent simplifying 7,000 graph nodes. That work is
done here once, and the .ort file opens in about a second. "Extended" and not "all": the last level adds operations that only
this computer's kind of processor has, and a browser refuses them.
"""
from pathlib import Path

import numpy as np
import onnxruntime as ort

M = Path(__file__).resolve().parent.parent / "work" / "models"
rng = np.random.default_rng(1)
INPUT = {"structure1": lambda: {"spec": rng.random((1, 4, 6000, 81), np.float32)}, "chords": lambda: {"cqt": rng.random((3, 108, 144), np.float32) * 8 - 8}, "clap_q8": lambda: {"input_features": rng.random((1, 1, 1001, 64), np.float32) * 60 - 80}}
for name, make in INPUT.items():
    o = ort.SessionOptions()
    o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
    o.optimized_model_filepath = str(M / f"{name}.ort")
    o.add_session_config_entry("session.save_model_format", "ORT")
    ort.InferenceSession(str(M / f"{name}.onnx"), o, providers=["CPUExecutionProvider"])
    x = make()
    a, b = (ort.InferenceSession(str(M / f"{name}{e}"), providers=["CPUExecutionProvider"]).run(None, x) for e in (".onnx", ".ort"))
    print(f"{name}.ort {(M / f'{name}.ort').stat().st_size / 1e6:.1f} MB, largest difference from the .onnx {max(float(np.abs(p - q).max()) for p, q in zip(a, b)):.1e}, output up to {max(float(np.abs(p).max()) for p in a):.1f}")
