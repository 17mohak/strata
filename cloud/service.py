"""
What the service does, without Modal and without HTTP, so that all of it can be tested.

A job is a few write-once records in a shared store and a folder of files. Because each record is written by one side
only and never changed, the web server and the GPU job cannot overwrite each other's news:

  job:ID      the upload was accepted           started:ID   a GPU job took it
  call:ID     Modal's handle, for cancelling    result:ID    it finished, well or badly
"""
from __future__ import annotations

import hashlib
import ipaddress
import re
import shutil
import time
from pathlib import Path
from typing import Callable

from . import config
from .audio import decode
from .ledger import Ledger, LedgerUnavailable, OverBudget, Store, next_month

JOB_ID = re.compile(r"[0-9a-f]{32}")
RECORDS = ("job", "call", "started", "result")


class Busy(Exception):
    """This client has sent enough songs for now. `wait` is in seconds."""

    def __init__(self, wait: int):
        super().__init__(wait)
        self.wait = wait


class Gone(Exception):
    """No such job, or it has been deleted."""


class Service:
    def __init__(self, store: Store, ledger: Ledger, folder: Path, *,
                 spawn: Callable[[str], str], cancel: Callable[[str], None] = lambda call: None,
                 commit: Callable[[], None] = lambda: None, refresh: Callable[[], None] = lambda: None,
                 decode: Callable[[Path, Path], float] = decode, now: Callable[[], float] = time.time):
        self._store, self._ledger, self._folder, self._now = store, ledger, folder, now
        self._spawn, self._cancel, self._commit, self._refresh, self._decode = spawn, cancel, commit, refresh, decode

    # Called by the web server.

    def availability(self, client: str) -> dict:
        """`wait` lets a client that has had its share find out before it uploads 60 MB for a refusal."""
        try:
            ready = self._ledger.left() >= config.RESERVE_SECONDS
        except LedgerUnavailable:
            return {"state": "unavailable"}
        if not ready:
            return {"state": "out-of-credit", "until": next_month(self._now())}
        full = all(self._store.get(slot) is not None for slot in self._slots(client))
        return {"state": "ready", "wait": self._window_left() if full else 0}

    def admit(self, client: str) -> None:
        """Before an upload is read: is there money, and has this client had its share? Each slot can be taken once."""
        if self._ledger.left() < config.RESERVE_SECONDS:
            raise OverBudget
        if not any(self._store.put(slot, 1, skip_if_exists=True) for slot in self._slots(client)):
            raise Busy(self._window_left())

    def submit(self, job: str, upload: Path) -> dict:
        """Takes an upload. The client picks the ID, so sending the same request again cannot start a second job."""
        self._check(job)
        if not self._store.put(f"job:{job}", {"created": self._now()}, skip_if_exists=True):
            return self.status(job)
        reserved = False
        try:
            self._path(job).mkdir(parents=True, exist_ok=True)
            self._decode(upload, self._path(job) / "song.flac")
            self._ledger.reserve(job, config.RESERVE_SECONDS, config.JOB_LIFETIME_SECONDS)
            reserved = True
            self._commit()
            self._store.put(f"call:{job}", self._spawn(job))
        except BaseException:
            # A failed spawn may still have started something, so its reservation stays and is charged when it expires.
            self._forget(job)
            if not reserved:
                self._commit()
            raise
        return self.status(job)

    def status(self, job: str) -> dict:
        self._check(job)
        record = self._store.get(f"job:{job}")
        if record is None:
            raise Gone
        result = self._store.get(f"result:{job}")
        if result is not None:
            return result
        if self._now() > record["created"] + config.JOB_LIFETIME_SECONDS:
            return {"state": "failed"}
        return {"state": "waiting" if self._store.get(f"started:{job}") is None else "splitting"}

    def stem(self, job: str, stem: str) -> Path:
        if self.status(job)["state"] != "done" or stem not in config.STEMS:
            raise Gone
        path = self._path(job) / f"{stem}.flac"
        if not path.exists():
            self._refresh()
        if not path.exists():
            raise Gone
        return path

    def delete(self, job: str) -> None:
        """Delivered or not wanted any more. A running job is cancelled and settles itself, or expires."""
        self._check(job)
        call = self._store.get(f"call:{job}")
        if call is not None and self._store.get(f"result:{job}") is None:
            self._cancel(call)
        self._forget(job)
        self._commit()

    # Called by the GPU job.

    def run(self, job: str, separate: Callable[[Path, Path], float]) -> None:
        """
        Splits one song and settles the bill, whatever happens. `separate` writes the stems and returns their gain.

        Modal restarts a job from the beginning when it takes the machine away. The money reserved covers one run, so a
        second start gives up and is charged in full.
        """
        began = self._now()
        if not self._store.put(f"started:{job}", began, skip_if_exists=True):
            self._finish(job, {"state": "failed"})
            self._ledger.settle(job)
            return
        try:
            self._refresh()
            if self._store.get(f"job:{job}") is None:
                return
            folder = self._path(job)
            gain = separate(folder / "song.flac", folder)
            (folder / "song.flac").unlink(missing_ok=True)
            self._commit()
            self._finish(job, {"state": "done", "gain": gain})
        except BaseException:
            self._finish(job, {"state": "failed"})
            shutil.rmtree(self._path(job), ignore_errors=True)
            self._commit()
            raise
        finally:
            # Start-up happens before this code runs and cannot be measured here, so its limit is charged.
            self._ledger.settle(job, config.STARTUP_SECONDS + self._now() - began)

    # Called by the timer.

    def sweep(self) -> None:
        """Settles crashed jobs and deletes whatever is past its time. One failure does not stop the rest."""
        errors: list[Exception] = []

        def attempt(step: Callable[[], object]) -> None:
            try:
                step()
            except Exception as error:
                errors.append(error)

        attempt(self._ledger.settle_crashed)
        attempt(self._ledger.tidy)
        attempt(self._refresh)
        keys = [k for k in self._store.keys() if isinstance(k, str)]
        window = int(self._now() // config.UPLOAD_WINDOW_SECONDS)
        for key in keys:
            if key.startswith("rate:") and int(key.split(":")[1]) < window:
                attempt(lambda key=key: self._store.pop(key, None))
        known = {k.split(":")[1] for k in keys if k.split(":")[0] in RECORDS}
        on_disk = {p.name for p in self._folder.iterdir()} if self._folder.exists() else set()
        for job in known | on_disk:
            record = self._store.get(f"job:{job}")
            if record is None or self._now() >= record["created"] + config.KEEP_SECONDS:
                attempt(lambda job=job: self._forget(job))
        attempt(self._commit)
        if errors:
            raise errors[0]

    def _slots(self, client: str) -> list[str]:
        window = int(self._now() // config.UPLOAD_WINDOW_SECONDS)
        who = hashlib.sha256(f"{window}:{_network(client)}".encode()).hexdigest()[:32]
        return [f"rate:{window}:{who}:{slot}" for slot in range(config.UPLOADS_PER_CLIENT)]

    def _window_left(self) -> int:
        return config.UPLOAD_WINDOW_SECONDS - int(self._now()) % config.UPLOAD_WINDOW_SECONDS

    def _finish(self, job: str, result: dict) -> None:
        self._store.put(f"result:{job}", result, skip_if_exists=True)

    def _forget(self, job: str) -> None:
        # Files first: if this stops half way, the record still leads the timer to what is left.
        shutil.rmtree(self._path(job), ignore_errors=True)
        for record in RECORDS[::-1]:
            self._store.pop(f"{record}:{job}", None)

    def _path(self, job: str) -> Path:
        return self._folder / job

    @staticmethod
    def _check(job: str) -> None:
        if not JOB_ID.fullmatch(job):
            raise Gone


def _network(client: str) -> str:
    """One home usually holds a whole IPv6 /64, so its addresses count as one client."""
    try:
        address = ipaddress.ip_address(client)
    except ValueError:
        return client
    return str(ipaddress.ip_network(f"{address}/64", strict=False)) if address.version == 6 else str(address)
