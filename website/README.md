# Geju Marketing Site

Geju 格局 is a native Mac terminal for parallel coding agents. The demo uses the desktop React UI, Swift pet simulation and studio sprite sheets. The web host supplies sample terminal transcripts, workspaces and activity.

## Syncing from production `ui/`

From the repository root, run:

```bash
npm run build:website
```

`scripts/build-website.mjs` compiles `ui/` into `website/prod/workspace.js` and `website/prod/workspace.css`, builds the pet module when its inputs change and copies `app/Resources/pets/*` into `website/pets/`.

- `website/prod/embed.html` mounts the real prod UI bundle in an iframe (both for the main workspace and the `?view=timeline` / `?view=memory` Manifold sections).
- `website/prod/mock-host.js` implements the `window.webkit.messageHandlers.geju` / `window.gejuReceive` contract with sample workspaces, Ghostty terminal transcripts, completion rings, studio pets, tooltips, and popups.
- `website/prod/embed.css` layers host overlays and the 8 feature-tour CSS toggles on top of `workspace.css` without modifying prod `ui/`.
- `website/app.js` drives only the marketing shell, bottom toggle dock, walkthrough drawer, and `postMessage` sync with the prod embeds.

## Shared workspace pets

Edit behavior in `app/Shared/PetSimulation.swift` and frame placement, shadows, clipping and effects in `app/Shared/PetDrawing.swift`. The desktop draws the result with AppKit. The website compiles those same files with `app/PetWeb/` into WebAssembly. `website/pets.js` forwards measurements, focus and pointer events and paints the resulting Canvas commands. It has no movement rules.

The generated `website/prod/pets.wasm.js` holds the binary as base64 so the demo works on both HTTPS and `file://`. Only the main workspace loads it. The manifest is compiled into the binary and each image URL includes a content version. Include this file and the sprite sheets with the static site.

The build also updates the versioned URLs in `index.html` and `prod/embed.html`. Keep those changes with the generated module so a browser with a cached copy loads the matching host, cursor code and Swift exports.

Ordinary UI builds reuse the generated module after checking its source and binary digests. If the Swift inputs, manifest or compiler script change, the build requires the matching [Swift.org toolchain and WebAssembly SDK](https://www.swift.org/documentation/articles/wasm-getting-started.html). A missing toolchain stops that build before publishing stale behavior. The build does not download or install software.

Use the Swift 6.4.0 release pair. These are the default paths relative to the repository root. You can point the environment variables at equivalent unpacked directories elsewhere.

| Variable | Default location |
| --- | --- |
| `GEJU_SWIFT_WASM_TOOLCHAIN` | `.build/pets-wasm/swift-6.4.0-RELEASE.xctoolchain` containing `usr/bin/swift-frontend` and `usr/bin/wasm-ld` |
| `GEJU_SWIFT_WASM_SDK` | `.build/pets-wasm/swift-6.4.0-RELEASE_wasm.artifactbundle/swift-6.4.0-RELEASE_wasm/wasm32-unknown-wasip1` containing `WASI.sdk` and `swift.xctoolchain` |

The [macOS toolchain](https://download.swift.org/swift-6.4.0-release/xcode/swift-6.4.0-RELEASE/swift-6.4.0-RELEASE-osx.pkg) is signed by Swift Open Source. Check its signature with `pkgutil --check-signature`. The [SDK archive](https://download.swift.org/swift-6.4.0-release/wasm-sdk/swift-6.4.0-RELEASE/swift-6.4.0-RELEASE_wasm.artifactbundle.tar.gz) has SHA-256 `f07b7be3c586d92d7a07051fc6d303b87ebea67eadc40640ba59d5a8b79aa86d` in the [Swift release metadata](https://www.swift.org/api/v1/install/releases.json).

Run `node scripts/pets-wasm.mjs --force` to recompile the module alone. Run `node --test verification/pets.test.mjs` to exercise the shipped module, the browser adapter and the original Sheltie jump regression. On macOS the tests also compile a native drawing target and compare the commands from both builds for identical seeds, inputs and tick intervals.

## Local development

From the repository root, run `npm --prefix website run dev`. Inside `website/`, run `npm run dev`. This uses Python 3’s built-in static server and requires no package installation.

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) and refresh after edits. Press Ctrl+C to stop.

You can also open `website/index.html` directly in a browser — `postMessage` works over `file://` as well as HTTP.

## Deploy to Vercel (One Click)

The compiled `website/prod/` bundle and `website/pets/` assets are committed inside `website/`, so Vercel deploys cleanly with zero build step required.

### Option 1 — Vercel Dashboard (GitHub Import)
1. Push this repository to GitHub.
2. Open [vercel.com/new](https://vercel.com/new) and import your repository.
3. Set **Root Directory** to `website`.
4. Leave **Framework Preset** as `Other` (no build command needed) and click **Deploy**.

### Option 2 — Vercel CLI (Single Command)
```bash
cd website
npx vercel --prod
```
