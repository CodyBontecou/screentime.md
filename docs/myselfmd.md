# myself.md destination

An automation (or Export once) can send to **myself.md**, the person's own myself.md account,
where they explore their data on the web and their agents can use it. It is a destination like
"Your own endpoint": no formats or file-exists rule, a fixed "myself.md records" format.

The API is the myself.md `cloud` branch's `docs/cloud/app-api.md`. Code:

- `core/myselfmd.js`: the protocol as pure functions (OAuth query and token form, connection
  body, ingest manifest, `known`, receipts, error → message and fix). Tests in
  `scripts/verify-core.js`.
- `client/myselfmd.js` (phone): sign-in in the system browser sheet (OAuth code + PKCE, client
  `screentime-phone`, redirect `screentimemd://myself-md/oauth`), connect, upload, status,
  disconnect. The upload credential (`mup_…`) is kept per automation in the Keychain/Keystore
  (`myselfmd-<automation id>`, `myselfmd-once` for Export once), after first unlock, this device
  only. The access token is used once to connect and never stored.
- `client/exporter.js` `runMyself`, `client/background.js` `sendHistory`.

## What it sends

Only this device's own device-day files, byte for byte what it writes to a sync folder
(`core/sync.js` `serializeDeviceDay`, artifact `screentime_device_day`), for the days an
automation's schedule picks or a day exported once. Never other devices' days and never the
combined notes. This is the second way usage records leave a device, after screentime.md Cloud
(the owner decided it; AGENTS.md): the person picks the destination and signs in, and nothing is
sent while it isn't connected. Unlike Cloud it isn't end-to-end encrypted: myself.md can read it.

- Each run first asks `POST /v1/ingest/known` with the days' sha256 and sends only the days that
  changed, newest first, one request at a time. An unchanged re-send costs one small request.
- Today is sent as a partial day (`completeness: partial`) when the automation includes today or
  refreshes it (up to every hour), so myself.md has today's numbers too; the complete day replaces
  it after midnight.
- "Also send history from [date]" sends the days from that date through yesterday once (at most
  90), with `Myselfmd-Upload: backfill`, then clears the setting.

## Failures

`core/myselfmd.js` `myselfFailure` turns an answer into the run's message and fix:

| Answer                                 | Message (History)                                                                    | Fix            |
| -------------------------------------- | ------------------------------------------------------------------------------------ | -------------- |
| 401 signed_out / disconnected          | Not sent: signed out of myself.md. / … this device was disconnected on myself.md.    | Sign in        |
| 403 quota_exceeded storage_full        | Not sent: myself.md storage is full.                                                 | Manage storage |
| 403 plan_inactive                      | Not sent: your myself.md plan has ended.                                             | Manage storage |
| 403 app_plan_inactive                  | Not sent: this app's paid plan has ended.                                            | Restore        |
| 403 consent_required                   | Not sent: a parent or guardian needs to approve myself.md.                           | Open the link  |
| 402 purchase_required                  | Not connected: your screentime.md Pro purchase belongs to another myself.md account. | Restore        |
| 409, 401 wrong_app                     | Not sent: myself.md rejected this app / data type.                                   | Update         |
| 429, 5xx, network, `transient` receipt | Retried once, then the day fails and is tried again at the next run.                 | none           |

A failure every day would hit (signed out, storage full, plan) stops the run: the remaining days
fail with the same message instead of being tried one by one, and are tried again at the next
run. Removing the destination disconnects (`DELETE /v1/connection`); the days already sent stay
in the account until deleted on myself.md › Apps and storage.

## Staging check

`scripts/staging-myselfmd.mjs` runs the protocol against the myself.md staging Worker with one
fictional Mac day (dates 2001-03-04/05): reviewer sign-in, connect with a test purchase, `known`,
a complete and a partial upload, an unchanged re-send, status, disconnect and the signed-out
answer. It disconnects its own connection at the end. Run it by hand (see its header); the
reviewer file is never committed.

QA builds can point the phone at staging with
`EXPO_PUBLIC_MYSELFMD_SERVER=https://myself-md-staging.costream.workers.dev`; store builds
always use https://myself.md (`scripts/release-ios.sh` refuses any `EXPO_PUBLIC_` switch).
