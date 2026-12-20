#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${BRAID_RELEASE_TAG:-dev}
[[ "$tag" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 64
target=$(node -p 'process.platform+"-"+process.arch')
name=braid-$tag-$target
pnpm --dir packages run build
mkdir -p dist
stage=$(mktemp -d "$PWD/dist/stage.XXXXXXXX")
trap 'rm -r "$stage"' EXIT
install -m 755 packages/cli/build/braid "$stage/braid"
cp LICENSE README.md "$stage/"
cp packages/README.md "$stage/guide.md"
export COPYFILE_DISABLE=1
tar -C "$stage" -czf "dist/$name.tar.gz" braid LICENSE README.md guide.md
(cd dist && shasum -a 256 "$name.tar.gz" > "$name.tar.gz.sha256")
bash scripts/verify-package.sh "dist/$name.tar.gz"
