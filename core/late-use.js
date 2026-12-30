// Late phone use: the reference definition of myself.md's `screentime.late_phone_minutes`, which
// myself.md derives from the device-day files screentime.md uploads (artifact
// screentime_device_day). Nothing in the apps sends it; ingest ports this function and checks
// its port against docs/late-phone-minutes-vectors.json (scripts/verify-core.js runs the same
// vectors here). Pure: no I/O. Uses ECMAScript Intl for the file's time zone.

import { usageRecordGroups } from './usage-groups.js';

export const lateUseId = 'screentime.late_phone_minutes';
/** Local hours of the window: from 23:00 on the evening's date to 04:00 the next morning. */
export const lateWindow = { startHour: 23, endHour: 4 };

/** @typedef {Pick<import('./sync.js').DeviceDay,'date'|'timezone'|'partial'|'records'>&{device:Pick<import('./sync.js').DeviceInfo,'kind'>}} LateDay */
/** `minutes` null: no measure (no file for the evening, or not a phone). `provisional`: the
 * value can still grow (today, or the next morning's file is missing or partial).
 * @typedef {{date:string,minutes:number|null,provisional:boolean}} LateUse */

/** @param {string} date YYYY-MM-DD @param {number} days */
function addDays(date, days) {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The instant of a local wall-clock time in an IANA time zone. A time repeated by a DST change
 * is its first instant; one skipped by a DST change resolves to the instant after the gap. @param {string} date @param {number} hour
 * @param {string} timeZone */
export function zonedMs(date, hour, timeZone) {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  /** Local wall time minus UTC at an instant. @param {number} ms */
  const offset = (ms) => {
    /** @type {Record<string,number>} */
    const p = {};
    for (const part of format.formatToParts(new Date(ms)))
      if (part.type !== 'literal') p[part.type] = Number(part.value);
    const local = Date.UTC(
      p.year ?? 0,
      (p.month ?? 1) - 1,
      p.day ?? 1,
      p.hour ?? 0,
      p.minute ?? 0,
      p.second ?? 0,
    );
    return local - Math.floor(ms / 1000) * 1000;
  };
  // The instant has the offset of itself, not of the wall time read as UTC: try both offsets
  // near it. Both fit in a repeated hour (the first is taken); neither in a skipped one.
  const candidates = [wall - offset(wall), wall - offset(wall - offset(wall))];
  const fits = candidates.filter((ms) => ms + offset(ms) === wall).sort((x, y) => x - y);
  return fits[0] ?? Math.max(...candidates);
}

/** Minutes of phone screen time from 23:00 to 04:00 local time, under the date of the evening it
 * started (00:30 on Dec 24 counts for Dec 23). `evening` is the device's file for that date,
 * `next` its file for the next date (or null). Only `applications` records count (the screen
 * time every phone reports; websites and running time are not screen time); overlapping
 * snapshots of one app are left out, as in the day's totals (core/summary.js). A record that
 * crosses the window's edge counts by its overlap, pro rata. The window uses the evening file's
 * time zone. Rounded to the minute.
 * @param {LateDay|null} evening @param {LateDay|null} next @returns {LateUse|null} */
export function lateUse(evening, next) {
  if (!evening) return null;
  const date = evening.date;
  if (evening.device.kind !== 'phone') return { date, minutes: null, provisional: false };
  if (next && next.date !== addDays(date, 1)) throw new Error('next must be the following day.');
  const start = zonedMs(date, lateWindow.startHour, evening.timezone);
  const end = zonedMs(addDays(date, 1), lateWindow.endHour, evening.timezone);
  const records = [...evening.records, ...(next?.records ?? [])].filter(
    (r) => r.type === 'applications',
  );
  let ms = 0;
  for (const group of usageRecordGroups(undefined, records).groups.values())
    for (const row of group.rows) {
      if (row.conflict) continue;
      const overlap = Math.min(row.end, end) - Math.max(row.start, start);
      if (overlap > 0) ms += (row.durationMs * overlap) / (row.end - row.start);
    }
  return {
    date,
    minutes: Math.round(ms / 60000),
    provisional: evening.partial || !next || next.partial,
  };
}
