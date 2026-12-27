import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from cloud.audio import Rejected, decode


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class DecodeTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def make(self, name: str, seconds: float, *options: str) -> Path:
        path = self.folder / name
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=440:r=48000:d={seconds}", *options, str(path)], check=True)
        return path

    def check(self, upload: Path) -> float:
        return decode(upload, self.folder / "song.flac")

    def rejected(self, upload: Path) -> str:
        with self.assertRaises(Rejected) as caught:
            self.check(upload)
        return caught.exception.code

    def test_accepts_songs_whatever_they_are_called(self):
        for name, options in (("a.wav", ()), ("a.mp3", ()), ("a.flac", ()), ("a.m4a", ()), ("a.ogg", ("-c:a", "libvorbis"))):
            with self.subTest(name=name):
                upload = self.make(name, 3, *options).rename(self.folder / "upload.exe")
                self.assertAlmostEqual(self.check(upload), 3, delta=0.1)
        info = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,sample_rate,channels", "-of", "csv=p=0",
                               str(self.folder / "song.flac")], capture_output=True, text=True).stdout.strip()
        self.assertEqual(info, "flac,44100,2")

    def test_rejects_what_only_claims_to_be_a_song(self):
        files = {"empty.wav": b"", "text.mp3": b"not a song at all" * 1000, "header.wav": b"RIFF\x24\x00\x00\x00WAVEfmt ",
                 "zeros.flac": b"fLaC" + bytes(5000)}
        for name, content in files.items():
            with self.subTest(name=name):
                (self.folder / name).write_bytes(content)
                self.assertEqual(self.rejected(self.folder / name), "not-audio")

    def test_rejects_playlists_that_point_elsewhere(self):
        secret = self.make("secret.wav", 3)
        playlist = self.folder / "list.mp3"
        for content in (f"#EXTM3U\n#EXTINF:3,\n{secret}\n#EXT-X-ENDLIST\n", f"ffconcat version 1.0\nfile '{secret}'\n"):
            playlist.write_text(content)
            self.assertEqual(self.rejected(playlist), "not-audio")

    def test_rejects_a_video_without_sound(self):
        path = self.folder / "silent.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=d=2:s=64x64", str(path)], check=True)
        self.assertEqual(self.rejected(path), "not-audio")

    def test_length_limits(self):
        self.assertEqual(self.rejected(self.make("long.mp3", 601, "-b:a", "32k")), "too-long")
        self.assertEqual(self.rejected(self.make("short.wav", 0.5)), "not-audio")
        self.assertAlmostEqual(self.check(self.make("limit.flac", 600)), 600, delta=0.05)


if __name__ == "__main__":
    unittest.main()
