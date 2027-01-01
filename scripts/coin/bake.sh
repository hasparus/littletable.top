#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
bakes=()
for coin in polonie sulla; do
  ba --session "coin-$coin" script scripts/coin/relief.js --root "$PWD" \
    --params "{\"coin\":\"$coin\",\"path\":\"$work/$coin.png\"}" >/dev/null &
  bakes+=($!)
done
for bake in "${bakes[@]}"; do wait "$bake"; done
for coin in polonie sulla; do
  ba --session "coin-$coin" session.shutdown >/dev/null
  cwebp -quiet -sharp_yuv -m 6 -q 92 "$work/$coin.png" -o "client/src/coin-$coin.webp"
done
