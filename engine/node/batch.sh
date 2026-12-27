#!/usr/bin/env bash
# Feed files to prepare.mts a few at a time, so a stalled GPU run costs minutes, not the night.
# usage: batch.sh <features dir> <per batch> <flag or -> <wav dir>
cd "$(dirname "$0")/.."
out=$1; n=$2; flag=$3; dir=$4
[ "$flag" = "-" ] && flag=""
for pass in 1 2; do
  ls "$dir"/*.wav | xargs -n "$n" | while read -r files; do
    todo=""
    for f in $files; do [ -f "$out/$(basename "$f" .wav).spec.f16" ] || todo="$todo $f"; done
    [ -n "$todo" ] && timeout $((n * 150)) node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON node/prepare.mts "$out" $flag $todo 2>&1 | grep -E "finished|FAILED|rror"
  done
done
echo "all done: $(ls "$out"/*.spec.f16 | wc -l)"
