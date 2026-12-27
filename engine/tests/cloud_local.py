"""The cloud splitter on this computer, for testing the app's upload path without a Modal account.

  engine/.venv-cuda/Scripts/python.exe engine/tests/cloud_local.py          then start the app with
  NEXT_PUBLIC_STRATA_CLOUD_URL=http://localhost:8765 and open it with ?gpu=off

Everything is the real service (upload, checks, ledger, clean-up) except Modal: its store is a dictionary, and the job
runs in a thread here, with the real HTDemucs. Says nothing about Modal's speed, memory or cost.
"""
import os
import sys
import tempfile
import threading
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
os.environ["PATH"] = os.pathsep.join([str(ROOT / "engine/work/ffbin"), os.environ["PATH"]])
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
import uvicorn  # noqa: E402
from demucs.apply import apply_model  # noqa: E402
from demucs.pretrained import get_model  # noqa: E402

from cloud import config  # noqa: E402
from cloud.ledger import Ledger  # noqa: E402
from cloud.service import Service  # noqa: E402
from cloud.tests.fakes import FakeDict  # noqa: E402
from cloud.web import create_app  # noqa: E402

device = "cuda" if torch.cuda.is_available() else "cpu"


def separate(song: Path, folder: Path) -> float:
    model = get_model("htdemucs")
    x, sr = sf.read(song, dtype="float32", always_2d=True)
    x = torch.from_numpy(x.T.copy())
    ref = x.mean(0)
    y = apply_model(model, ((x - ref.mean()) / ref.std())[None], device=device)[0] * ref.std() + ref.mean()
    gain = min(1.0, 0.999 / float(y.abs().max()))
    for name, stem in zip(model.sources, y):
        sf.write(folder / f"{name}.flac", (stem * gain).cpu().numpy().T, sr, subtype="PCM_24")
    return gain


store, budget = FakeDict(), 3600.0
ledger = Ledger(store, budget)
ledger.open()
folder = Path(tempfile.mkdtemp(prefix="strata-cloud-"))


def spawn(job: str) -> str:
    threading.Thread(target=lambda: service.run(job, separate), daemon=True).start()
    return uuid.uuid4().hex


service = Service(store, ledger, folder, spawn=spawn)
print("songs pass through", folder, "| limits:", config.MAX_BYTES, "bytes,", config.MAX_SECONDS, "s")
uvicorn.run(create_app(service, ("http://localhost:3000",)), port=8765, log_level="warning")
