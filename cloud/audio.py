"""Decides whether an upload is a song by decoding it. Names and content types are claims, not evidence."""
from __future__ import annotations

import subprocess
from pathlib import Path

from .config import MAX_SECONDS

RATE = 44100
# Audio containers only. Playlist formats are left out on purpose: they can make ffmpeg open other files or addresses.
FORMATS = "wav,w64,mp3,flac,ogg,mov,aac,aiff,matroska"


class Rejected(Exception):
    """The upload is not a song this service takes. `code` is part of the API."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _run(command: list[str], timeout: float) -> str:
    try:
        return subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL).stdout
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, UnicodeDecodeError) as error:
        raise Rejected("not-audio") from error


def decode(upload: Path, song: Path, timeout: float = 120) -> float:
    """Writes the upload as 44.1 kHz stereo FLAC and returns its length in seconds."""
    # One second past the limit is enough to tell that a song is too long, whatever its header says.
    _run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-format_whitelist", FORMATS,
          "-i", f"file:{upload}", "-map", "0:a:0", "-map_metadata", "-1", "-t", str(MAX_SECONDS + 1),
          "-ac", "2", "-ar", str(RATE), "-c:a", "flac", "-sample_fmt", "s32", "-f", "flac", f"file:{song}"], timeout)
    length = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f"file:{song}"], 30).strip()
    try:
        seconds = float(length)
    except ValueError as error:
        raise Rejected("not-audio") from error
    if seconds < 1:
        raise Rejected("not-audio")
    if seconds > MAX_SECONDS + 0.05:
        raise Rejected("too-long")
    return seconds
