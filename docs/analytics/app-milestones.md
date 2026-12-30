# App setup counts (anonymous onboarding milestones)

Owner decision, 2026-12-12: the iPhone/iPad and Android apps send **anonymous setup counts** so we
can see where new users leave onboarding (welcome → Screen Time / Usage Access → first note →
paywall → purchase). It is the same scheme as the other Isolated Tech apps
(Health.md's `docs/analytics/app-milestones.md`). The server is the shared first-party Worker
[isolated-analytics](https://github.com/CodyBontecou/isolated-analytics) ("App milestones"), mounted
at `/_i/*` on screentime.md. Its route `screentime.md/_i/*` is more specific than the site Worker's
`screentime.md/*` (`website/wrangler.jsonc`), so the site Worker never sees these requests.

**No screen-time data, ever.** A milestone is a fixed name and a fixed label from the table below.
App names, website domains, categories, minutes, pickups, dates, device names, folder names, paths,
endpoint URLs and errors never appear in one. Usage records still leave a device only through the
user's own exports and end-to-end encrypted screentime.md Cloud (`AGENTS.md`, `docs/cloud-sync.md`).

## What is sent

```http
POST https://screentime.md/_i/v1/app-events
Content-Type: application/json

{ "consent": "default", "platform": "ios", "version": "1.0",
  "events": [{ "name": "onboarding_step", "label": "welcome" }, { "name": "usage_access", "label": "granted" }] }
```

- `consent`: `default` (opt-out region, the user hasn't turned it off) or `explicit` (the user chose Allow
  or turned the switch on).
- `platform`: `ios` (iPhone and iPad) or `android`. `version`: the installed build's marketing version
  (`CFBundleShortVersionString` on iOS, `versionName` on Android, read with `expo-application`; Play
  releases set it at build time, so it isn't `app.json`'s), `MAJOR.MINOR[.PATCH]` only. A version with
  any suffix is never sent.
- `events`: 1–20 milestones. A milestone is a `name` and a `label` (`""` when it has none).

**Never sent or stored:** usage data of any kind (see above), install, device, account or advertising
IDs, session IDs, timestamps, prices, product IDs, purchase tokens, folder names or paths, endpoint
URLs, error text. The request carries no cookies. The server stores only a daily count per site,
platform, version, country (from Cloudflare), consent basis, name and label, for 400 days. It does
not store the IP address or user agent.

## Once per install

Each `name`/`label` pair is sent **at most once per install**, so a count means "installs that reached
this milestone". The app keeps the set of pairs it already recorded in its local key-value store
(`client/db.js`, key `milestones`), next to the unsent queue, the cached region rule and the user's
choice. Nothing on the server links two milestones from the same install. Sample-data builds use a
separate database, so their state never mixes with the real one.

## Milestones

| name                     | labels                                                                      | when                                                                                                                                                                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onboarding_step`        | `welcome`, `data`, `access`, `destination`, `sync`, `first_note`, `paywall` | the onboarding step appeared: `welcome`, `access`, `first_note` (which also asks where notes go), `paywall`. The access step opened again after setup is not counted. `data`, `destination` and `sync` come only from versions with 7 steps                                                                                       |
| `usage_access`           | `granted`, `denied`, `limited`, `unavailable`, `skipped`                    | the Screen Time / Usage Access step was left: Continue with access granted, or with the OS reporting it limited (iOS outside the EU) or unavailable; Skip after the OS said no or Settings was left off (`denied`); Skip without asking (`skipped`). Granted later from the sample note (step 3), it is also counted as `granted` |
| `demo_start`             | (none)                                                                      | "Try demo data" started demo mode                                                                                                                                                                                                                                                                                                 |
| `destination`            | `vault`, `files`, `documents`, `endpoint`                                   | the first-note step was left with notes going to this kind of place; not counted on the sample note, which doesn't ask (Obsidian vault, a folder, the app's own folder, own endpoint)                                                                                                                                             |
| `sync_choice`            | `folder`, `cloud`, `skipped`                                                | only from versions with 7 steps: a sync folder connected, screentime.md Cloud chosen, or "Skip, I only use this phone"                                                                                                                                                                                                            |
| `first_note`             | `real`, `sample`                                                            | the first-note step showed yesterday from this phone, or fictional sample data because access is missing                                                                                                                                                                                                                          |
| `first_note_result`      | `saved`, `skipped`                                                          | the first note was saved, or the step was left without saving (including Continue on the sample)                                                                                                                                                                                                                                  |
| `paywall_offer`          | `trial`, `subscribe`, `unavailable`, `pro_active`                           | what step 4 offered once the store answered, for the default yearly plan: a free trial, a subscription without trial, no plans (store unavailable), or nothing because Pro was already active                                                                                                                                     |
| `purchase_tap`           | `yearly`, `weekly`, `lifetime`                                              | a plan's buy button on step 4 was tapped                                                                                                                                                                                                                                                                                          |
| `onboarding_done`        | `yearly`, `weekly`, `lifetime`, `restored`                                  | onboarding finished: Pro became active through this plan, or through Restore / an already active purchase (`restored`)                                                                                                                                                                                                            |
| `paywall_view`           | `export`, `schedule`, `sync`, `pro`, `lapsed`                               | a paywall after onboarding appeared, by what opened it (Export tab, scheduled exports, Sync, the Pro screen) or the lapsed paywall after Pro ended                                                                                                                                                                                |
| `paywall_tap`            | `yearly`, `weekly`, `lifetime`                                              | a plan's buy button on a paywall after onboarding was tapped                                                                                                                                                                                                                                                                      |
| `purchase_done`          | `yearly`, `weekly`, `lifetime`, `restored`                                  | Pro became active from a paywall after onboarding (a purchase, or Restore)                                                                                                                                                                                                                                                        |
| `first_scheduled_export` | (none)                                                                      | the install's first scheduled export succeeded (the "note every morning" value)                                                                                                                                                                                                                                                   |

The server drops names and labels it doesn't know, so add a milestone to this table, `core/milestones.js`
and the Worker's allowlist (`src/sites.ts` in isolated-analytics) in the same change.
`scripts/verify-milestones.js` fails when this table and `core/milestones.js` differ.

## Consent

The rule is the website's (isolated-analytics README, "Consent"):

- On launch the app asks `GET https://screentime.md/_i/region` → `{ "rule": "opt-in" | "opt-out" }` and
  caches the answer. A failed lookup is not cached, counts as **opt-in**, and is asked again on the
  next launch.
- **Opt-out regions:** on by default. Onboarding's first screen shows one line: "Anonymous setup counts
  help improve screentime.md. Turn off in Export › Settings."
- **Opt-in regions** (EEA, UK, Switzerland, unknown): nothing is recorded or sent until the user taps
  **Allow** in the compact row on onboarding's first screen ("Share anonymous setup counts to help
  improve screentime.md?" with **No thanks** / **Allow**) or turns the switch on. Milestones reached
  while the region lookup is in flight wait in memory and are dropped unless the region is opt-out.
- **Export › Settings › Share anonymous counts** (also on the Privacy screen, which the lapsed
  paywall links to): one switch on both platforms. The Privacy screen adds the subtitle "Counts which setup steps are reached. No
  personal data or identifiers." While off the subtitle reads "Off. Nothing is recorded or sent." Turning it off deletes the unsent queue at once.

Accessibility ids: `milestones-notice`, `milestones-prompt`, `milestones-allow`, `milestones-decline`,
`milestones-sharing`.

## Where it is off

- The desktop app (Electron) and the browser extensions send nothing: they don't ship
  `client/milestones.js`. The widget sends nothing.
- **Development, QA (`EXPO_PUBLIC_ALLOW_SAMPLE=1`), sample-data and store-screenshot builds** never POST:
  each batch is logged instead (`console.log`, prefix `[AppMilestones]`: Metro, Xcode console, or
  `adb logcat -s ReactNativeJS`) and cleared. These builds never ask for the region, so onboarding shows
  no notice or prompt unless QA forces the rule with `EXPO_PUBLIC_MILESTONES_REGION=opt-in|opt-out` at
  bundle time (`client/env.js`; `scripts/release-ios.sh` refuses to run while it is set).
- `scripts/verify-milestones.js` runs the recorder in Node with fake storage and network; it never
  touches the network.

## Delivery

Milestones go into a local queue (at most 50; new ones past that are dropped) and are sent in batches
of at most 20 when one is recorded (step changes, purchases), when the app goes to the background, and
on the next launch. `204` clears the batch, `400` drops it (it can never succeed), anything else or no
response keeps it for the next trigger. No retry loop and no background job for this. A milestone
recorded during a scheduled background export is sent on the next launch.

## Store disclosures

- App Store privacy label: **Usage Data › Product Interaction**, _not linked to the user_, _not used for
  tracking_, purpose **Analytics**. `app.json` adds the same entry to the privacy manifest
  (`ios.privacyManifests`, `NSPrivacyCollectedDataTypeProductInteraction`).
- Google Play Data safety: **App activity › App interactions**, _collected_, _not shared_, _optional_
  (users can turn it off), purpose **Analytics**, processed ephemerally: no, encrypted in transit: yes.
- Privacy policy: "Anonymous setup counts" on screentime.md/privacy (`website/public/privacy/`) and the
  in-app Privacy screen (`src/app/privacy.js`).
