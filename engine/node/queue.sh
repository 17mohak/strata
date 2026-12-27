#!/usr/bin/env bash
# Offline separation queue for the discrete GPU: demo picks, then RWC, then a fixed random 200 of GiantSteps.
cd "$(dirname "$0")/.."
py=.venv-cuda/Scripts/python.exe
js="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON node/features.mts"
$py datasets/separate_cuda.py work/demos/pick work/demos/stems 2>&1 | grep -E "finished|rror"
$js work/demos/stems work/demos/features
for round in 1 2 3 4 5 6 7 8 9 10; do # in rounds, so raw stems never pile up on disk
  $py datasets/separate_cuda.py work/rwc/audio work/rwc/stems 10 2>&1 | grep -E "finished|rror"
  $js work/rwc/stems work/rwc/features --delete
done
echo "rwc done"
