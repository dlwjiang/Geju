# geju engineering plan audit

> This audit records the original pre-build findings. Some identified gaps have since been addressed in the plan. Section links point to the current equivalents. See the [V1 guide](V1.md) and [verification report](V1_VERIFICATION.md) for subsequent work. The smaller host builds with the pinned GhosttyKit and swiftc. Zig and Rust are outside the selected build path.

25 December 2026 · [Engineering plan](ENGINEERING_PLAN.md) · [Research](RESEARCH.md) · [Project goals](../README.md)

**Keep the Swift host and restartable service split. Revise Phase 0 before forking and defer automatic terminal input.** The first useful milestone is a working terminal with accurate Flight Strips and a read-only Relay that can reconnect.

| Decision | Reason |
| --- | --- |
| Start from `v0.65.2.2` and budget for Zig and Rust. | The installed app includes a later TLS fix. Prebuilt GhosttyKit covers only part of the build. |
| Put the final write check in the host. | An agent can exit to a shell after the service sees “ready.” Relay’s manual controls can force keystrokes. |
| Build the local ticket store and inbox before adding AI. | Phase 3 exposes board writes before storage exists. The board can work with zero provider traffic. |

## Before the first build

### 1. The proposed tag predates the installed app’s TLS fix

[Phase 0](ENGINEERING_PLAN.md#4-hardened-phased-implementation-roadmap) treats the installed version and the source tag as equivalent. The local app’s `Contents/Info.plist` reports version `0.65.2`, build `113`, commit `12023d89f`. That matches [v0.65.2.2](https://github.com/manaflow-ai/cmux/releases/tag/v0.65.2.2). [v0.65.2](https://github.com/manaflow-ai/cmux/releases/tag/v0.65.2) resolves to `9d01f956c`, three commits earlier. The [difference](https://github.com/manaflow-ai/cmux/compare/v0.65.2...v0.65.2.2) includes a [change to use the OS trust store for relay TLS](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/CHANGELOG.md#L5-L8).

**Pin `12023d89feb5425c766ba05e8d8e4cfc176e3991` for the parity build.** Both revisions reference Ghostty `cb1ef7091`. The [published artifact metadata](https://github.com/manaflow-ai/ghostty/releases/tag/xcframework-cb1ef7091cdef0b581ee2cbd83742b653253523e-crashsubdir-cmux-crash-sentry-off-noi18n-v2) matches the [pinned checksum](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/scripts/ghosttykit-checksums.txt#L154). No Ghostty bump is needed for this fix. Assign responsibility for tracking upstream fixes once Sparkle is disabled.

### 2. The documented clean build would stop on this machine

[Research lines 43 and 67–70](RESEARCH.md#L43-L70) assume prebuilt GhosttyKit eliminates Zig and Rust. Upstream [setup](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/scripts/setup.sh#L24-L94) checks Metal, Zig, rustup and Cargo before acquiring the framework. It also initializes submodules, installs toolchains and configures Git hooks. This shell resolved `rustup` but could not resolve `zig`, `rustc` or `cargo`.

- Record the [Ghostty Zig requirement](https://github.com/manaflow-ai/ghostty/blob/cb1ef7091cdef0b581ee2cbd83742b653253523e/build.zig.zon#L6) (0.16.x), the [Rust sidecar pin](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/Native/DiffSidecar/rust-toolchain.toml) (1.88.0), default Cargo for `cmux-cua`, and Go for the unmodified Release target. Inventory bundled helpers before deciding which to remove.
- Treat Xcode 27.1 compatibility as unverified. [Upstream targets Xcode 26](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/CONTRIBUTING.md#L15-L54). Tagged builds default to a shared backend. Specify local backend mode and build-only validation for the first compile. Record clean Debug and Release results separately. Check for outbound connections at first launch with cloud features disabled.

### 3. A separate bundle ID and socket leave shared state

[The workflow](ENGINEERING_PLAN.md#3-repository-structure--isolated-dogfooding-workflow) promises uninterrupted daily use. Upstream [shares hook mappings across installations](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/README.md#L333-L347), and [reload can publish global CLI pointers](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/scripts/reload.sh#L778-L806). Dark Trench’s `install.sh` also edits shared shell and vendor configuration.

**Before daily use**, isolate discovery files, hook/session stores, credentials, Relay ports and data directories. Launch with per-pane configuration and global CLI links disabled. With cmux, geju and geju DEV open, restart DEV and verify each CLI reaches only its own pane, existing sessions survive, and shared hooks and settings are unchanged.

## Before enabling automated input

### 4. A green row cannot authorize a PTY write

[The router](ENGINEERING_PLAN.md#1-architectural-blueprint--ownership-contract) checks readiness in Node before a later write. Between those operations the user can start typing, an approval can open, or the agent can exit to a shell. Dark Trench’s `sidebars/lib/bridge_fsm.py` (40, 151–160, 817–826) models `none / working / blocked / idle / ended`. Unread and worker count are separate. A completed turn can be idle **and** unread.

**Let Swift own the final decision.** Serialize each surface’s deliveries with lifecycle changes. Recheck the host instance, surface generation, conversation, foreground owner, state revision, outstanding requests and draft at dispatch. If the adapter cannot establish a safe recipient, offer inbox delivery or a human draft. A generic PTY cannot guarantee which prompt consumes bytes. Keep permission replies manual unless the adapter can address a specific pending request.

**Test the race directly.** Queue a message for a busy agent, receive an idle event, then return the pane to the shell before dispatch. Repeat with a new agent in the same pane and with a partially typed draft. Expect zero bytes sent in all three cases.

The [Phase 1 port](ENGINEERING_PLAN.md#4-hardened-phased-implementation-roadmap) also misses shell reclaim (I8 in `tests/test_bridge_fsm.py:173–187`). I6–I7 live in `tests/test_flight_strips.mjs:265–355` and need UI tests. Dark Trench’s `docs/reliability-trial.md:9–47` reports **12/16** candidate CLI stress cases passing, with failures involving question handling and mixed or existing anonymous submissions. The fixture bypassed asynchronous delivery. Replay all 16 through the real host queue with turn IDs, delayed stops and one authoritative writer before retiring the shims.

### 5. Chief’s tiers leave other writers unspecified

[Phase 3](ENGINEERING_PLAN.md#4-hardened-phased-implementation-roadmap) enables peer sends before [Chief’s tiers](ENGINEERING_PLAN.md#axis-a-execution-autonomy-tiers) have an enforcement point. Relay’s manual HTTP and WebSocket key paths default to forced delivery (`src/server.ts:2995–3005,3513–3522`). Reusing those paths for an agent would sidestep draft checks.

Give the owner, Relay device, Chief and each MCP client explicit workspace and operation permissions. Enforce them at the host across legacy and new methods. Default peers to scoped inbox messages. Reserve forced keys for explicit owner control. L2 needs enforceable tool limits in the receiving agent because a prompt alone cannot restrict its actions.

Bind each L1 approval to the displayed action, request ID, recipient generation and expiry. Consume it once. Test concurrent phone and desktop clicks, a changed request, revocation while queued and attempts to read another workspace. Only one valid click may act. Record denials and outcomes for every writer without logging prompt contents. See [OWASP transaction authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).

### 6. Restart and delivery semantics are missing

[Phases 2–4](ENGINEERING_PLAN.md#4-hardened-phased-implementation-roadmap) give both the host and service queue responsibilities. A restart after dispatch but before acknowledgement can send the same prompt twice. Relay already handles capability negotiation, event gaps and uncertain writes (`src/cmux-socket.ts:857–917`, `src/cmux.ts:855–872,949–976`).

- Extend the existing protocol. Rebuild from a consistent snapshot after a boot change or event gap. Keep optional PTY output bounded and separate from control events.
- Give each message one ID and one consumption path. An inbox claim must exclude automatic submission. Persist dispatch state, expire stale targets and surface uncertain outcomes for review. Never retry an uncertain write automatically.
- In an isolated test, interrupt the service just before dispatch, between dispatch and acknowledgement, and after acknowledgement but before saving the result. Verify no duplicate input or ticket, no lost approval and no pause in terminal use.
- Treat conversation resume as a new process requiring a fresh binding. Preserve [upstream restore restrictions](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/README.md#L294-L312). With two conversations in the same directory, require an exact ID match or offer manual selection. Never transfer pending writes to a resumed process.

## Before integrating Relay, Chief or a distributed build

| Priority | Finding | Recommended decision |
| --- | --- | --- |
| High | [Relay baseline](ENGINEERING_PLAN.md#1-architectural-blueprint--ownership-contract) is ambiguous. Local HEAD `e24dd13` reports v48. The working tree reports v50, with untracked `src/ws.ts`, `src/e2e.ts` and tests. `package.json` requires Node ≥22.18.0. `src/config.ts:74–78` defaults to TermPrism v6-tiny while the plan names v5. | Identify a reviewed, reproducible snapshot before extracting the driver. Pin the model and verify a clean checkout with matching phone assets, authentication, reconnection and revocation tests. |
| High | [Local operation](../README.md#what-works) and [hosted BYOK observation](ENGINEERING_PLAN.md#axis-b-workspace-data-disclosure-policy-byok-privacy-boundary) have different data boundaries. Even titles and summaries can contain secrets or instructions. | Start with a local deterministic board. Require workspace opt-in for provider calls, preview and redact outgoing fields, keep keys in Keychain and cap spend. Test zero provider traffic by default. [Treat model and ticket text as untrusted](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html). |
| High | [Phase 3 exposes board writes](ENGINEERING_PLAN.md#4-hardened-phased-implementation-roadmap) before Phase 4 defines storage. A finished turn can leave the task blocked or incomplete. | Move the minimal ticket store ahead of `board.*`. Give tickets stable IDs independent of panes and branches. Preserve human edits through replay. Require explicit completion evidence for Done. |
| Release | [Licensing notes](ENGINEERING_PLAN.md#5-licensing--compliance-boundaries) overstate what a socket establishes. The [upstream license](https://github.com/manaflow-ai/cmux/blob/12023d89feb5425c766ba05e8d8e4cfc176e3991/LICENSE#L1-L22) also lists BUSL server directories. | Exclude unused server code, retain sibling MIT notices, inventory shipped dependencies and prepare corresponding source. Review the actual packaging and coupling under [GPLv3 §§5–6](https://gcc.gnu.org/onlinedocs/gcc/Copying.html) before promising independent MIT distribution. |

## Suggested sequence

1. Keep the fork in `app/` with its upstream history, the service in `core/` and shared protocol fixtures in `contracts/`. Preserve the existing docs.
2. Prove isolated build and rollback, then native lifecycle parity and read-only Relay recovery. Keep shortcuts and Flight Strips usable with the service stopped. Specify which styles and templates can reload live and which native UI changes require a rebuild.
3. Ship the local board and inbox first. Add one provider and one request-bound approval flow. Expand to delegated writes only for adapters that pass the safety checks above.

**Scope.** Static review of the planning documents, upstream release and build sources, local app metadata, Dark Trench `14a49ef` and Relay’s local working tree. Sibling paths refer to `../cmux-dark-trench` and `../cmux` from the project root. The stress results are previously recorded. No upstream scripts, builds, servers or live session tests were run. The proposed sub-200 ms restart remains unmeasured.
