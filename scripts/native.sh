# Shared flags for a local architecture build and native integration tests.
slice=.build/GhosttyKit.xcframework/macos-arm64_x86_64
if [[ ! -d "$slice" ]]; then
  printf '%s\n' 'Missing GhosttyKit. Run bash scripts/bootstrap.sh once.' >&2
  exit 1
fi
swift_flags=(-swift-version 5 -target "$(uname -m)-apple-macosx14.0" -module-cache-path .build/swift-cache)
host_flags=(-import-objc-header app/ProcessInfo.h -I "$slice/Headers")
host_link=("$slice/ghostty-internal.a" -lc++ -framework AppKit -framework WebKit -framework QuartzCore
  -framework Carbon -framework Metal -framework MetalKit -framework IOSurface -framework CoreText
  -framework CoreVideo -framework CoreGraphics -framework Security -framework UniformTypeIdentifiers
  -framework CoreFoundation -framework IOKit -framework CoreServices -framework Accelerate -framework AudioToolbox -framework UserNotifications)
