#!/bin/bash
# Replay locally, independently of the running app and its database.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .build/swift-cache .build/check
swiftc -swift-version 5 -module-cache-path .build/swift-cache -parse-as-library \
  app/Shared/{Model,Flow,Session,Launch,LocalSocket,StatusLine}.swift verification/AuditLifecycle.swift \
  -o .build/check/audit-lifecycle
.build/check/audit-lifecycle
swiftc -swift-version 5 -module-cache-path .build/swift-cache \
  app/Shared/{Model,Flow,Session,Launch,LocalSocket,StatusLine}.swift verification/attention/main.swift \
  -o .build/check/attention
.build/check/attention | node --disable-warning=ExperimentalWarning verification/attention/verify.mjs "$@"
