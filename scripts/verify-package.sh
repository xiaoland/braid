#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$1")"
archive=$(basename "$1")
shasum -a 256 -c "$archive.sha256"
stage=$(mktemp -d "$PWD/verify.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
tar -xzf "$archive" -C "$stage"
cd "$stage"
test -x braid
test -s LICENSE
test -s guide.md
env -i PATH=/missing ./braid --help > usage.txt
grep -q 'braid worker' usage.txt
if ./braid run > /dev/null 2>&1; then exit 1; fi
