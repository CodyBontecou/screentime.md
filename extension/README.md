# screentime.md browser extension

Counts time on the active tab's domain (hostname only) and sends exact `tab-session` sessions to
the screentime.md desktop app over the localhost bridge (`docs/sync-and-bridge.md`). Private
windows are never tracked. Without the app, sessions stay in extension storage for 30 days and
can be downloaded as JSON.

## Commands (run in `extension/`)

- `npm run build`: writes `dist/chrome` (Chrome, Edge, Brave), `dist/firefox` and `dist/safari`.
  Copies `src/` and the shared `../core/focus-sessions.js` + `../core/collections.js` into each
  folder, writes per-browser manifests and generates the PNG icons. No bundler, no runtime deps.
- `npm run build:safari`: builds `dist/safari` and copies it into the Xcode wrapper's
  `screentime.md for Safari Extension/Resources` (gitignored; run before building in Xcode).
- `npm test`: Node tests of the background logic against a fake `chrome` API and a fake
  desktop app (`scripts/test.js`, runs on the built `dist/chrome`).
- `npm run check`: Prettier, strict `checkJs` for `src/` and `scripts/`, and the tests.

Load unpacked: Chrome `chrome://extensions` › Load unpacked › `dist/chrome`; Firefox
`about:debugging` › Load Temporary Add-on › `dist/firefox/manifest.json`; Safari: build and run
the Xcode project, then enable it in Safari › Settings › Extensions (unsigned builds need
Develop › Allow Unsigned Extensions).

## Safari wrapper

Generated once with:

```sh
xcrun safari-web-extension-converter extension/dist/safari --project-location extension/safari \
  --app-name "screentime.md for Safari" --bundle-identifier tech.isolated.screentime.safari \
  --swift --macos-only --no-open --no-prompt --copy-resources --force
```

After regenerating, set the app target's `PRODUCT_BUNDLE_IDENTIFIER` back to
`tech.isolated.screentime.safari` (the converter derives a different one, and the build fails
because the extension id must be prefixed by the app id). Compile check:

```sh
xcodebuild -project "extension/safari/screentime.md for Safari/screentime.md for Safari.xcodeproj" \
  -scheme "screentime.md for Safari" -configuration Debug \
  -derivedDataPath extension/safari/.derived CODE_SIGNING_ALLOWED=NO build
```

Safari has no `idle` API, so there idle/lock is not detected: window focus and the 1-minute
gap check are the only pauses. Safari reveals tab URLs only for sites the user allows, so the
Safari manifest requests `<all_urls>` (no scripts are injected; only the hostname is read).
