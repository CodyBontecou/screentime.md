# Late phone use (myself.md measure)

`screentime.late_phone_minutes`: per phone, the minutes of phone screen time from 23:00 to 04:00
local time, under the date of the evening it started (00:30 on Dec 24 counts for Dec 23). It
backs myself.md's Across apps comparison of late phone use against Health.md sleep.

myself.md derives it from the device-day files the myself.md destination already uploads
(artifact `screentime_device_day`, `docs/myselfmd.md`). The apps send nothing new. The owner
agreed this on 2026-12-23 (no new upload kind).

- Reference: `core/late-use.js` `lateUse(evening, next)`.
- Vectors: `docs/late-phone-minutes-vectors.json`, fictional records with the expected results.
  `scripts/verify-core.js` runs them here. Ingest runs a verbatim copy against its port
  (myself.md `core/late-phone-use.js`, `scripts/fixtures`): when the vectors or the rules change,
  tell the ingest workstream so it copies them again.

Rules:

- Inputs: the phone's file for the evening's date and for the next date. No evening file:
  missing (null), never 0. An evening file with nothing in the window: 0.
- Provisional while the evening or the next morning is partial, or the next morning's file is
  missing; the value can then still grow.
- Only `applications` records (screen time). Websites and running time don't count.
- Overlapping snapshots of one app are left out, as in the day's totals (`core/summary.js`).
  Exact duplicates count once.
- A record crossing 23:00 or 04:00 counts by its overlap, pro rata. iPhone hourly buckets fall
  on whole hours. Android foreground sessions are exact.
- The window uses the evening file's time zone (IANA). Across a DST change it is 4 or 6 real
  hours. Hours repeated by DST count from their first instant; skipped hours resolve to after
  the gap.
- Computers (`device.kind` computer) have no value. A sum across a person's phones is the sum
  of each phone's value.
- Rounded to the minute.
