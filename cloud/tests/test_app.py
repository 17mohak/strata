"""The whole service over HTTP, with Modal replaced by a stand-in and HTDemucs by a copy of the song."""
import contextlib
import importlib
import io
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

try:
    from fastapi.testclient import TestClient
except (ImportError, RuntimeError):
    TestClient = None

from cloud import config

from .fakes import install_modal

SITE = "https://strata.example"
JOB = "0123456789abcdef" * 2


def load(folder: Path):
    """A fresh copy of cloud.app on a fresh fake Modal."""
    modal = install_modal(folder)
    sys.modules.pop("cloud.app", None)
    app = importlib.import_module("cloud.app")
    app.DATA = folder
    return modal, app


class DefinitionTest(unittest.TestCase):
    """What the budget relies on has to be what Modal is told."""

    def setUp(self):
        self.modal, self.app = load(Path(tempfile.gettempdir()))

    def tearDown(self):
        sys.modules.pop("modal"), sys.modules.pop("cloud.app")

    def test_a_job_cannot_cost_more_than_it_reserves(self):
        options = self.modal.functions["split"].options
        self.assertEqual(options["timeout"] + options["startup_timeout"], config.RESERVE_SECONDS)
        self.assertEqual(options["retries"], 0)
        self.assertTrue(options["single_use_containers"])
        self.assertEqual(options["gpu"], config.GPU)
        # Request and limit are equal, so use cannot rise above what the price was worked out for.
        self.assertEqual(options["cpu"], (config.CPU_CORES, config.CPU_CORES))
        self.assertEqual(options["memory"], (config.MEMORY_GIB * 1024, config.MEMORY_GIB * 1024))
        self.assertIsNotNone(options["max_containers"])
        for unwanted in ("min_containers", "buffer_containers", "region", "nonpreemptible"):
            self.assertNotIn(unwanted, options)

    def test_the_timer_runs_often_enough(self):
        self.assertEqual(self.modal.functions["sweep"].options["schedule"], {"minutes": config.SWEEP_MINUTES})
        self.assertLess(config.SWEEP_MINUTES * 60, config.KEEP_SECONDS)
        self.assertGreater(config.KEEP_SECONDS, config.JOB_LIFETIME_SECONDS)

    def test_settings_fail_closed(self):
        self.assertEqual(config.read_settings({}).budget_seconds, 0)
        self.assertEqual(config.read_settings({}).origins, ())
        for value in ("", "ten", "-5", "nan", "inf"):
            self.assertEqual(config.read_settings({"STRATA_MONTHLY_BUDGET_USD": value}).budget_seconds, 0, value)
        with self.assertRaises(ValueError):
            config.read_settings({"STRATA_ORIGINS": "*"})
        read = config.read_settings({"STRATA_ORIGINS": f"{SITE}/, http://localhost:3000", "STRATA_MONTHLY_BUDGET_USD": "5"})
        self.assertEqual(read.origins, (SITE, "http://localhost:3000"))
        self.assertAlmostEqual(read.budget_seconds * config.PRICE_PER_SECOND, 5)


@unittest.skipUnless(TestClient, "needs fastapi and httpx")
@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class HttpTest(unittest.TestCase):
    budget = "1"

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, ignore_errors=True)
        settings = mock.patch.dict(os.environ, {"STRATA_ORIGINS": SITE, "STRATA_MONTHLY_BUDGET_USD": self.budget})
        settings.start()
        self.addCleanup(settings.stop)
        self.modal, self.app = load(self.folder / "data")
        self.addCleanup(lambda: (sys.modules.pop("modal"), sys.modules.pop("cloud.app")))
        with contextlib.redirect_stdout(io.StringIO()):
            self.app.open_ledger()
        self.client = TestClient(self.modal.functions["web"].function(), headers={"Origin": SITE}, raise_server_exceptions=False)
        song = self.folder / "song.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=440:d=4", str(song)], check=True)
        self.song = song.read_bytes()

    def split(self):
        """What Modal would do with the spawned job."""
        def copies(song: Path, folder: Path) -> float:
            for stem in config.STEMS:
                shutil.copy(song, folder / f"{stem}.flac")
            return 1.0
        with mock.patch.object(self.app, "separate", copies):
            name, args, _ = self.modal.spawned[-1]
            self.modal.functions[name].function(*args)

    def test_a_song_goes_in_and_four_stems_come_out(self):
        self.assertEqual(self.client.get("/").json(), {"state": "ready", "wait": 0})
        answer = self.client.post(f"/jobs/{JOB}", content=self.song)
        self.assertEqual((answer.status_code, answer.json()), (202, {"state": "waiting"}))
        self.assertEqual(self.client.get(f"/jobs/{JOB}/drums.flac").status_code, 404)
        self.split()
        self.assertEqual(self.client.get(f"/jobs/{JOB}").json(), {"state": "done", "gain": 1.0})
        for stem in config.STEMS:
            answer = self.client.get(f"/jobs/{JOB}/{stem}.flac")
            self.assertEqual((answer.status_code, answer.headers["content-type"], answer.content[:4]), (200, "audio/flac", b"fLaC"))
        self.assertEqual(self.client.delete(f"/jobs/{JOB}").status_code, 204)
        answer = self.client.get(f"/jobs/{JOB}")
        self.assertEqual((answer.status_code, answer.json()), (404, {"error": "gone"}))
        self.assertEqual(list((self.folder / "data").iterdir()), [])

    def test_only_listed_sites_get_in(self):
        for origin in ({"Origin": "https://evil.example"}, {"Origin": "null"}, {"Origin": f"{SITE}.evil.example"}):
            for method, path in (("GET", "/"), ("POST", f"/jobs/{JOB}"), ("DELETE", f"/jobs/{JOB}")):
                answer = self.client.request(method, path, headers=origin)
                self.assertEqual((answer.status_code, answer.headers.get("access-control-allow-origin")), (403, None))
        bare = TestClient(self.client.app)
        self.assertEqual(bare.get("/").status_code, 403)
        self.assertEqual(self.client.get("/").headers["access-control-allow-origin"], SITE)

    def test_preflight(self):
        ask = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"}
        self.assertEqual(self.client.options(f"/jobs/{JOB}", headers=ask).status_code, 200)
        self.assertEqual(self.client.options(f"/jobs/{JOB}", headers={**ask, "Origin": "https://evil.example"}).status_code, 400)

    def test_size_is_capped_by_announcement_and_by_count(self):
        with mock.patch.object(config, "MAX_BYTES", 3_000_000):
            answer = self.client.post(f"/jobs/{JOB}", content=bytes(3_000_001))
            self.assertEqual((answer.status_code, answer.json()), (413, {"error": "too-large"}))
            answer = self.client.post(f"/jobs/{JOB}", content=(bytes(1 << 20) for _ in range(5)))   # chunked, so nothing is announced
            self.assertEqual(answer.status_code, 413)
        self.assertEqual(self.modal.spawned, [])

    def test_the_file_is_judged_by_its_content(self):
        answer = self.client.post(f"/jobs/{JOB}", content=b"MZ" + bytes(9000), headers={"Content-Type": "audio/mpeg"})
        self.assertEqual((answer.status_code, answer.json()), (422, {"error": "not-audio"}))

    def test_rate_limit(self):
        for i in range(config.UPLOADS_PER_CLIENT):
            self.assertEqual(self.client.post(f"/jobs/{i:032x}", content=b"x").status_code, 422)
        answer = self.client.post(f"/jobs/{JOB}", content=self.song)
        self.assertEqual((answer.status_code, answer.json()), (429, {"error": "too-many"}))
        self.assertTrue(0 < int(answer.headers["retry-after"]) <= config.UPLOAD_WINDOW_SECONDS)
        self.assertEqual(answer.headers["access-control-allow-origin"], SITE)

    def test_out_of_credit_and_unreadable_ledger(self):
        allowed = int(float(self.budget) / config.PRICE_PER_SECOND // config.RESERVE_SECONDS)
        self.assertGreater(allowed, config.UPLOADS_PER_CLIENT)
        self.app.make_service()._ledger.reserve("other jobs", (allowed - 1) * config.RESERVE_SECONDS, 1e6)
        self.assertEqual(self.client.post(f"/jobs/{JOB}", content=self.song).status_code, 202)
        answer = self.client.post(f"/jobs/{'f' * 32}", content=self.song)
        self.assertEqual((answer.status_code, answer.json()["error"]), (402, "out-of-credit"))
        self.assertRegex(answer.json()["until"], r"^\d{4}-\d\d-01$")
        self.assertEqual(self.client.get("/").json()["state"], "out-of-credit")
        self.modal.store.broken = {"keys"}
        self.assertEqual(self.client.get("/").json(), {"state": "unavailable"})
        answer = self.client.post(f"/jobs/{'e' * 32}", content=self.song)
        self.assertEqual((answer.status_code, answer.json()), (503, {"error": "unavailable"}))
        self.assertEqual(len(self.modal.spawned), 1)

    def test_cancelling(self):
        self.client.post(f"/jobs/{JOB}", content=self.song)
        self.assertEqual(self.client.delete(f"/jobs/{JOB}").status_code, 204)
        self.assertEqual(self.modal.cancelled, ["fc-0"])


if __name__ == "__main__":
    unittest.main()
