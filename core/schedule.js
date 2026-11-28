import { dateKey } from './days.js';

/** @typedef {{enabledAt:number|null,handledThrough:number|null,failed:Record<string,string>,lastRefreshAt:number|null}} ScheduleState */
/** @typedef {{date:string,partial:boolean,reason:'scheduled'|'retry'|'refresh'}} DueDay */

export const refreshIntervalMs = 2 * 3600000;
const maxCatchUp = 7;

/** @returns {ScheduleState} */
export function emptyScheduleState() {
  return { enabledAt: null, handledThrough: null, failed: {}, lastRefreshAt: null };
}

/** Local time of a scheduled occurrence on the given local date.
 * @param {Date} date @param {number} minuteOfDay */
function at(date, minuteOfDay) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
  ).getTime();
}
/** @param {number} ms @param {number} days */
function shiftDays(ms, days) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** Occurrences at or before `now`, newest first, back to (exclusive) `after`.
 * @param {import('./settings.js').Schedule} schedule @param {number} now @param {number} after */
export function occurrences(schedule, now, after) {
  /** @type {number[]} */
  const found = [];
  const step = schedule.repeat === 'weekly' ? 7 : 1;
  let day = new Date(now);
  if (schedule.repeat === 'weekly') {
    const back = (day.getDay() - schedule.weekday + 7) % 7;
    day = new Date(shiftDays(now, -back));
  }
  let t = at(day, schedule.minuteOfDay);
  if (t > now) t = at(new Date(shiftDays(t, -step)), schedule.minuteOfDay);
  while (t > after && found.length < maxCatchUp) {
    found.push(t);
    t = at(new Date(shiftDays(t, -step)), schedule.minuteOfDay);
  }
  return found;
}

/** Days a run of `occurrence` exports: yesterday for daily, the previous seven days for weekly.
 * @param {import('./settings.js').Schedule} schedule @param {number} occurrence */
export function occurrenceDays(schedule, occurrence) {
  const n = schedule.repeat === 'weekly' ? 7 : 1;
  return Array.from({ length: n }, (_, i) => dateKey(new Date(shiftDays(occurrence, -(n - i)))));
}

/** Work due now. Completed days only, so late Screen Time data isn't cut off; a missed run
 * catches up (at most seven occurrences); failed days retry oldest first; today is refreshed
 * as a partial note when asked.
 * @param {import('./settings.js').Schedule} schedule @param {ScheduleState} state @param {number} now
 * @returns {{days:DueDay[],through:number|null}} */
export function dueWork(schedule, state, now) {
  if (!schedule.enabled || state.enabledAt === null) return { days: [], through: null };
  const after = Math.max(state.enabledAt, state.handledThrough ?? -Infinity);
  const due = occurrences(schedule, now, after).reverse();
  /** @type {Map<string,DueDay>} */
  const days = new Map();
  for (const occurrence of due)
    for (const date of occurrenceDays(schedule, occurrence))
      days.set(date, { date, partial: false, reason: 'scheduled' });
  if (schedule.retryFailed)
    for (const date of Object.keys(state.failed).sort().slice(0, maxCatchUp))
      if (!days.has(date)) days.set(date, { date, partial: false, reason: 'retry' });
  const today = dateKey(new Date(now));
  if (
    schedule.refreshToday &&
    (state.lastRefreshAt === null || now - state.lastRefreshAt >= refreshIntervalMs)
  )
    days.set(today, { date: today, partial: true, reason: 'refresh' });
  return { days: [...days.values()], through: due.at(-1) ?? null };
}

/** Next scheduled occurrence after `now`. @param {import('./settings.js').Schedule} schedule @param {number} now */
export function nextOccurrence(schedule, now) {
  if (!schedule.enabled) return null;
  const step = schedule.repeat === 'weekly' ? 7 : 1;
  const [latest] = occurrences(schedule, now, -Infinity);
  return latest === undefined ? null : at(new Date(shiftDays(latest, step)), schedule.minuteOfDay);
}
