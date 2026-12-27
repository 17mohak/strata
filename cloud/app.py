"""
Stem splitting on Modal: a web server, a GPU job and a timer. This file only connects them; the work is in the others.

NEVER RUN ON MODAL. The definitions were accepted by the modal 1.7.1 client on a machine without an account.
Set-up, step by step: README.md. All commands run from the folder above this one.

    modal run -m cloud.app      opens the ledger, once
    modal deploy -m cloud.app   puts the service online
"""
from __future__ import annotations

import time
from pathlib import Path

import modal

from . import config
from .config import read_settings
from .ledger import Ledger
from .service import Service

NAME = "strata-cloud"
DATA = Path("/data")

app = modal.App(NAME)
settings_secret = modal.Secret.from_name(NAME, required_keys=["STRATA_ORIGINS", "STRATA_MONTHLY_BUDGET_USD"])
files = modal.Volume.from_name(NAME, create_if_missing=True)
# Entries unused for seven days are dropped (https://modal.com/docs/reference/modal.Dict.md). The timer reads the
# ledger far more often. If it is lost all the same, the ledger counts as missing and nothing is spent.
store = modal.Dict.from_name(NAME, create_if_missing=True)

base = modal.Image.debian_slim(python_version="3.12").apt_install("ffmpeg")
web_image = base.pip_install("fastapi==0.169.0").add_local_python_source("cloud")
gpu_image = (
    # demucs 4.1.0 imports numpy but does not ask pip for it on Linux.
    base.pip_install("demucs==4.1.0", "numpy==2.3.5")
    # The weights go into the image, so no paid GPU second is spent on downloading them.
    .run_commands("python -c \"from demucs.pretrained import get_model; get_model('htdemucs')\"")
    .add_local_python_source("cloud")
)
shared = {"secrets": [settings_secret], "volumes": {str(DATA): files}}


def refresh() -> None:
    try:
        files.reload()
    except RuntimeError:
        # Modal refuses while this container has a file open. The caller finds nothing new and the client asks again.
        pass


def commit() -> None:
    """A commit refreshes as well, so an open file can stop it for a moment."""
    for pause in (0.2, 0.5, 1.0):
        try:
            return files.commit()
        except RuntimeError:
            time.sleep(pause)
    files.commit()


def make_service() -> Service:
    ledger = Ledger(store, read_settings().budget_seconds)
    return Service(store, ledger, DATA, spawn=lambda job: split.spawn(job).object_id,
                   cancel=lambda call: modal.FunctionCall.from_id(call).cancel(), commit=commit, refresh=refresh)


@app.function(image=web_image, cpu=1.0, memory=1024, timeout=300, max_containers=2, **shared)
@modal.concurrent(max_inputs=20)
@modal.asgi_app()
def web():
    from .web import create_app
    return create_app(make_service(), read_settings().origins)


# One song per container: it stops when the song is done, so there is no idle time to pay for and none to estimate.
# No retries. `cpu` and `memory` are (request, limit) pairs, because use above the request is billed.
@app.function(image=gpu_image, gpu=config.GPU, cpu=(config.CPU_CORES, config.CPU_CORES),
              memory=(config.MEMORY_GIB * 1024, config.MEMORY_GIB * 1024), timeout=config.RUN_SECONDS,
              startup_timeout=config.STARTUP_SECONDS, max_containers=config.MAX_GPU_JOBS, retries=0,
              single_use_containers=True, **shared)
def split(job: str) -> None:
    make_service().run(job, separate)


@app.function(image=web_image, cpu=0.125, memory=256, timeout=300, max_containers=1,
              schedule=modal.Period(minutes=config.SWEEP_MINUTES), **shared)
def sweep() -> None:
    make_service().sweep()


@app.local_entrypoint()
def open_ledger(spent_usd: float = 0.0) -> None:
    """Runs on your own computer. `--spent-usd` counts what this month has cost already."""
    Ledger(store, 0).open(spent_usd / config.PRICE_PER_SECOND)
    print("LEDGER OPEN")


def separate(song: Path, folder: Path) -> float:
    """HTDemucs, four stems. All four are turned down together if one would clip, so they still add up to the song."""
    from demucs.api import Separator
    from demucs.audio import AudioFile, save_audio

    separator = Separator(model="htdemucs", device="cuda", progress=False)
    audio = AudioFile(song).read(streams=0, samplerate=separator.samplerate, channels=separator.audio_channels)
    _, stems = separator.separate_tensor(audio, separator.samplerate)
    if set(stems) != set(config.STEMS):
        raise RuntimeError(f"Unexpected stems: {sorted(stems)}")
    peak = max(float(stem.abs().max()) for stem in stems.values())
    gain = min(1.0, 0.999 / peak) if peak > 0 else 1.0
    for name, stem in stems.items():
        save_audio(stem * gain, folder / f"{name}.flac", separator.samplerate, clip="none", bits_per_sample=24)
    return gain
