#!/bin/bash
# Inspect built profiles without launching either host or any network service.
set -euo pipefail
cd "$(dirname "$0")/.."
for name in geju 'geju DEV'; do
  app="dist/$name.app"
  plist="$app/Contents/Info.plist"
  res="$app/Contents/Resources"
  codesign --verify --deep --strict "$app"
  plutil -lint "$plist"
  id=$(plutil -extract CFBundleIdentifier raw "$plist")
  if [[ "$name" == 'geju DEV' ]]; then
    [[ "$id" == io.geju.dev && "$(plutil -extract GejuDevelopmentPath raw "$plist")" == "$PWD" ]]
  else
    [[ "$id" == io.geju ]]
    if plutil -extract GejuDevelopmentPath raw "$plist" >/dev/null 2>&1; then
      echo 'Fixed build unexpectedly references the development tree' >&2
      exit 1
    fi
  fi
  [[ -x "$app/Contents/MacOS/geju" && -x "$res/bin/geju" ]]
  [[ -x "$(plutil -extract GejuNode raw "$plist")" ]]
  [[ "$(codesign -dv "$res/bin/geju" 2>&1 | grep '^Identifier=')" == "Identifier=$id.cli" ]]
  for file in ui/{index.html,workspace.css,workspace.js,runtime.txt} core/src/{main,link}.ts protocol/types.ts \
      relay/public/{index.html,app.js,sw.js} relay/vendor/termprism/termprism_v6_tiny_int8.onnx \
      ghostty/terminfo/78/xterm-ghostty zsh/.zshrc zsh/.zshenv zsh/.zprofile gemini-defaults.json \
      licenses/{LICENSE,SOURCES.md,Ghostty-MIT.txt,ONNX-Runtime-MIT.txt,Dark-Trench-MIT.txt,Relay-MIT.txt,react-LICENSE.txt}; do
    if [[ ! -s "$res/$file" ]]; then echo "Missing $file in $name" >&2; exit 1; fi
  done
  node --check "$res/ui/workspace.js"
  node --check "$res/core/src/main.ts"
  node --check "$res/relay/public/app.js"
  node --check "$res/relay/public/sw.js"
  [[ ! -e "$res/relay/src/mock-cmux.ts" && ! -e "$res/verification" && ! -e "$res/zsh/.zsh_history" ]]
  printf '%s   %s   %s\n' "$app" "$id" "$("$res/bin/geju" --version)"
done
