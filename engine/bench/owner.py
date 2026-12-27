"""The accuracy gate on the owner's own songs: owner.py <folder of labels files> [...]

Drop a song on the deck, correct it in the TUNE tray, listen once through, press SAVE LABELS. Each file holds the engine's
answer next to yours. The pass marks are the ones in docs/BRIEF.md, section 5.3, for 20 songs.
"""
import json
import sys
from pathlib import Path

import mir_eval
import numpy as np

PASS = {"tempo within 1 BPM": 0.95, "key correct": 0.80, "downbeat F": 0.90, "drops within 1 bar": 0.85, "sections within 1 bar": 0.75}


def matched(ref, est, window):
    """(found, asked for, claimed), each reference used once"""
    ref, est = np.sort(ref), np.sort(est)
    if len(ref) == 0 or len(est) == 0:
        return 0, len(ref), len(est)
    return len(mir_eval.util.match_events(ref, est, window)), len(ref), len(est)


def score(f):
    d = json.loads(f.read_text(encoding="utf8"))
    t, e = d["truth"], d["estimate"]
    bar = float(np.median(np.diff(t["downbeats"]))) if len(t["downbeats"]) > 1 else 2.0
    return {
        "title": d["title"], "tempo": abs(t["bpm"] - e["bpm"]) <= 1, "key": t["key"] == e["key"],
        "down": mir_eval.beat.f_measure(np.array(t["downbeats"]), np.array(e["downbeats"])),
        "drops": matched(t["drops"], e["drops"], bar), "sections": matched([s[0] for s in t["sections"][1:]], [s[0] for s in e["sections"][1:]], bar),
    }


if __name__ == "__main__":
    files = sorted({f for a in sys.argv[1:] for f in ([Path(a)] if Path(a).is_file() else Path(a).glob("*labels*.json"))})
    if not files:
        sys.exit(__doc__)
    rows = [score(f) for f in files]
    for r in rows:
        print(f"  {r['title'][:34]:34s} tempo {'ok ' if r['tempo'] else 'NO '} key {'ok ' if r['key'] else 'NO '} downbeats {r['down']:.2f}  drops {r['drops'][0]} of {r['drops'][1]} (claimed {r['drops'][2]})  sections {r['sections'][0]} of {r['sections'][1]} (claimed {r['sections'][2]})")
    share = lambda k: sum(r[k][0] for r in rows) / max(1, sum(r[k][1] for r in rows))
    got = {"tempo within 1 BPM": np.mean([r["tempo"] for r in rows]), "key correct": np.mean([r["key"] for r in rows]), "downbeat F": np.mean([r["down"] for r in rows]),
           "drops within 1 bar": share("drops"), "sections within 1 bar": share("sections")}
    print()
    for k, v in got.items():
        print(f"  {k:24s} {v:.2f}   pass mark {PASS[k]:.2f}   {'pass' if v >= PASS[k] else 'below'}")
    false = sum(r["drops"][2] - r["drops"][0] for r in rows)
    print(f"  drops claimed that are not there: {false}")
    print(f"\n{len(rows)} of 20 songs. " + ("The gate is decided on 20 songs, and on your ears." if len(rows) < 20 else "Numbers that pass while it sounds wrong do not pass."))
    untouched = [r["title"] for r in rows if r["tempo"] and r["key"] and r["down"] > 0.999 and r["drops"][0] == r["drops"][1] == r["drops"][2] and r["sections"][0] == r["sections"][1] == r["sections"][2]]
    if untouched:
        print("No corrections in:", ", ".join(untouched), "- fine if the engine was right, worthless if nobody listened.")
