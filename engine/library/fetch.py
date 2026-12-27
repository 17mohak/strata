"""The match library's source: 30-second clips of openly licensed songs from the Free Music Archive dataset.

  fetch.py plan [size]    read every shard's text columns, choose the songs, write work/library/plan.json
  fetch.py audio          download the chosen clips to work/library/audio (resumable)

Apple's terms do not allow previews to be analysed this way, so popular songs come from FMA instead: the most
played tracks under a Creative Commons licence. Only numbers derived from the clips are published, never audio.
"""
import csv
import json
import random
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem

WORK = Path(__file__).resolve().parent.parent / "work" / "library"
REPO, SHARDS = "datasets/benjamin-paine/free-music-archive-large/data", 171
# top-level genres a DJ, editor or producer would dig in; the rest (spoken, noise, field recordings) have no beat to match
GENRES = {"Electronic": 1.0, "Hip-Hop": 1.0, "Pop": 1.0, "Soul-RnB": 1.0, "Rock": 0.55, "International": 0.6, "Jazz": 0.5, "Folk": 0.35, "Instrumental": 0.3}
PER_ARTIST = 4
NOT_OPEN = {31}  # "FMA Sound Recording Common Law": all rights reserved


def open_shard(fs, n):
    return pq.ParquetFile(fs.open(f"{REPO}/train-{n:05d}-of-{SHARDS:05d}.parquet", block_size=2**20))


def plan(size):
    # the dataset numbers genres by their place in its own card, not by the archive's genre id
    by_id = {r["genre_id"]: r for r in csv.DictReader(open(WORK / "genres.csv", encoding="utf8"))}
    by_name = {r["title"].strip().lower(): r for r in by_id.values()}
    card = (WORK / "card.md").read_text(encoding="utf8")
    card = card[card.index("- name: genres") : card.index("- name: tags")]
    names = {int(n): t.strip().strip("'\"") for n, t in re.findall(r"'(\d+)':\s*(.+)", card)}
    genres = {n: (t, by_id[by_name[t.lower()]["top_level"]]["title"]) for n, t in names.items() if t.lower() in by_name}
    fs = HfFileSystem(token=False)

    def text(n):
        for attempt in range(4):
            try:
                f, rows = open_shard(fs, n), []
                for g in range(f.metadata.num_row_groups):
                    t = f.read_row_group(g, columns=["title", "url", "artist", "genres", "listens", "license", "allow_derivatives", "released"]).to_pylist()
                    rows += [{**r, "shard": n, "group": g, "row": i} for i, r in enumerate(t)]
                return rows
            except Exception as e:
                print("retry", n, type(e).__name__, flush=True)
        return []

    cache = WORK / "rows.json"
    if not cache.exists():
        with ThreadPoolExecutor(12) as ex:
            rows = [r for part in ex.map(text, range(SHARDS)) for r in part]
        cache.write_text(json.dumps(rows, default=str), encoding="utf8")
    rows = json.loads(cache.read_text(encoding="utf8"))
    print(len(rows), "clips in the dataset;", Counter(r["license"] for r in rows).most_common(8), flush=True)
    good = []
    for r in rows:
        known = [g for g in r["genres"] or [] if g in genres]
        tops = [genres[g][1] for g in known]
        if not tops or not r["title"] or not r["artist"] or r["license"] in (None, *NOT_OPEN):
            continue
        top = Counter(tops).most_common(1)[0][0]
        if top in GENRES and r["listens"] >= 1500:
            good.append({**r, "top": top, "genre": genres[known[-1]][0], "value": GENRES[top] * min(1.0, (r["listens"] / 20000) ** 0.35)})
    print(len(good), "eligible,", Counter(g["top"] for g in good).most_common(), flush=True)
    # Clips come a hundred to a block, so take the blocks that hold the most good songs for the download.
    groups, artist, chosen = defaultdict(list), Counter(), []
    for g in good:
        groups[g["shard"], g["group"]].append(g)
    def worth(rows):
        seen, total = Counter(), 0
        for r in sorted(rows, key=lambda r: -r["value"]):
            if artist[r["artist"]] + seen[r["artist"]] < PER_ARTIST:
                seen[r["artist"]] += 1
                total += r["value"]
        return total
    blocks = 0
    value = {k: worth(v) for k, v in groups.items()}
    while len(chosen) < size and groups:
        # values only fall as artists fill up, so a stale best is re-checked before it is taken
        k = max(value, key=value.get)
        now = worth(groups[k])
        if now < value[k] - 1e-9:
            value[k] = now
            continue
        take = 0
        for r in sorted(groups.pop(k), key=lambda r: -r["value"]):
            if artist[r["artist"]] < PER_ARTIST:
                artist[r["artist"]] += 1
                chosen.append({x: r[x] for x in ("title", "artist", "url", "license", "listens", "top", "genre", "shard", "group", "row")})
                take += 1
        del value[k]
        blocks += 1
    print(len(chosen), "songs by", len(artist), "artists from", blocks, "blocks,", Counter(c["top"] for c in chosen).most_common(), flush=True)
    (WORK / "plan.json").write_text(json.dumps(chosen, ensure_ascii=False), encoding="utf8")


def audio():
    chosen = json.loads((WORK / "plan.json").read_text(encoding="utf8"))
    out = WORK / "audio"
    out.mkdir(exist_ok=True)
    blocks = defaultdict(list)
    for i, c in enumerate(chosen):
        blocks[c["shard"], c["group"]].append((i, c["row"]))
    order = list(blocks)
    random.Random(3).shuffle(order)
    fs = HfFileSystem(token=False)
    done = {p.stem for p in (WORK / "seen").glob("*")} if (WORK / "seen").exists() else set()

    def one(k):
        todo = [(i, r) for i, r in blocks[k] if not (out / f"{i:05d}.mp3").exists() and f"{i:05d}" not in done]
        for attempt in range(4):
            if not todo:
                return
            try:
                col = open_shard(fs, k[0]).read_row_group(k[1], columns=["audio"]).column("audio").combine_chunks()
                for i, r in todo:
                    tmp = out / f"{i:05d}.part"
                    tmp.write_bytes(col[r].as_py()["bytes"])
                    tmp.rename(out / f"{i:05d}.mp3")
                return
            except Exception as e:
                print("retry", k, type(e).__name__, str(e)[:80], flush=True)

    with ThreadPoolExecutor(2) as ex:
        for n, _ in enumerate(ex.map(one, order), 1):
            if n % 5 == 0:
                print(n, "of", len(order), "blocks", flush=True)
    print("done")


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    plan(int(sys.argv[2]) if len(sys.argv) > 2 else 3000) if sys.argv[1] == "plan" else audio()
