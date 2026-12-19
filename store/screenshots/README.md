# Store screenshots

Designed store frames built from real captures of the apps on fictional sample data. They were
designed in a Claude Design canvas (artifact "screentime.md — Store screenshots"); `frames/` is a
copy of its artboards.

| Store                                   | Folder in `out/`              | Frames | Size      |
| --------------------------------------- | ----------------------------- | ------ | --------- |
| App Store, iPhone 6.9″ (IPHONE_69)      | `app-store/iphone-6.9`        | 6      | 1320×2868 |
| App Store, iPad 13″ (IPAD_PRO_3GEN_129) | `app-store/ipad-13`           | 4      | 2064×2752 |
| Mac App Store, desktop app (DESKTOP)    | `mac-app-store/desktop`       | 4      | 2880×1800 |
| Mac App Store, Safari app               | `mac-app-store/safari`        | 3      | 2880×1800 |
| Google Play, phone                      | `google-play/phone`           | 6      | 1080×1920 |
| Google Play, feature graphic            | `google-play/feature-graphic` | 1      | 1024×500  |
| Chrome Web Store                        | `chrome-web-store`            | 3      | 1280×800  |
| Edge Add-ons                            | `edge-add-ons`                | 3      | 1280×800  |
| Firefox Add-ons                         | `firefox-add-ons`             | 3      | 1280×800  |

Files are numbered in upload order. Upload the App Store sets with
`asc screenshots upload --version-localization <id> --path store/screenshots/out/<folder> --device-type <type>`.

Render: `node store/screenshots/render.mjs` rebuilds `out/` from `frames/` (headless Chrome;
`CHROME_PATH` to override; Geist loads from Google Fonts). Each frame is `frames/<name>.dc.html`;
its size is in `frames/canvas.json`, and `frames/blobs.json` maps the canvas's image ids to
`captures/` and the app icon.

## Captures (`captures/`)

Every number is the fictional sample data. Store-shot mode only swaps the labels ("Sample iPhone" →
"iPhone", "Sample Editor" → "Obsidian", example.\* → real domains; `core/sample.js` STORE_NAMES) and
hides Today's "fictional" banner.

- Phone and tablet: a Debug build on Metro started with
  `EXPO_PUBLIC_SAMPLE_DATA=1 EXPO_PUBLIC_DEV_PRO=1 EXPO_PUBLIC_STORE_SHOTS=1 npx expo start --no-dev`
  (`--no-dev` keeps dev warnings off the screen), after onboarding. iOS status bar:
  `xcrun simctl status_bar <udid> override --time 9:41 --batteryState charged --batteryLevel 100`.
  Android: Android demo mode (`com.android.systemui.demo`, clock 0941); on Android the phone is
  named "Pixel" and its apps are Android ones (Chrome, Gmail). On an iPad the device is named "iPad".
- Mac: `node desktop/scripts/sample-folder.js <dir> --store`, then set the profile's own device to a
  third Mac (`settings.json` `device: {id:"imac-0001",name:"iMac"}`) with tracking paused, so this
  Mac's real usage never enters the profile. Start with `--data-dir=<dir>/data --dev-pro` and capture
  the window at 1440×900, device scale 2.
- Extension popup: the built `extension/dist/chrome` popup served locally with a stub
  `chrome.runtime.sendMessage` that returns a fictional view (6 sites, linked), at device scale 2.
