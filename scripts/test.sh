#!/bin/bash
# Pure, offline checks. GUI integration is opt-in via native-smoke.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build/swift-cache .build/check
swift_flags=(-swift-version 5 -module-cache-path .build/swift-cache)
swiftc "${swift_flags[@]}" -parse-as-library app/Shared/*.swift app/Tests/Traces.swift app/Tests/ProtocolExplorer.swift app/Tests/SharedTests.swift -o .build/check/shared
.build/check/shared
swiftc "${swift_flags[@]}" -parse-as-library app/Sources/SummaryWorker.swift verification/SummaryQueue.swift -o .build/check/summary-queue
GEJU_SUMMARY_DISABLE=0 .build/check/summary-queue
bash verification/attention/run.sh
swiftc "${swift_flags[@]}" app/Shared/*.swift app/CLI/main.swift -o .build/check/geju
for script in scripts/*.sh; do bash -n "$script"; done
for file in app/Resources/zsh/.zsh* app/Resources/zsh/.zprofile; do /bin/zsh -n "$file"; done
node --check relay/public/app.js
node --check relay/public/sw.js
node relay/scripts/setup-termprism.mjs
node --disable-warning=ExperimentalWarning --test --test-reporter=spec core/tests/*.test.ts verification/*.test.ts verification/*.test.mjs
(cd relay && node --disable-warning=ExperimentalWarning --test --test-reporter=spec tests/*.test.ts)
if [[ -f .build/GhosttyKit.xcframework/macos-arm64_x86_64/Headers/ghostty.h ]]; then
  source scripts/native.sh
  swiftc -typecheck "${swift_flags[@]}" "${host_flags[@]}" app/Shared/*.swift app/Upstream/*.swift app/Sources/*.swift
fi
