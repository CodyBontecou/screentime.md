# screentime.md

Reads Screen Time on the phone and turns it into notes and files you keep: Markdown, JSON or CSV, written to an Obsidian vault, a Files folder, the app's own folder, or POSTed to your own endpoint. Exports run by hand or on a daily or weekly schedule. There is no account, and data stays on your devices unless you export it or turn on screentime.md Cloud, which is end-to-end encrypted (docs/cloud-sync.md).

## The app

| Area                                                             | What it does                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding (`src/app/onboarding.js`)                             | Welcome → choose data → Screen Time access → where notes go → other devices (folder or Cloud) → a free first note → paywall (no close) → "You're all set"                                                                     |
| Today (`src/app/(tabs)/index.js`)                                | Observed time, pickups, notifications, apps used, minutes by hour, top apps                                                                                                                                                   |
| Trends (`src/app/(tabs)/trends.js`)                              | 7-day totals, hour × day heatmap, top apps or websites                                                                                                                                                                        |
| Export (`src/app/(tabs)/export.js`)                              | Range, formats, destination, devices, file-exists rule, note preview, export now                                                                                                                                              |
| Sync (`src/app/sync.js`, `client/sync.js`)                       | Writes this phone's days (up to 28 days of history once, then the last 7) and its app names into a folder the computer also syncs; lists the other devices it sees with sync health; duplicate rule (docs/sync-and-bridge.md) |
| Cloud sync (`client/cloud.js`, `core/cloud.js`, `cloud/`)        | Pro: syncs the same files through screentime.md Cloud instead of a folder, end-to-end encrypted; pairing codes and a recovery key, no account (docs/cloud-sync.md)                                                            |
| All devices (`client/combined.js`, `client/devices.js`)          | Today/Trends device switcher (All devices, this phone, each other device) from the sync folder, combined with `core/combined.js`; categories; sync warnings                                                                   |
| Names (`src/app/name-app.js`, `client/names.js`)                 | "Name this app" for bundle-ID-only apps; names shared via `settings/<id>.json`                                                                                                                                                |
| Goals & weekly summary (`src/app/nudges.js`, `client/nudges.js`) | Opt-in weekly summary and daily goals (total, per category) as local notifications                                                                                                                                            |
| Widget (`widgets/TodayWidget.js`, `client/widget.js`)            | Home/Lock Screen widget with today's total and top category (expo-widgets; see below)                                                                                                                                         |
| Schedule (`src/app/schedule.js`)                                 | Daily or weekly at a set time, refresh today, retry failed days, failure notifications                                                                                                                                        |
| History (`src/app/(tabs)/history.js`)                            | Last/next run, days needing retry, each run with details and Retry                                                                                                                                                            |
| Paywall / Pro (`src/app/paywall.js`, `src/app/pro.js`)           | Hard paywall: onboarding step 7 and the lapsed screen (`src/app/lapsed.js`); yearly (default) / weekly / lifetime, 7-day trial where the store offers one, restore, manage                                                    |

A free download with a hard paywall: there is no free tier. Without Pro the app does nothing beyond onboarding's first Markdown note. Pro (or its 7-day trial): Today, Trends and all devices, scheduled and unlimited exports, JSON and CSV, your own endpoint, folder and Cloud sync, goals and the widget. When Pro ends the app opens to the lapsed paywall; notes already written stay, and subscribing again catches up missed scheduled days (up to 7 occurrences). Sample builds (`EXPO_PUBLIC_SAMPLE_DATA=1`) simulate purchases, and Pro › "Sample: end Pro now" shows the lapsed paywall.

## Data rules

- Hourly totals are never split across hours. A record that spans hours counts in the day total and is reported as unallocated.
- Devices (series) are never added together. "Main device" keeps the one with the most time; "Each device" gives each its own section.
- Hours with no records are unknown, never zero — in the UI, in Markdown (`unknown_hours`), and as `null` in JSON.
- Scheduled runs export completed days only (yesterday, or the previous 7 days for weekly). Missed runs catch up, up to seven occurrences. Enabling the schedule never backfills earlier days.
- Export history stores dates, formats and file counts, never usage values. An endpoint token lives in the Keychain/Keystore.

## Layout

- `core/` — pure logic, no dependencies or I/O: records, grouping, day summaries, Markdown/JSON/CSV, schedule maths, settings, plans, deterministic sample data.
- `client/` — I/O: Screen Time bridge, folders (security-scoped bookmarks on iOS), endpoint, export engine, background task, StoreKit/Play purchases, notifications, SQLite key-value store.
- `src/` — Expo Router screens (`src/app`) and UI kit/charts/hooks (`src/ui`).
- `modules/screen-time/` — Screen Time (iOS, FamilyControls + DeviceActivity) and Usage Access (Android) native module.
- `modules/export-folder/` — iOS bookmark bridge for picked folders.
- `plugins/without-push.cjs` — removes the push entitlement; the app uses local notifications only.
- `plugins/android-release-signing.cjs` — signs Android release builds with the Play upload key when `screentime.upload*` Gradle properties (or `SCREENTIME_UPLOAD_*` env) are set, debug key otherwise; `-Pscreentime.versionCode` / `-Pscreentime.versionName` override the version.

## Commands

- `npm run format`, then `npm run check` (Prettier, `tsc` checkJs for the app and for the environment-free core, `scripts/verify-core.js`).
- `npm run bundle` — Metro export for both platforms.
- `npx expo prebuild`, then `npm run ios` / `npm run android`. `ios/` and `android/` are generated and not checked in.
- Desktop app: build, run with test Pro (`--dev-pro`) and test profiles in `docs/development.md`.
- Sample data for simulators: start Metro with `EXPO_PUBLIC_SAMPLE_DATA=1 npx expo start`. Every number is fictional and labelled; purchases are simulated; state lives in a separate database.

## Widget builds

The widget needs the App Group `group.tech.isolated.screentime` on the app id and its own extension
id `tech.isolated.screentime.ExpoWidgetsTarget` (with the same App Group), each with a profile. It
is added only when prebuilding with `SCREENTIME_WIDGET=1 npx expo prebuild` (`app.config.js`); a
plain `npx expo prebuild` leaves it out so builds signed with profiles that lack the App Group keep
working. The app writes widget data only when the build has the App Group.

## Website

`website/` is the screentime.md site: static pages in `website/public` served by a Cloudflare Worker (`website/worker.js`) on `screentime.md/*` and `www.screentime.md/*`. Pushes to `main` that touch `website/` deploy it (`.github/workflows/deploy-website.yml`); to deploy by hand, `cd website && npx wrangler deploy`.

The domain used to host time.md, and shipped time.md Mac builds still call `/appcast.xml`, `/api/*` and `/myself-claim*` here. `/privacy/`, `/terms/` and `/support/` are screentime.md pages (the privacy policy, Terms of Use and support page the stores link to). Any other path that is not a file in `website/public` is passed through to `https://timemd.app`, so keep those paths free. The e2e test `.argent/e2e/website-landing.yaml` covers the page against a local `wrangler dev --port 8787`.

## Before release

- Apple must approve the Family Controls entitlements (`com.apple.developer.family-controls`, `…app-and-website-usage`) for `tech.isolated.screentime`. Reading usage also needs EU eligibility.
- The iPhone app requires iOS 26.4 or later (`ios.deploymentTarget` in `app.json`, which also applies to the widget extension), the first version that lets apps read Screen Time data.
- The iPhone app is for EU users only: outside the EU, iOS approves Screen Time without data access, so the app can't read the phone. In App Store Connect, set Pricing and Availability to the 27 EU countries only (AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE) and leave "make available in new countries" off. Android, the Mac app and the browser extensions are not limited.
- Create the products in App Store Connect / Play Console: `tech.isolated.screentime.pro.yearly` and `.pro.weekly` (one subscription group, 7-day free trial) and `tech.isolated.screentime.lifetime` (non-consumable). Prices come from the store.
- Add a privacy policy URL in App Store Connect; the in-app Privacy screen states the same policy.
- Android: the user turns on Usage Access in Settings; `authorize()` opens that screen.
- Android releases go through `.github/workflows/android-play-release.yml` (isobot's Play release contract): it builds, signs and uploads to the internal track. The secrets and variables it needs on the `google-play` environment are listed at its top.
