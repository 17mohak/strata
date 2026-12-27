#!/usr/bin/env bash
# Offline separation for the benchmarks. The GPU splits songs without pause while one CPU process turns
# finished stems into features and frees the disk. Nothing else heavy should run: the chips share one power budget.
#   queue.sh rwc | giantsteps
cd "$(dirname "$0")/.."
set=$1
( node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON node/features.mts work/$set/stems work/$set/features --watch --delete ) &
watcher=$!
.venv-cuda/Scripts/python.exe datasets/separate_cuda.py work/$set/${2:-audio} work/$set/stems 2>&1 | grep -E "real time|rror"
wait $watcher
echo "$set: $(ls work/$set/features/*.spec.f16 | wc -l) songs ready"
