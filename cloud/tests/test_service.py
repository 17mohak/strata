import shutil
import tempfile
import unittest
from pathlib import Path

from cloud import config
from cloud.audio import Rejected
from cloud.ledger import Ledger, LedgerUnavailable, OverBudget
from cloud.service import Busy, Gone, Service

from .fakes import Clock, FakeDict

JOB, OTHER = "a" * 32, "b" * 32
START = 1_798_372_800.0            # 27 December 2026, 12:00 UTC


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, ignore_errors=True)
        self.upload = self.folder / "upload"
        self.upload.write_bytes(b"song")
        self.data = self.folder / "data"
        self.store, self.clock = FakeDict(), Clock(START)
        self.ledger = Ledger(self.store, 3 * config.RESERVE_SECONDS, self.clock, sleep=lambda s: None)
        self.ledger.open()
        self.spawned, self.cancelled = [], []
        self.service = Service(self.store, self.ledger, self.data, now=self.clock, spawn=self.spawn,
                               cancel=self.cancelled.append, decode=lambda upload, song: song.write_bytes(b"decoded") and 200.0)

    def spawn(self, job: str) -> str:
        self.spawned.append(job)
        return f"call-{job[0]}"

    def separate(self, song: Path, folder: Path) -> float:
        self.assertEqual(song.read_bytes(), b"decoded")
        self.clock.at += 42
        for stem in config.STEMS:
            (folder / f"{stem}.flac").write_bytes(stem.encode())
        return 0.9

    def left(self) -> float:
        return self.ledger.left()

    def records(self, job: str = JOB) -> list[str]:
        return [k for k in self.store.data if k.endswith(job)]

    def test_a_job_from_upload_to_deletion(self):
        self.assertEqual(self.service.submit(JOB, self.upload), {"state": "waiting"})
        self.assertEqual(self.left(), 2 * config.RESERVE_SECONDS)
        with self.assertRaises(Gone):
            self.service.stem(JOB, "drums")
        self.service.run(JOB, self.separate)
        self.assertEqual(self.service.status(JOB), {"state": "done", "gain": 0.9})
        self.assertFalse((self.data / JOB / "song.flac").exists(), "the song is deleted as soon as it is split")
        self.assertEqual([self.service.stem(JOB, s).read_bytes() for s in config.STEMS], [s.encode() for s in config.STEMS])
        self.assertEqual(self.left(), 3 * config.RESERVE_SECONDS - config.STARTUP_SECONDS - 42)
        self.service.delete(JOB)
        self.assertFalse((self.data / JOB).exists())
        self.assertEqual(self.records(), [])
        with self.assertRaises(Gone):
            self.service.status(JOB)

    def test_sending_a_request_twice_starts_one_job(self):
        self.service.submit(JOB, self.upload)
        self.service.submit(JOB, self.upload)
        self.assertEqual(self.spawned, [JOB])
        self.assertEqual(self.left(), 2 * config.RESERVE_SECONDS)

    def test_a_rejected_upload_costs_nothing_and_leaves_nothing(self):
        def reject(upload, song):
            song.write_bytes(b"half")
            raise Rejected("too-long")
        self.service._decode = reject
        with self.assertRaises(Rejected):
            self.service.submit(JOB, self.upload)
        self.assertEqual((self.left(), self.records(), self.spawned), (3 * config.RESERVE_SECONDS, [], []))
        self.assertFalse((self.data / JOB).exists())

    def test_the_budget_stops_the_fourth_job(self):
        for job in ("1" * 32, "2" * 32, "3" * 32):
            self.service.submit(job, self.upload)
        self.assertEqual(self.service.availability("1.2.3.4"), {"state": "out-of-credit", "until": "2027-01-01"})
        with self.assertRaises(OverBudget):
            self.service.admit("1.2.3.4")
        with self.assertRaises(OverBudget):
            self.service.submit(JOB, self.upload)
        self.assertEqual((len(self.spawned), self.records()), (3, []))

    def test_an_unreadable_ledger_stops_everything(self):
        for key in [k for k in self.store.data if k.startswith("ledger:")]:
            del self.store.data[key]
        self.assertEqual(self.service.availability("1.2.3.4"), {"state": "unavailable"})
        for step in (lambda: self.service.admit("1.2.3.4"), lambda: self.service.submit(JOB, self.upload)):
            with self.assertRaises(LedgerUnavailable):
                step()
        self.assertEqual(self.spawned, [])

    def test_a_failed_start_keeps_its_reservation_until_it_expires(self):
        self.service._spawn = lambda job: (_ for _ in ()).throw(ConnectionError())
        with self.assertRaises(ConnectionError):
            self.service.submit(JOB, self.upload)
        self.assertEqual((self.left(), self.records()), (2 * config.RESERVE_SECONDS, []))
        # The client tries again with the same ID: no second reservation.
        self.service._spawn = self.spawn
        self.service.submit(JOB, self.upload)
        self.assertEqual(self.left(), 2 * config.RESERVE_SECONDS)

    def test_a_job_that_raises_is_settled_and_reported(self):
        self.service.submit(JOB, self.upload)

        def explode(song, folder):
            self.clock.at += 10
            (folder / "drums.flac").write_bytes(b"half")
            raise MemoryError
        with self.assertRaises(MemoryError):
            self.service.run(JOB, explode)
        self.assertEqual(self.service.status(JOB), {"state": "failed"})
        self.assertEqual(self.left(), 3 * config.RESERVE_SECONDS - config.STARTUP_SECONDS - 10)
        self.assertFalse((self.data / JOB).exists())

    def test_a_job_that_vanishes_is_settled_by_the_timer(self):
        self.service.submit(JOB, self.upload)
        self.store.put(f"started:{JOB}", self.clock.at)
        self.assertEqual(self.service.status(JOB), {"state": "splitting"})
        self.clock.at += config.JOB_LIFETIME_SECONDS + 1
        self.assertEqual(self.service.status(JOB), {"state": "failed"})
        self.service.sweep()
        self.assertEqual(self.left(), 2 * config.RESERVE_SECONDS)
        self.assertEqual(self.ledger.settle_crashed(), [])

    def test_a_restart_after_preemption_gives_up_and_is_charged_in_full(self):
        self.service.submit(JOB, self.upload)
        self.store.put(f"started:{JOB}", self.clock.at)
        self.service.run(JOB, lambda song, folder: self.fail("must not run again"))
        self.assertEqual(self.service.status(JOB), {"state": "failed"})
        self.assertEqual(self.left(), 2 * config.RESERVE_SECONDS)

    def test_deleting_a_running_job_cancels_it(self):
        self.service.submit(JOB, self.upload)
        self.service.delete(JOB)
        self.assertEqual(self.cancelled, ["call-a"])
        # If it starts all the same, it finds nothing to do and pays for the start only.
        self.service.run(JOB, lambda song, folder: self.fail("must not run"))
        self.assertEqual(self.left(), 3 * config.RESERVE_SECONDS - config.STARTUP_SECONDS)
        self.clock.at += 1
        self.service.sweep()
        self.assertEqual(self.records(), [])

    def test_the_timer_deletes_what_nobody_collected(self):
        self.service.submit(JOB, self.upload)
        self.service.run(JOB, self.separate)
        (self.data / OTHER).mkdir()                     # files without a record, from a job that died half way
        self.clock.at = START + config.KEEP_SECONDS - 1
        self.service.sweep()
        self.assertTrue((self.data / JOB / "drums.flac").exists())
        self.assertFalse((self.data / OTHER).exists())
        self.clock.at += 1
        self.service.sweep()
        self.assertEqual((self.records(), list(self.data.iterdir())), ([], []))

    def test_the_timer_carries_on_past_a_failure_and_reports_it(self):
        self.service.submit(JOB, self.upload)
        self.service._refresh = lambda: (_ for _ in ()).throw(RuntimeError("busy"))
        self.clock.at += config.KEEP_SECONDS
        with self.assertRaises(RuntimeError):
            self.service.sweep()
        self.assertEqual(self.records(), [])

    def test_uploads_per_client_are_limited_per_window(self):
        for _ in range(config.UPLOADS_PER_CLIENT):
            self.service.admit("2001:db8::1")
        with self.assertRaises(Busy) as refusal:
            self.service.admit("2001:db8::ffff")         # the same home network
        self.assertEqual(self.service.availability("2001:db8::1"), {"state": "ready", "wait": refusal.exception.wait})
        self.assertEqual(self.service.availability("10.0.0.1"), {"state": "ready", "wait": 0})
        self.service.admit("2001:db8:0:1::1")
        self.service.admit("10.0.0.1")
        self.assertFalse([k for k in self.store.data if "2001" in k or "10.0" in k], "addresses are not stored")
        self.clock.at += config.UPLOAD_WINDOW_SECONDS
        self.service.admit("2001:db8::1")
        self.service.sweep()
        self.assertEqual(len([k for k in self.store.data if k.startswith("rate:")]), 1)

    def test_only_well_formed_ids_reach_the_disk(self):
        for job in ("../../etc", "", "A" * 32, "a" * 31, "a" * 33, "a" * 31 + "/", "a" * 32 + "\n"):
            for step in (lambda: self.service.submit(job, self.upload), lambda: self.service.status(job), lambda: self.service.delete(job)):
                with self.assertRaises(Gone):
                    step()
        self.service.submit(JOB, self.upload)
        self.service.run(JOB, self.separate)
        for stem in ("song", "../upload", "piano"):
            with self.assertRaises(Gone):
                self.service.stem(JOB, stem)


if __name__ == "__main__":
    unittest.main()
