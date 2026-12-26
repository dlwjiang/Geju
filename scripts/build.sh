#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
profile=$1
case "$profile" in
  dev) name='geju DEV'; bundle=io.geju.dev ;;
  stable) name=geju; bundle=io.geju ;;
  *) echo 'Expected dev or stable' >&2; exit 64 ;;
esac
# Desktop tests need a fresh signed bundle even while the user is working
# in DEV. Keep both the app and its live asset markers isolated in that case.
case "${2:-}" in
  '') destination=dist ;;
  --test) destination=.build/check/desktop ;;
  *) echo 'Expected --test or no build flag' >&2; exit 64 ;;
esac
product_path="$destination/$name.app"
check_target() {
  if [[ -e "$product_path" ]]; then
    if [[ -L "$product_path" || "$(plutil -extract CFBundleIdentifier raw "$product_path/Contents/Info.plist" 2>/dev/null || true)" != "$bundle" ]]; then
      echo "Unexpected app identity at $product_path. Leaving it untouched." >&2
      exit 1
    fi
    if lsof -a -d txt -t "$product_path/Contents/MacOS/geju" >/dev/null 2>&1; then
      echo "$name is running. Quit it when safe to end its shells, or use npm run test:desktop to build in isolation." >&2
      exit 1
    fi
  fi
}
check_target
source scripts/native.sh
node -e 'const [v,m]=process.versions.node.split(".").map(Number); if (v<22||v===22&&m<18||v===23&&m<6) { console.error("Install Node 22.18+ or 24+");process.exit(1) }'
mkdir -p "$destination" .build/outputs .build/swift-cache
lock="$destination/.$profile-building"
if ! mkdir "$lock" 2>/dev/null; then
  echo "Another build owns $lock. Wait for it to finish." >&2
  exit 1
fi
trap 'rmdir "$lock"' EXIT
revision=$(node scripts/revision.mjs)
(cd "$slice" && shasum -a 256 -c ../../../scripts/ghostty.sha256)
build=$(mktemp -d "$PWD/.build/outputs/$profile.XXXXXXXX")
assets="$build/assets"
# A failed or in-progress native build must never signal an installed app.
node --disable-warning=ExperimentalWarning scripts/watch.mjs --once "$assets"
product="$build/$name.app"
mac="$product/Contents/MacOS"
res="$product/Contents/Resources"
mkdir -p "$mac" "$res/bin" "$res/ui" "$res/licenses" "$build/AppIcon.iconset"
ditto --norsrc app/Resources "$res"
ditto --norsrc "$assets/ui/$(cat "$assets/ui.txt")" "$res/ui"
ditto --norsrc "$assets/core/$(cat "$assets/core.txt")" "$res"
ditto --norsrc licenses "$res/licenses"
cp app/LICENSE app/THIRD_PARTY_LICENSES.md "$res/licenses/"
cp relay/LICENSE "$res/licenses/Relay-MIT.txt"
for package in react react-dom scheduler; do
  cp "node_modules/$package/LICENSE" "$res/licenses/$package-LICENSE.txt"
done
plist="$product/Contents/Info.plist"
plutil -create xml1 "$plist"
for key in CFBundleDisplayName CFBundleName; do plutil -insert "$key" -string "$name" "$plist"; done
plutil -insert CFBundleIdentifier -string "$bundle" "$plist"
plutil -insert CFBundleExecutable -string geju "$plist"
plutil -insert CFBundleIconFile -string AppIcon "$plist"
plutil -insert CFBundlePackageType -string APPL "$plist"
plutil -insert CFBundleShortVersionString -string 1.0.0 "$plist"
plutil -insert CFBundleVersion -string 1 "$plist"
plutil -insert NSHighResolutionCapable -bool true "$plist"
plutil -insert LSMinimumSystemVersion -string 14.0 "$plist"
plutil -insert LSApplicationCategoryType -string public.app-category.developer-tools "$plist"
plutil -insert NSPrincipalClass -string NSApplication "$plist"
plutil -insert GejuNode -string "$(node -p process.execPath)" "$plist"
if [[ "$profile" == dev ]]; then
  plutil -insert GejuDevelopmentPath -string "$PWD" "$plist"
  plutil -insert GejuNativeRevision -string "$revision" "$plist"
fi
plutil -lint "$plist"
swiftc "${swift_flags[@]}" scripts/Icon.swift -o "$build/icon"
"$build/icon" "$build/AppIcon.iconset" "$profile"
iconutil -c icns "$build/AppIcon.iconset" -o "$res/AppIcon.icns"
swiftc "${swift_flags[@]}" -O -whole-module-optimization app/Shared/*.swift app/CLI/main.swift -o "$res/bin/geju"
swiftc "${swift_flags[@]}" "${host_flags[@]}" -O -whole-module-optimization app/Shared/*.swift app/Upstream/*.swift app/Sources/*.swift "${host_link[@]}" -o "$mac/geju"
codesign --force --sign - --identifier "$bundle.cli" "$res/bin/geju"
codesign --force --sign - "$product"
codesign --verify --deep --strict "$product"
# A developer may edit the native sources or reopen the app during compilation.
finished=$(node scripts/revision.mjs)
if [[ "$revision" != "$finished" ]]; then
  echo 'Native inputs changed during compilation. Rerun the build. The installed app is unchanged.' >&2
  exit 1
fi
check_target
if [[ -e "$product_path" ]]; then mv "$product_path" "$build/previous.app"; fi
if ! mv "$product" "$product_path"; then
  if [[ -d "$build/previous.app" && ! -e "$product_path" ]]; then mv "$build/previous.app" "$product_path"; fi
  exit 1
fi
echo "Built $PWD/$product_path"
