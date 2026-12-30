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

## Phone screens (`src/app/automation/`, `src/ui/`)

- Export tab: Export once at the top (range, destination, formats; the button is pinned at the bottom),
  then one row per automation (name and next run, Paused, or why the last run failed) and New automation.
  Export once's choices are on two screens, `src/app/destination.js` and `src/app/export-settings.js`,
  with the shared controls (`src/ui/export-options.js`).
- `automation/new`: "Where should it send?", then `automation/edit?kind=…`.
- `automation/edit` (`?id=` to edit): name, the export controls, Run automatically and the schedule
  controls (`src/ui/schedule-editor.js`). Nothing is saved until Save. A new automation starts
  counting from when it is saved (`startedState`), so it never backfills.
- `automation/[id]`: Run now (the days its next run would write, without moving the schedule),
  Pause/Resume, next run, the last 5 runs with Retry now, All runs in History
  (`/history?automation=<id>`), and Remove automation behind an in-app dialog (`ConfirmDialog` in
  `src/ui/kit.js`, the same on Android). Removing drops its run state; its files and History stay.
- History has a filter chip per automation and one for Export once.

Onboarding still turns on the first automation (`client/background.js` `primaryAutomation`).

## Desktop screens (`desktop/renderer/app.js`)

- Sync & export › Daily notes: last export, next run, the 14-day strip, the Automations list
  (`automation-<i>`: name, `09:00 daily · .md · Notes`, last run or Paused), New automation, then
  Export once (Export yesterday and its own folder, formats and More options).
- New automation (`automationNew`) makes one from Export once's settings, on, starting now
  (`startedState`), and opens its page. Like the rest of the desktop window, every change on the
  page is saved as it is made; there is no Save button.
- The automation page: sentence, Run now and Pause/Resume, name, Run automatically with its next
  run, its own folder, formats and More options, the schedule (Daily/Weekly/Custom every N days,
  weeks or months from a start day, time, days per run, include today, refresh today with its
  interval, retry, notify), failed days with Retry now, its last 10 runs, and Remove behind an
  inline confirmation (its files and history stay).
- Window actions (`desktop/main/actions.js`): the export settings actions (`exportFormat`,
  `exportConflict`, `exportSubfolder`, `exportLayout`, `exportDevices`) and `schedule` take an
  optional automation `id` (none: Export once, or for `schedule` the first automation, which setup
  uses); `automationNew`, `automationName`, `automationRemove`. IPC: `st:runAutomation`,
  `st:retryAutomation`, and `st:chooseExportFolder` / `st:openExportFolder` with an optional id.
- "Runs on this Mac" (under Export once › More options) applies to every automation.
