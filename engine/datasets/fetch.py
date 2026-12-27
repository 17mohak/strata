"""Download evaluation audio. Everything lands in engine/work/ (git-ignored).

  rwc         RWC Popular, 100 songs, CC BY-NC 4.0 (Zenodo 17177919) + community annotations
  giantsteps  GiantSteps key and tempo sets, 2-minute EDM previews hosted by JKU Linz for research
  demos       full-length CC BY / CC0 candidates from the Free Music Archive dataset
"""
import csv
import hashlib
import io
import json
import subprocess
import sys
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from remotezip import RemoteZip

WORK = Path(__file__).resolve().parent.parent / "work"
RWC = "https://zenodo.org/api/records/17177919/files/RWC-CGJPR.zip/content"
FMA_FULL = "https://os.unil.cloud.switch.ch/fma/fma_full.zip"


def pull_zip(url, pick, dest, workers=4):
    """Copy selected members out of a huge remote zip with HTTP range requests."""
    dest.mkdir(parents=True, exist_ok=True)
    with RemoteZip(url) as z:
        todo = [(i.filename, i.file_size) for i in z.infolist() if pick(i.filename)]
    todo = [(n, s) for n, s in todo if not ((dest / Path(n).name).exists() and (dest / Path(n).name).stat().st_size == s)]
    print(len(todo), "files,", round(sum(s for _, s in todo) / 1e9, 2), "GB", flush=True)
    chunks = [todo[i::workers] for i in range(workers)]

    def work(items):
        if not items:
            return
        with RemoteZip(url) as z:
            for n, _ in items:
                for attempt in range(4):
                    try:
                        data = z.read(n)
                        break
                    except Exception as e:
                        print("retry", n, type(e).__name__, flush=True)
                        z = RemoteZip(url)
                else:
                    continue
                (dest / Path(n).name).write_bytes(data)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(work, chunks))
    print("done", len(list(dest.iterdir())), flush=True)


def rwc():
    ann = WORK / "rwc" / "annotations"
    if not ann.exists():
        subprocess.run(["git", "clone", "-q", "--depth", "1", "https://github.com/rwc-music/rwc-annotations", str(ann)], check=True)
    pull_zip(RWC, lambda n: "RWC-P/" in n and n.lower().endswith(".wav"), WORK / "rwc" / "audio")


def giantsteps():
    root = WORK / "giantsteps"
    root.mkdir(parents=True, exist_ok=True)
    for name in ("key", "tempo"):
        if not (root / name).exists():
            subprocess.run(["git", "clone", "-q", "--depth", "1", f"https://github.com/GiantSteps/giantsteps-{name}-dataset", str(root / name)], check=True)
    md5 = {}
    for f in root.glob("*/md5/*.md5"):
        md5[f.name.removesuffix(".md5") + ".mp3"] = f.read_text().split()[0]
    (root / "audio").mkdir(exist_ok=True)
    fails = []

    def get(item):
        name, digest = item
        out = root / "audio" / name
        if out.exists():
            return
        for base in ("https://www.cp.jku.at/datasets/giantsteps/backup/", "http://geo-samples.beatport.com/lofi/"):
            try:
                r = requests.get(base + name, timeout=40)
                if r.ok and hashlib.md5(r.content).hexdigest() == digest:
                    out.write_bytes(r.content)
                    return
            except requests.RequestException:
                pass
        fails.append(name)

    with ThreadPoolExecutor(8) as ex:
        list(ex.map(get, md5.items()))
    print("giantsteps", len(list((root / "audio").iterdir())), "of", len(md5), "failed", len(fails), flush=True)


def gsmtg():
    """GiantSteps-MTG key set: training data for our key model. No song overlaps the GiantSteps test set."""
    root = WORK / "gsmtg"
    if not root.exists():
        subprocess.run(["git", "clone", "-q", "--depth", "1", "https://github.com/GiantSteps/giantsteps-mtg-key-dataset", str(root)], check=True)
    (root / "audio").mkdir(exist_ok=True)

    def get(f):
        name = f.name.removesuffix(".md5") + ".mp3"
        out = root / "audio" / name
        if out.exists():
            return
        try:
            r = requests.get("https://www.cp.jku.at/datasets/giantsteps/mtg_key_backup/" + name, timeout=40)
            if r.ok and hashlib.md5(r.content).hexdigest() == f.read_text().split()[0]:
                out.write_bytes(r.content)
        except requests.RequestException:
            pass

    with ThreadPoolExecutor(6) as ex:
        list(ex.map(get, sorted((root / "md5").glob("*.md5"))))
    print("gsmtg", len(list((root / "audio").iterdir())), flush=True)


def demos():
    ids = {f"{int(i):06d}.mp3" for i in json.loads((WORK / "demo_candidates.json").read_text())}
    pull_zip(FMA_FULL, lambda n: Path(n).name in ids, WORK / "demos" / "mp3")


if __name__ == "__main__":
    for name in sys.argv[1:]:
        {"rwc": rwc, "giantsteps": giantsteps, "demos": demos, "gsmtg": gsmtg}[name]()
