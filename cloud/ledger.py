"""
The spending guard: a ledger of GPU seconds for the calendar month (UTC).

A job reserves the most it could cost before it starts and settles what it did cost afterwards. When the ledger is
missing, damaged, unreachable or too busy, the answer is no.

Every change is written as a new numbered version with "insert only if absent". Two writers that read the same version
both try to write the next number, one of them is refused, reads again and decides again. No lock can be left behind.
"""
from __future__ import annotations

import json
import math
import random
import time
from datetime import datetime, timezone
from typing import Any, Callable, Iterable, Protocol

PREFIX = "ledger:"
ATTEMPTS = 40
DAY = 24 * 3600


class Store(Protocol):
    """The part of modal.Dict that is used."""

    def get(self, key: str) -> Any: ...
    def put(self, key: str, value: Any, *, skip_if_exists: bool = False) -> bool: ...
    def pop(self, key: str, default: Any = None) -> Any: ...
    def keys(self) -> Iterable[str]: ...


class LedgerUnavailable(Exception):
    """The ledger cannot be trusted right now, so nothing may be spent."""


class OverBudget(Exception):
    """The reservation does not fit in what is left of this month."""


def month_of(moment: float) -> str:
    return datetime.fromtimestamp(moment, timezone.utc).strftime("%Y-%m")


def next_month(moment: float) -> str:
    """First day of the next month, as an ISO date."""
    year, month = map(int, month_of(moment).split("-"))
    return f"{year + month // 12}-{month % 12 + 1:02d}-01"


def _amount(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError("not an amount")
    return float(value)


def _parse(raw: Any) -> dict:
    state = json.loads(raw)
    datetime.strptime(state["month"], "%Y-%m")
    held = {str(job): {"seconds": _amount(h["seconds"]), "expires": _amount(h["expires"])} for job, h in state["held"].items()}
    return {"month": state["month"], "spent": _amount(state["spent"]), "held": held, "written": _amount(state["written"])}


class Ledger:
    def __init__(self, store: Store, budget_seconds: float, now: Callable[[], float] = time.time,
                 sleep: Callable[[float], None] = time.sleep):
        self._store, self._budget, self._now, self._sleep = store, budget_seconds, now, sleep

    def open(self, spent_seconds: float = 0.0) -> None:
        """Creates the ledger, once and by hand. A ledger that vanished must never come back as an empty one by itself."""
        if any(self._versions()):
            raise ValueError("The ledger is open already")
        state = {"month": month_of(self._now()), "spent": _amount(spent_seconds), "held": {}, "written": self._now()}
        if not self._store.put(f"{PREFIX}1", json.dumps(state), skip_if_exists=True):
            raise ValueError("The ledger is open already")

    def reserve(self, job: str, seconds: float, lifetime: float) -> None:
        """Holds `seconds` for a job, or raises OverBudget. Asking twice for one job holds it once."""
        def change(state: dict) -> None:
            if job in state["held"]:
                return
            if state["spent"] + sum(h["seconds"] for h in state["held"].values()) + _amount(seconds) > self._budget:
                raise OverBudget
            state["held"][job] = {"seconds": seconds, "expires": self._now() + lifetime}
        self._change(change)

    def settle(self, job: str, seconds: float | None = None) -> None:
        """Replaces a reservation by what was used, or by the full reservation when that is unknown."""
        def change(state: dict) -> None:
            held = state["held"].pop(job, None)
            if held:
                state["spent"] += held["seconds"] if seconds is None else _amount(seconds)
        self._change(change)

    def settle_crashed(self) -> list[str]:
        """Charges every job that outlived its reservation in full. It may have run to its limit."""
        crashed: list[str] = []

        def change(state: dict) -> None:
            crashed[:] = [job for job, held in state["held"].items() if held["expires"] <= self._now()]
            for job in crashed:
                state["spent"] += state["held"].pop(job)["seconds"]
        self._change(change)
        return crashed

    def left(self) -> float:
        """Seconds that can still be reserved this month."""
        state = self._current(self._read()[1])
        return max(0.0, self._budget - state["spent"] - sum(h["seconds"] for h in state["held"].values()))

    def tidy(self) -> None:
        """Removes versions that no writer can still be working from."""
        latest = self._read()[0]
        for version in self._versions():
            raw = self._store.get(f"{PREFIX}{version}") if version < latest else None
            if raw and _parse(raw)["written"] < self._now() - DAY:
                self._store.pop(f"{PREFIX}{version}", None)

    def _versions(self) -> list[int]:
        try:
            return [int(k[len(PREFIX):]) for k in self._store.keys() if isinstance(k, str) and k.startswith(PREFIX)]
        except Exception as error:
            raise LedgerUnavailable("cannot list the ledger") from error

    def _read(self) -> tuple[int, dict]:
        versions = self._versions()
        if not versions:
            raise LedgerUnavailable("the ledger is missing")
        try:
            return max(versions), _parse(self._store.get(f"{PREFIX}{max(versions)}"))
        except Exception as error:
            raise LedgerUnavailable("cannot read the ledger") from error

    def _current(self, state: dict) -> dict:
        """Starts a new month at zero. Jobs still running carry their reservation over and are charged to the new month."""
        month = month_of(self._now())
        if state["month"] > month:
            raise LedgerUnavailable("the ledger is ahead of the clock")
        return state if state["month"] == month else {**state, "month": month, "spent": 0.0}

    def _change(self, change: Callable[[dict], None]) -> None:
        for attempt in range(ATTEMPTS):
            version, read = self._read()
            state = self._current(read)
            before = json.dumps(state, sort_keys=True)
            change(state)
            if json.dumps(state, sort_keys=True) == before:
                return
            state["written"] = self._now()
            try:
                if self._store.put(f"{PREFIX}{version + 1}", json.dumps(state), skip_if_exists=True):
                    return
            except Exception as error:
                # The write may have arrived all the same. Then the job is held and gets charged when it expires.
                raise LedgerUnavailable("cannot write the ledger") from error
            self._sleep(random.uniform(0, 0.01 * min(attempt + 1, 10)))
        raise LedgerUnavailable("the ledger is too busy")
