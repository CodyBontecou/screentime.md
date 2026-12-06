# Sync folder and browser bridge

screentime.md has no account. Devices share data through a folder the user already syncs, or
through screentime.md Cloud (end-to-end encrypted, Pro; see [cloud-sync.md](cloud-sync.md)),
which syncs the same files. Browser extensions talk to the desktop app on the same computer.

## Sync folder

The user picks a folder (iCloud Drive, Dropbox, OneDrive, Syncthing, an Obsidian vault).
Inside it, apps use `screentime.md/`:

```
screentime.md/
  devices/
    <device-id>/<YYYY-MM-DD>.json     one file per device per local day
  notes/                              combined exports (optional destination)
```

Rules:

- A device writes **only** inside `devices/<its id>/`. No two devices write the same file, so
  sync services never have to merge.
- A device rewrites today's file as data arrives (`partial: true`) and writes a final file
  once the day is over (`partial: false`).
- Readers ignore files they cannot parse and records they cannot validate
  (`core/sync.js` `parseDeviceDay`).

Device day file (`core/sync.js`):

```json
{
  "format": "screentime.md.device-day.v1",
  "device": {
    "id": "macbook-pro-91c4",
    "name": "MacBook Pro",
    "platform": "macos",
    "kind": "computer"
  },
  "date": "2026-11-26",
  "timezone": "America/Los_Angeles",
  "updatedAt": "2026-11-27T06:00:00.000Z",
  "partial": false,
  "records": [
    {
      "type": "sessions",
      "source": "desktop-app",
      "start": "2026-11-26T17:12:00.000Z",
      "end": "2026-11-26T18:36:00.000Z",
      "native": {
        "identifier": "com.microsoft.VSCode",
        "displayName": "Visual Studio Code",
        "startMs": 1795799520000,
        "endMs": 1795804560000,
        "durationMs": 5040000,
        "granularity": "foreground-session",
        "deviceName": "MacBook Pro",
        "endReason": "switch"
      }
    }
  ]
}
```

Records use the same envelope as `core/record.js`, so `core/summary.js` and
`core/usage-groups.js` work on them unchanged.

| Writer                              | `type`                     | `source`              | `granularity`                                  |
| ----------------------------------- | -------------------------- | --------------------- | ---------------------------------------------- |
| iPhone (Screen Time)                | `applications`, `websites` | `native-usage`        | `hourly-aggregate`                             |
| Android                             | `applications`, `sessions` | `native-usage`        | `system-daily-aggregate`, `foreground-session` |
| Android                             | `running`                  | `native-usage`        | `running-session`                              |
| Desktop app                         | `sessions`                 | `desktop-app`         | `foreground-session`                           |
| Desktop app                         | `running`                  | `desktop-app`         | `running-session`                              |
| Browser extension (via desktop app) | `websites`                 | `extension:<browser>` | `tab-session`                                  |

Phones: iPhone Screen Time can include other devices on the same account (iPad, Macs), each
with its own `native.deviceName`. The phone must set `native.ownDevice: true` on records about
itself, so readers can tell its own series apart when names differ (e.g. "Cody's iPhone" vs
the name chosen in screentime.md). Other devices' series are listed separately, never dropped.

Running time (`running`, `core/running-sessions.js`) is how long each app was open while the
device was in use, focused or not: on a Mac every app with a Dock icon, while the Mac is not
idle, locked, asleep or paused; on Android an app that is visible or runs a foreground service
(music, navigation, calls) while the screen is on. Apps overlap freely. It is never focus time:
readers keep it out of every screen-time total and show it only as running time. Readers from
before running time drop these records as an unknown type.

Exact sessions (`foreground-session`, `tab-session`, `running-session`) may be split at hour boundaries for
hourly views, because their timing is known. Aggregates are never split.

## Combining devices

`core/combined.js`:

- Each device keeps its own series. Devices are added only in "combined device time", which
  says it adds devices (two screens at once count twice).
- Browser site time belongs to the computer it ran on and is never added again.
- iPhone Screen Time can include other Apple devices (`native.deviceName`). When that name
  matches a computer that writes its own files, the duplicate mode decides:
  `computer` (default) drops the phone's copy, `phone` drops the computer's, `both` keeps
  both as separate series.

## Browser bridge (extension ↔ desktop app)

The desktop app listens on `http://127.0.0.1:47615` only (never another interface).
Extensions send **domains only** (`github.com`), never full URLs, titles or page content.
Private/incognito windows are never tracked.

| Method | Path           | Auth                            | Body → Response                                                                           |
| ------ | -------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| GET    | `/v1/status`   | none                            | → `{ "app": "screentime.md", "version": "1.0.0", "pairing": boolean }`                    |
| POST   | `/v1/pair`     | none                            | `{ "code": "482913", "browser": "chrome", "name": "Chrome" }` → `{ "token": "…" }` or 403 |
| POST   | `/v1/sites`    | `Authorization: Bearer <token>` | `{ "browser": "chrome", "sessions": [Session] }` → `{ "accepted": n }`                    |
| GET    | `/v1/excluded` | `Authorization: Bearer <token>` | → `{ "domains": ["mybank.example"] }`                                                     |

- Pairing: the desktop app shows a 6-digit code for 5 minutes (Devices & sync › Add a
  browser). The user types it into the extension popup. The token is stored in extension
  storage; the desktop app keeps a hash of it and can revoke it.
- `Session`: `{ "id": "<uuid>", "domain": "github.com", "startMs": 0, "endMs": 0, "durationMs": 0, "endReason": "switch" }`.
  `id` makes uploads idempotent: re-sending a session replaces it.
- At most 5,000 sessions per request; a session is at most 24 h; `domain` is a hostname
  (`^[a-z0-9.-]{1,253}$`, punycode).
- CORS: the server answers preflight requests for `chrome-extension://`, `moz-extension://`
  and `safari-web-extension://` origins only.
- When the desktop app is not running the extension keeps sessions locally (30 days) and
  sends them later; the user can also download them as JSON.

## Shared names (`settings/<device id>.json`)

Each device may also write `screentime.md/settings/<device id>.json` (format
`screentime.md.device-settings.v1`) with `{ device, updatedAt, aliases, times }`. `aliases` maps an app
identifier to the name the user gave it, for apps the OS reports only as a bundle ID. Readers merge
every device's file with `mergeAliases`: per identifier the newest change wins, using `times[identifier]`
(when that name was set or cleared) or else the file's `updatedAt`; an empty string is a deliberate
clear and stays in the file so it can win over older names. Like day files, a device writes only its own settings file.

Phones also add `about: { info, model, viewOnly, seenAt }` (`info` is the same `DeviceInfo` as in day
files and must carry the file's own id) and write the file on every sync, names or not. A phone
without Screen Time data access writes no day files, so this is how the other devices know it is
there: `viewOnlyDevices` lists each `viewOnly` phone that has no day files, under its name (the
Screen Time name if it ever had one, else its model, e.g. "iPhone 13 Pro Max"). Reinstalling gives a
phone a new id and leaves its old file behind; readers show one entry per name and model (the most
recently seen) and never this device's own name. Files without `about` (older builds) only share names.

## Managing devices (`devices` in the settings file)

The device list can be changed from any app: a nickname, archive, and deleting a device's day
files, each independent of the others (`core/device-list.js`). Each device keeps its own choices
in its settings file as `devices: { "<device id>": { nickname, archived, clearedBefore, at, info } }`;
readers merge every file, and per device the entry with the newest `at` wins as a whole.

- `nickname` is shown instead of the device's name in lists, views and exports. Records keep the
  real `deviceName`, so duplicate matching is unchanged.
- `archived` leaves the device out of views, totals and exports. Its files stay; it can be restored.
- `clearedBefore` (`YYYY-MM-DD`): the device's day files dated before it were deleted (through the
  end of the day the user deleted them). The deleting device removes `devices/<id>/` from the
  folder, or from screentime.md Cloud (`removeDeviceDays`) and its mirror. Its settings file stays:
  it holds the names it gave apps. Readers ignore day files before that date if a copy comes back,
  and the device itself no longer writes them; it syncs again from the next day on.
- An archived device whose files are deleted is gone from every list. It shows up in the archive
  again only if it writes a new day.

Deleting another device's files is the one exception to "a device writes only its own folder", and
it only ever removes files.

## Shared vocabulary

Categories (`core/categories.js`), site names and ad-host filtering (`core/names.js`), sync
freshness, weekly summaries and goal alerts (`core/insights.js`) are computed by the readers from the
records, so every app shows the same numbers. Nothing extra is written to day files for them.

## iCloud files that are not downloaded

With "Optimize Mac Storage" (or on a phone short on space) a synced file can exist only in iCloud:
a `.<name>.icloud` placeholder, or a "dataless" file (size above 0 but no allocated blocks). Readers
must not treat it as a day with no data: skip it, ask the OS to download it, and report it as
pending ("N files still downloading from iCloud"). Exports wait briefly and otherwise fail so a
scheduled run retries.

## Several phones on one Apple Account

Screen Time on an iPhone reports every device of the Apple Account (`native.deviceName`,
`native.deviceModel`) and has no "this device" flag. A phone marks its own records `ownDevice: true`
by its Screen Time device name: the name the user picked ("Which iPhone is this?"), else the only
name of its model. When two devices share the model and nothing is picked, the phone marks nothing
and writes no day files of its own until the user chooses. A phone's day files are named after its
Screen Time device name, so readers can match. When combining, a phone's copy of another phone that
syncs its own file is always left out (both are hourly totals; the own file is complete); a phone
that doesn't sync stays visible as "Name (from Other phone)".
