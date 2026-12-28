# Development

## iPhone App Store release (`scripts/release-ios.sh`)

```sh
scripts/release-ios.sh              # prebuild, archive, export the .ipa, upload to App Store Connect
scripts/release-ios.sh --no-upload  # stop after the .ipa (.derived/release/export)
scripts/release-ios.sh --unsigned   # unsigned archive only: checks that the release build compiles
scripts/release-ios.sh --verify X.ipa  # check the Family Controls entitlement of an .ipa (also runs before every upload)
```

`scripts/test-release-ios-verify.sh` tests `--verify` on any OS with stub `codesign`, `PlistBuddy` and
`unzip`; `npm run check` (and so CI) runs it.

The script:

1. Refuses to run while any `EXPO_PUBLIC_*` switch that `client/env.js` reads (sample data, dev Pro,
   local Cloud, `EXPO_PUBLIC_ALLOW_SAMPLE`) is set in the environment or in `.env`, `.env.local`,
   `.env.production` or `.env.production.local`. Those values are baked into the bundle. `.env*`
   files are git-ignored.
2. Runs `npx expo prebuild -p ios --clean`, with the widget only when you pass `SCREENTIME_WIDGET=1`
   (its App Group needs matching profiles; see the README).
3. Archives the Release build with `-derivedDataPath .derived/release`, exports it with an
   `ExportOptions.plist` it writes there (method `app-store-connect`, team `67KC823C9A`, manual
   signing), and uploads the `.ipa` with `asc builds upload` to App Store Connect app 6841074668.

Settings come from the environment; never commit keys or profiles:

| Variable                                              | Meaning                                                                      |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| `SCREENTIME_IOS_PROFILE`                              | name of the App Store provisioning profile for `tech.isolated.screentime`    |
| `SCREENTIME_IOS_WIDGET_PROFILE`                       | same for `tech.isolated.screentime.ExpoWidgetsTarget` (with the widget only) |
| `SCREENTIME_WIDGET=1`                                 | include the Home/Lock Screen widget                                          |
| `SCREENTIME_BUILD_NUMBER`                             | build number; default: the UTC time as `YYYYMMDDHHmm`                        |
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY_PATH` | App Store Connect API key for the upload                                     |

The profiles and the Apple Distribution certificate must be installed on the Mac. The script checks
the variables before it builds and stops with a list of what is missing. `plugins/release-signing.cjs`
switches the app (and widget) target to manual signing with those profiles when
`SCREENTIME_IOS_PROFILE` is set; other builds keep automatic signing.

Versions: the marketing version is `version` in `app.json` (`1.0`, matching the App Store Connect
version). The build number comes from `app.config.js`: `SCREENTIME_BUILD_NUMBER` or the UTC
timestamp, so each upload is higher than the last without a commit.

## Desktop app (`desktop/`)

From `desktop/`:

- `npm start`: runs the app from source (Electron, no packaging).
- `npm run dist:dev`: builds an unsigned Apple-silicon app at `dist/mac-arm64/screentime.md.app`.
  Quit the running copy first: the app allows one instance.
- `npm run check`: the desktop checks (also run `npm run check` at the repo root).
- `npm run dist:mas`, `npm run dist:mas-dev`, `npm run release:mas`: Mac App Store builds (below).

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

The phone app's equivalent is `EXPO_PUBLIC_DEV_PRO=1` (`client/env.js`). Like the other
`EXPO_PUBLIC_*` QA switches there, it only works in a development build (`__DEV__`) or a bundle built
with `EXPO_PUBLIC_ALLOW_SAMPLE=1`, so a store build ignores it.

`EXPO_PUBLIC_SKIP_ONBOARDING=1` (with `EXPO_PUBLIC_SAMPLE_DATA=1`) starts a fresh install with setup
finished and Pro on, so e2e tests reach the tabs. Leave it unset for tests that run onboarding.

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

### Mac App Store builds

The Mac App Store build is sandboxed (`desktop/build/entitlements.mas.plist`): it needs
`network.client` for screentime.md Cloud, `network.server` for the extension bridge, the
user-selected-folder and bookmark entitlements for the sync folder, and the app group
`67KC823C9A.tech.isolated.screentime`. Its helpers and `Contents/Resources/frontmost` get
`entitlements.mas.inherit.plist` (`app-sandbox` + `inherit`). It needs macOS 13 (login items in the
sandbox use SMAppService).

Versions: `CFBundleShortVersionString` is `mas.bundleShortVersion` in `electron-builder.yml` (`1.0`,
App Store Connect's macOS version; raise both together). `CFBundleVersion` is the build number:
`SCREENTIME_BUILD_NUMBER`, or the UTC time as `YYYYMMDDHHmm` when it is unset, so every upload gets
a new one.

Provisioning profiles are never committed (`desktop/.gitignore`). Download them from the Apple
Developer site for `tech.isolated.screentime`:

| Build                  | Identity                                        | Profile                                                                                 |
| ---------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| `npm run dist:mas`     | Apple Distribution + Mac Installer Distribution | Mac App Store Connect, at `build/embedded.provisionprofile` or `SCREENTIME_MAS_PROFILE` |
| `npm run dist:mas-dev` | Apple Development                               | macOS App Development listing this Mac, at `build/development.provisionprofile`         |

`npm run dist:mas-dev` builds a sandboxed Apple-silicon app at
`dist/mas-dev-arm64/screentime.md.app` that runs on this Mac: use it to check sandbox behaviour
(Cloud, folder access, the extension bridge, login item) before uploading. It makes no installer.

`npm run release:mas` (`desktop/scripts/release-mas.sh`) builds `dist:mas`, checks the entitlements
of the app, the renderer helper and `frontmost` with `codesign -d --entitlements`, verifies the
signature and the build number, checks the `.pkg` with `pkgutil --check-signature`, and uploads it
with `xcrun altool --upload-app -t macos`. It stops with a message when the profile is missing or an
entitlement is absent. The upload needs an App Store Connect API key:

```sh
cd desktop
export ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_PRIVATE_KEY_PATH=/path/to/AuthKey_XXXX.p8
npm run release:mas                                   # build, check, upload
npm run release:mas -- --no-upload                    # build and check only
bash scripts/release-mas.sh --verify path/to/screentime.md.app   # check an existing app
```

### Scrawl captures

Hold three fingers to record and send a bug report from a development build: see [scrawl.md](scrawl.md).

### Argent e2e tests

The desktop tests live in `.argent/e2e/` and `desktop/.argent/e2e/`. Each header lists the profile
and switches it needs. Most start from `sample-folder.js` with `--dev-pro`.
