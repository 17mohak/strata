import json
import threading
import unittest
from datetime import datetime, timezone

from cloud.ledger import DAY, Ledger, LedgerUnavailable, OverBudget, next_month

from .fakes import Clock, FakeDict


def at(*parts: int) -> float:
    return datetime(*parts, tzinfo=timezone.utc).timestamp()


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.store, self.clock = FakeDict(), Clock(at(2026, 12, 27, 12))
        self.ledger = Ledger(self.store, 1000, self.clock)
        self.ledger.open()

    def state(self) -> dict:
        latest = max((k for k in self.store.data if k.startswith("ledger:")), key=lambda k: int(k.split(":")[1]))
        return json.loads(self.store.data[latest])

    def test_reserve_and_settle(self):
        self.ledger.reserve("a", 400, 60)
        self.assertEqual(self.ledger.left(), 600)
        self.ledger.settle("a", 150)
        self.assertEqual(self.ledger.left(), 850)
        self.ledger.settle("a", 150)                    # settling twice charges once
        self.ledger.settle("never seen", 150)
        self.assertEqual(self.ledger.left(), 850)

    def test_reserving_twice_for_one_job_holds_it_once(self):
        self.ledger.reserve("a", 400, 60)
        self.ledger.reserve("a", 400, 60)
        self.assertEqual(self.ledger.left(), 600)

    def test_refuses_what_does_not_fit(self):
        self.ledger.reserve("a", 1000, 60)              # exactly the budget fits
        with self.assertRaises(OverBudget):
            self.ledger.reserve("b", 0.001, 60)
        self.ledger.settle("a", 1001)                   # a job that ran over is charged as it was
        self.assertEqual(self.ledger.left(), 0)
        with self.assertRaises(OverBudget):
            self.ledger.reserve("b", 1, 60)

    def test_no_budget_means_no(self):
        with self.assertRaises(OverBudget):
            Ledger(self.store, 0, self.clock).reserve("a", 1, 60)

    def test_unknown_cost_is_charged_in_full(self):
        self.ledger.reserve("a", 400, 60)
        self.ledger.settle("a")
        self.assertEqual(self.ledger.left(), 600)

    def test_crashed_job_is_settled_in_full_and_only_then(self):
        self.ledger.reserve("crashed", 400, 60)
        self.ledger.reserve("running", 100, 600)
        self.clock.at += 59
        self.assertEqual(self.ledger.settle_crashed(), [])
        self.clock.at += 1
        self.assertEqual(self.ledger.settle_crashed(), ["crashed"])
        self.assertEqual(self.state()["spent"], 400)
        self.assertEqual(list(self.state()["held"]), ["running"])
        self.assertEqual(self.ledger.settle_crashed(), [])
        self.ledger.settle("crashed", 5)                # a late report changes nothing
        self.assertEqual(self.state()["spent"], 400)

    def test_month_rollover(self):
        self.clock.at = at(2026, 12, 31, 23, 59, 50)
        self.ledger.reserve("old", 300, 600)
        self.ledger.settle("old", 300)
        self.ledger.reserve("over midnight", 500, 600)
        self.assertEqual(self.ledger.left(), 200)
        self.clock.at = at(2027, 1, 1, 0, 0, 10)
        # What was spent is gone with the old month. What is still running counts against the new one.
        self.assertEqual(self.ledger.left(), 500)
        self.ledger.settle("over midnight", 450)
        self.assertEqual((self.state()["month"], self.state()["spent"]), ("2027-01", 450))
        self.ledger.reserve("new", 550, 600)
        with self.assertRaises(OverBudget):
            self.ledger.reserve("newer", 1, 600)

    def test_next_month(self):
        self.assertEqual(next_month(at(2026, 12, 27)), "2027-01-01")
        self.assertEqual(next_month(at(2027, 1, 31, 23)), "2027-02-01")
        self.assertEqual(next_month(at(2027, 11, 1)), "2027-12-01")


class UnreadableLedgerTest(unittest.TestCase):
    """Whatever is wrong with the ledger, nobody may start a job."""

    def refuses(self, store: FakeDict, clock=Clock(at(2026, 12, 27))):
        ledger = Ledger(store, 1e9, clock, sleep=lambda s: None)
        with self.assertRaises(LedgerUnavailable):
            ledger.reserve("a", 1, 60)
        with self.assertRaises(LedgerUnavailable):
            ledger.left()

    def test_missing(self):
        self.refuses(FakeDict())

    def test_store_down(self):
        for method in ("get", "keys"):
            store = FakeDict()
            Ledger(store, 1, Clock(at(2026, 12, 27))).open()
            store.broken = {method}
            self.refuses(store)

    def test_write_fails(self):
        store = FakeDict()
        ledger = Ledger(store, 100, Clock(at(2026, 12, 27)))
        ledger.open()
        store.broken = {"put"}
        with self.assertRaises(LedgerUnavailable):
            ledger.reserve("a", 1, 60)

    def test_damaged(self):
        good = {"month": "2026-12", "spent": 0.0, "held": {}, "written": 0.0}
        damaged = [None, "", "{", "[]", "7", b"\xff", {**good}, *(json.dumps({**good, **change}) for change in (
            {"spent": -1}, {"spent": None}, {"spent": "0"}, {"spent": True}, {"spent": float("nan")}, {"spent": float("inf")},
            {"month": "2026-13"}, {"month": 12}, {"held": []}, {"held": {"a": {}}}, {"held": {"a": {"seconds": -5, "expires": 1}}},
            {"held": {"a": {"seconds": 5, "expires": None}}}, {"month": "2027-01"}))]
        for raw in damaged:
            with self.subTest(raw=raw):
                store = FakeDict()
                store.data["ledger:1"] = raw
                self.refuses(store)

    def test_an_open_ledger_is_never_replaced_by_an_empty_one(self):
        store = FakeDict()
        ledger = Ledger(store, 1000, Clock(at(2026, 12, 27)))
        ledger.open(700)
        with self.assertRaises(ValueError):
            ledger.open()
        self.assertEqual(ledger.left(), 300)


class ConcurrencyTest(unittest.TestCase):
    def together(self, work, count: int) -> list:
        """Runs `work(i)` on many threads at once and returns what each one raised or returned."""
        results: list = [None] * count
        gate = threading.Barrier(count)

        def one(i: int) -> None:
            gate.wait()
            try:
                results[i] = work(i)
            except Exception as error:
                results[i] = error
        threads = [threading.Thread(target=one, args=(i,)) for i in range(count)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        return results

    def test_concurrent_reservations_cannot_overspend(self):
        for _ in range(5):
            store = FakeDict(jitter=0.002)              # lets every read and write interleave
            Ledger(store, 0).open()
            # Each thread has its own ledger object, as each container would.
            results = self.together(lambda i: Ledger(store, 1000).reserve(f"job{i}", 90, 600), 24)
            granted = sum(r is None for r in results)
            refused = [r for r in results if r is not None]
            self.assertLessEqual(granted, 11)            # 11 x 90 fit in 1000
            self.assertTrue(all(isinstance(r, (OverBudget, LedgerUnavailable)) for r in refused), refused)
            self.assertAlmostEqual(Ledger(store, 1000).left(), 1000 - 90 * granted)
            if not any(isinstance(r, LedgerUnavailable) for r in refused):
                self.assertEqual(granted, 11)

    def test_the_same_check_catches_a_ledger_that_is_not_atomic(self):
        class Careless(FakeDict):
            def put(self, key, value, *, skip_if_exists=False):
                return super().put(key, value)           # ignores the condition, as a plain write would
        store = Careless(jitter=0.002)
        Ledger(store, 0).open()
        granted = sum(r is None for r in self.together(lambda i: Ledger(store, 1000).reserve(f"job{i}", 90, 600), 24))
        self.assertGreater(granted, 11)

    def test_reserving_and_settling_at_once_loses_nothing(self):
        store = FakeDict(jitter=0.001)
        Ledger(store, 0).open()
        errors = [r for r in self.together(lambda i: self.life(Ledger(store, 10_000), f"job{i}"), 16) if r is not None]
        self.assertEqual(errors, [])
        self.assertAlmostEqual(Ledger(store, 10_000).left(), 10_000 - 16 * 3 * 7)

    @staticmethod
    def life(ledger: Ledger, name: str) -> None:
        for turn in range(3):
            ledger.reserve(f"{name}-{turn}", 100, 600)
            ledger.settle(f"{name}-{turn}", 7)

    def test_tidy_keeps_the_latest_and_anything_recent(self):
        store, clock = FakeDict(), Clock(at(2026, 12, 1))
        ledger = Ledger(store, 1000, clock)
        ledger.open()
        for day in range(4):
            ledger.reserve(f"job{day}", 1, 60)
            clock.at += DAY / 2
        before = ledger.left()
        ledger.tidy()
        self.assertEqual(sorted(store.data), ["ledger:4", "ledger:5"])
        self.assertEqual(ledger.left(), before)


if __name__ == "__main__":
    unittest.main()
