#!/bin/bash
# Build with "compile" in the project sandbox. "run" needs a macOS GUI session.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/native.sh
case "$1" in
  compile)
    files=()
    for f in app/Sources/*.swift; do [[ "$f" == app/Sources/main.swift ]] || files+=("$f"); done
    swiftc "${swift_flags[@]}" "${host_flags[@]}" -parse-as-library -D GEJU_TEST app/Shared/*.swift app/Upstream/*.swift "${files[@]}" app/Tests/Traces.swift app/Tests/FixtureChannel.swift app/Tests/NativeSmoke.swift "${host_link[@]}" -o .build/native-smoke
    ;;
  run)
    root=$(mktemp -d "$PWD/.build/native-smoke-XXXXXXXX")
    mkdir -p .build/screens
    node --disable-warning=ExperimentalWarning verification/phone-fixture.mjs
    env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 HOME="$root" CFFIXED_USER_HOME="$root" TMPDIR="$root" SHELL=/bin/zsh \
       .build/native-smoke "$PWD/dist/geju DEV.app/Contents/Resources" "$(node -p process.execPath)"
    codesign --verify --deep --strict "dist/geju DEV.app"
    ;;
  *) exit 64 ;;
esac
