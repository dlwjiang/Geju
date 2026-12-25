#!/bin/bash
# Explicit one-time setup. A normal build never downloads a compiler or SDK.
set -euo pipefail
cd "$(dirname "$0")/.."
archive=.build/downloads/GhosttyKit.tar.gz
sdk=GhosttyKit.xcframework
slice=macos-arm64_x86_64
pin=cb1ef7091cdef0b581ee2cbd83742b653253523e
sha=413515af9e3739068f91bae98bc33fa1d89d4ea20b35d0fa96b317379bb17ae2
url="https://github.com/manaflow-ai/ghostty/releases/download/xcframework-$pin-crashsubdir-cmux-crash-sentry-off-noi18n-v2/GhosttyKit.xcframework.tar.gz"
mkdir -p .build/downloads
if [[ ! -f "$archive" ]]; then
  curl --fail --location --proto '=https' --proto-redir '=https' --retry 2 "$url" -o "$archive.part"
  echo "$sha  $archive.part" | shasum -a 256 -c -
  mv "$archive.part" "$archive"
fi
echo "$sha  $archive" | shasum -a 256 -c -
tar -xzf "$archive" -C .build "$sdk/$slice" "$sdk/Info.plist"
(cd .build/"$sdk/$slice" && shasum -a 256 -c ../../../scripts/ghostty.sha256)
npm ci --ignore-scripts --no-audit --no-fund
