"""Limits, prices and settings. Everything that costs money is decided here."""
from __future__ import annotations

import math
import os
from dataclasses import dataclass

MAX_BYTES = 60 * 1000 * 1000
MAX_SECONDS = 10 * 60
STEMS = ("drums", "bass", "other", "vocals")

# Finished stems and forgotten uploads are deleted this long after the upload. Clients ask for it sooner.
KEEP_SECONDS = 60 * 60
SWEEP_MINUTES = 10

UPLOADS_PER_CLIENT = 5             # per window
UPLOAD_WINDOW_SECONDS = 60 * 60

# The machine that runs HTDemucs. CPU and memory are hard limits, because Modal bills use above the request.
GPU = "T4"
CPU_CORES = 2.0
MEMORY_GIB = 8
MAX_GPU_JOBS = 2                   # at the same time
STARTUP_SECONDS = 120              # Modal stops a container that takes longer to start
RUN_SECONDS = 600                  # Modal stops a job that takes longer. UNVERIFIED: ten minutes of song fit in this.

# US dollars per second, from https://modal.com/pricing, read on 27 December 2026. Check them before every deployment.
# A region or a non-preemptible machine costs a multiple of these. Neither is used.
GPU_PRICE = 0.000150               # Nvidia T4
CPU_PRICE = 0.0000131              # per physical core
MEMORY_PRICE = 0.00000222          # per GiB
PRICE_PER_SECOND = GPU_PRICE + CPU_CORES * CPU_PRICE + MEMORY_GIB * MEMORY_PRICE

# The most one job can take. This is what a job must find free in the budget before it may start.
RESERVE_SECONDS = STARTUP_SECONDS + RUN_SECONDS
# After this a job that never reported back is counted as crashed. The extra time covers waiting for a free machine.
JOB_LIFETIME_SECONDS = RESERVE_SECONDS + 20 * 60


@dataclass(frozen=True)
class Settings:
    origins: tuple[str, ...]
    budget_seconds: float


def read_settings(env=os.environ) -> Settings:
    """Without a valid budget the budget is zero, and without origins no browser gets in."""
    origins = tuple(o.strip().rstrip("/") for o in env.get("STRATA_ORIGINS", "").split(",") if o.strip())
    if "*" in origins:
        raise ValueError("STRATA_ORIGINS must name each site")
    try:
        dollars = float(env.get("STRATA_MONTHLY_BUDGET_USD", ""))
    except ValueError:
        dollars = 0.0
    if not math.isfinite(dollars) or dollars < 0:
        dollars = 0.0
    return Settings(origins, dollars / PRICE_PER_SECOND)
