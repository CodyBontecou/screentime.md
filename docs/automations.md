# Automations

Exporting on a schedule is a list of automations, as in Health.md. Each automation has its own
data, formats, destination, file-exists rule and schedule, and runs on its own. Export once (the
Export tab's manual export) keeps its own settings. screentime.md Cloud (end-to-end encrypted sync
between your devices, `docs/cloud-sync.md`) is separate and unchanged.

## Phone (`core/settings.js`, `client/`)

`Settings.automations: Automation[]`, at most `maxAutomations` (10):

| Field         | Meaning                                                                    |
| ------------- | -------------------------------------------------------------------------- |
| `id`          | `[a-z0-9-]{1,40}`; the key for its run state and History entries           |
| `name`        | Empty means "named after its cadence and destination" in the UI            |
| `scope`       | `phone` (this phone's Screen Time) or `all` (one combined note per device) |
| `include`     | Apps, websites, pickups, categories                                        |
| `devices`     | `main` or `each` (series per device in this phone's data)                  |
| `formats`     | `md` / `json` / `csv`                                                      |
| `destination` | Same shape as Export once's (`documents`, `files`, `vault`, `endpoint`)    |
| `conflict`    | `replace` / `keep` / `skip`                                                |
| `schedule`    | `core/settings.js` `Schedule`; `schedule.enabled` turns the automation on  |

The top-level `include`, `devices`, `formats`, `destination` and `conflict` are Export once's.

Run state (`core/schedule.js` `ScheduleState`) is kept per automation under the `automation-states`
key, by id (`client/store.js` `scheduleState(id)` / `saveScheduleState(id, state)`). History entries
carry `automationId` (null for Export once and onboarding's first note) and `automation`, the name
at the time of the run.

`client/background.js` `runDue` runs each due automation one at a time
(`core/automations.js` `dueAutomations`), each with its own failures, retries and failure
notification (tapping it retries that automation). All automations due together share one Screen
Time read (`client/exporter.js` `sharedRead`), so Screen Time is read once however many run.

## Desktop (`desktop/main/automations.js`)

`settings.export.automations: DesktopAutomation[]`: the same idea with the Mac's choices (bookmarked
`folder`, `subfolder`, `layout` combined/split, `devices` list) and the run `state` stored on each
automation. `Exporter.tick` runs each due automation; a day's combined data is flushed and read
once per tick for all of them. Runs in `export.history` carry `automationId`.

## Migration from one schedule

Settings saved before automations had one top-level `schedule` (phone) or `export.schedule` /
`export.state` (desktop). On first launch, when that schedule was on, it becomes automation
`auto-1` (`legacyAutomationId`) with the export settings it ran with and its run state, so nothing
already exported runs again and nothing earlier backfills. A schedule that was off makes no
automation. Scheduled History entries from before belong to `auto-1`
(`client/store.js` `historyAutomationId`).

Until the Automations list lands, the existing Schedule screen (phone) and "Export automatically"
section (desktop) edit the first automation, created from Export once's settings when there is
none.
