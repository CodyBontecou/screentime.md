# Development

## Desktop app (`desktop/`)

From `desktop/`:

- `npm start`: runs the app from source (Electron, no packaging).
- `npm run dist:dev`: builds an unsigned Apple-silicon app at `dist/mac-arm64/screentime.md.app`.
  Quit the running copy first: the app allows one instance.
- `npm run check`: the desktop checks (also run `npm run check` at the repo root).

Both scripts run `scripts/prepare.js` first, which copies the shared `core/` into
`desktop/shared/core`. Never edit that copy.

### Pro for debugging (`--dev-pro`)

A development build can't buy Pro: purchases only work in the Mac App Store build. To get past the
paywall, start it with `--dev-pro` (or `SCREENTIME_DEV_PRO=1`):

```sh
open -n desktop/dist/mac-arm64/screentime.md.app --args --dev-pro
npm start -- --dev-pro   # from source
```

`--dev-pro` saves a lifetime Pro entitlement in the profile's `settings.json`, so that profile stays
Pro when you open it later without the flag. To lock it again, quit the app and set `entitlement` back
to `{"pro": false, ...}` in `settings.json`, or use a throwaway profile (below). For screentime.md
Cloud, `--dev-pro` also sends a test proof, which only a local server with `ALLOW_DEV_PROOF=1`
accepts (`docs/cloud-sync.md`). The Mac App Store build ignores the flag and the variable.

The phone app's equivalent is `EXPO_PUBLIC_DEV_PRO=1` (`client/env.js`).

### Profiles and test switches

A development build uses the real profile (`~/Library/Application Support/screentime.md`) and its
sync folder. Anything you change there, such as deleting a device's files, reaches your other
devices. To work on fictional data instead:

```sh
cd desktop
node scripts/prepare.js && node scripts/sample-folder.js <dir>
npm start -- --data-dir=<dir>/data --dev-pro
```

`sample-folder.js` writes 30 days of a sample iPhone and a sample MacBook to `<dir>/sync` and a profile
at `<dir>/data` that points at it. Run it again to reset.

Other switches, all ignored in the Mac App Store build (`desktop/main/index.js`):

| Switch                | Effect                                                      |
| --------------------- | ----------------------------------------------------------- |
| `--data-dir=<path>`   | profile folder instead of the real one                      |
| `--cloud-base=<url>`  | screentime.md Cloud server (key kept in the profile folder) |
| `--icloud-root=<dir>` | stands in for iCloud Drive                                  |
| `--pick-folder=<dir>` | answers folder dialogs without showing them                 |
| `--notify-log=<file>` | writes notifications to a file instead of showing them      |

### Argent e2e tests

The desktop tests live in `.argent/e2e/` and `desktop/.argent/e2e/`. Each header lists the profile
and switches it needs. Most start from `sample-folder.js` with `--dev-pro`.
