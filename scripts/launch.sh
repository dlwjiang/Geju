#!/bin/bash
# Launch a native app from this checkout. The fixed profile never follows DEV edits.
set -euo pipefail
cd "$(dirname "$0")/.."
profile=${1:-}
case "$profile" in
  dev) name='geju DEV'; bundle=io.geju.dev ;;
  stable) name=geju; bundle=io.geju ;;
  *) echo 'Expected dev or stable' >&2; exit 64 ;;
esac
case "${2:-}" in
  '') prepare=0 ;;
  --prepare) prepare=1 ;;
  *) echo 'Use --prepare to check the build without opening a window.' >&2; exit 64 ;;
esac
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'Geju needs macOS 14 or newer.' >&2
  exit 1
fi
app="$PWD/dist/$name.app"
binary="$app/Contents/MacOS/geju"
plist="$app/Contents/Info.plist"
reason=''
if [[ ! -x "$binary" ]]; then
  reason='First build'
elif [[ "$(plutil -extract CFBundleIdentifier raw "$plist" 2>/dev/null || true)" != "$bundle" ]]; then
  echo "Unexpected app identity at $app. Check the bundle before launching." >&2
  exit 1
elif [[ "$profile" == dev ]]; then
  # Check directories as well as files to detect deleted and renamed native sources.
  if [[ "$(plutil -extract GejuDevelopmentPath raw "$plist" 2>/dev/null || true)" != "$PWD" ||
        "$(plutil -extract GejuNode raw "$plist" 2>/dev/null || true)" != "$(node -p process.execPath)" ]]; then
    reason='Development path or Node changed'
  elif [[ -n "$(find app/Sources app/Shared app/CLI app/Resources app/Upstream app/ProcessInfo.h \
      scripts/Icon.swift scripts/build.sh scripts/native.sh scripts/ghostty.sha256 -newer "$binary" -print -quit)" ]]; then
    reason='Native sources changed'
  fi
fi

if [[ -n "$reason" && -x "$binary" ]] && lsof -t "$binary" >/dev/null 2>&1; then
  echo "Quit $name when it is safe to end its shells, then rerun this command. The running app was left untouched." >&2
  exit 1
fi
if [[ "$profile" == dev || -n "$reason" ]]; then
  node -e 'const [v,m]=process.versions.node.split(".").map(Number); if (v<22||v===22&&m<18||v===23&&m<6) { console.error("Use Node 24 or Node 22.18+.");process.exit(1) }'
  sdk=.build/GhosttyKit.xcframework/macos-arm64_x86_64
  if [[ ! -f "$sdk/ghostty-internal.a" || ! -f "$sdk/Headers/ghostty.h" ||
        ! -f node_modules/typescript/bin/tsc || ! -f node_modules/react/package.json ||
        ! -f node_modules/react-dom/package.json || ! -f node_modules/scheduler/package.json ]]; then
    echo 'Preparing the pinned GhosttyKit SDK and locked npm packages…'
    bash scripts/bootstrap.sh
  fi
fi
if [[ -n "$reason" ]]; then
  printf '%s. Building %s...\n' "$reason" "$name"
  bash scripts/build.sh "$profile"
else
  codesign --verify --deep --strict "$app"
fi
if (( prepare )); then
  if [[ "$profile" == dev && -z "$reason" ]]; then
    node --disable-warning=ExperimentalWarning scripts/watch.mjs --once
  fi
  echo "Ready to open $app"
  exit 0
fi
echo "Opening $app"
open "$app"
if [[ "$profile" == dev ]]; then
  echo 'In geju DEV, press ⌘O to open a project and ⌘D to split the terminal.'
  echo 'Leave this terminal running for hot reload. Ctrl+C stops watching and leaves the app open.'
  exec node --disable-warning=ExperimentalWarning scripts/watch.mjs
fi
