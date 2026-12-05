import { dateKey } from './days.js';

/** @typedef {{enabledAt:number|null,handledThrough:number|null,failed:Record<string,string>,lastRefreshAt:number|null}} ScheduleState */
/** @typedef {{date:string,partial:boolean,reason:'scheduled'|'retry'|'refresh'}} DueDay */
/** @typedef {import('./settings.js').Schedule} Schedule */

/** Choices for how often today's note is refreshed, in minutes. */
export const refreshOptions = [30, 60, 120, 180, 360, 720];
export const defaultRefreshMinutes = 120;
export const maxLookbackDays = 31;
export const maxEvery = 365;
const maxCatchUp = 7;
const dayMs = 86400000;

/** @returns {ScheduleState} */
export function emptyScheduleState() {
  return { enabledAt: null, handledThrough: null, failed: {}, lastRefreshAt: null };
}

/** @param {number} n @param {number} lo @param {number} hi */
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n) || lo));

// Calendar days are counted as UTC day numbers built from local y/m/d, so DST never shifts them.
/** @param {number} y @param {number} m 0-based @param {number} d */
const dayNum = (y, m, d) => Math.round(Date.UTC(y, m, d) / dayMs);
/** Local calendar day of a time. @param {number} ms */
const numOf = (ms) => {
  const d = new Date(ms);
  return dayNum(d.getFullYear(), d.getMonth(), d.getDate());
};
/** Local time of `minuteOfDay` on calendar day `num`. @param {number} num @param {number} minuteOfDay */
const fire = (num, minuteOfDay) => {
  const u = new Date(num * dayMs);
  return new Date(
    u.getUTCFullYear(),
    u.getUTCMonth(),
    u.getUTCDate(),
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
  ).getTime();
};
/** @param {number} num */
const keyOf = (num) => dateKey(new Date(fire(num, 12 * 60)));
/** @param {string|null} key @returns {number|null} */
const keyNum = (key) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '');
  return m ? dayNum(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** Every schedule is a stride from an anchor day: daily and weekly are custom schedules with a
 * fixed anchor. Months step by calendar month on the anchor's day (clamped to short months).
 * @param {Schedule} s */
function cadence(s) {
  if (s.repeat === 'daily') return { months: 0, stride: 1, anchor: 0 };
  // Day 0 (1970-01-01) was a Thursday (weekday 4).
  if (s.repeat === 'weekly') return { months: 0, stride: 7, anchor: (s.weekday - 4 + 7) % 7 };
  const every = clamp(s.every, 1, maxEvery);
  const anchor = keyNum(s.anchor) ?? 0;
  if (s.unit === 'month') return { months: every, stride: 0, anchor };
  return { months: 0, stride: s.unit === 'week' ? every * 7 : every, anchor };
}

/** Time of occurrence `k` (0 = the anchor day). @param {Schedule} s @param {number} k */
function nth(s, k) {
  const c = cadence(s);
  if (!c.months) return fire(c.anchor + k * c.stride, s.minuteOfDay);
  const a = new Date(c.anchor * dayMs);
  const month = a.getUTCMonth() + k * c.months;
  const length = new Date(Date.UTC(a.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return fire(dayNum(a.getUTCFullYear(), month, Math.min(a.getUTCDate(), length)), s.minuteOfDay);
}

/** Index of the latest occurrence at or before `t`; -1 when there is none yet (before a custom
 * schedule's start day). @param {Schedule} s @param {number} t */
function latestIndex(s, t) {
  const c = cadence(s);
  let k;
  if (c.months) {
    const a = new Date(c.anchor * dayMs);
    const d = new Date(t);
    const elapsed =
      d.getFullYear() * 12 + d.getMonth() - (a.getUTCFullYear() * 12 + a.getUTCMonth());
    k = Math.floor(elapsed / c.months);
  } else k = Math.floor((numOf(t) - c.anchor) / c.stride);
  while (k >= 0 && nth(s, k) > t) k--;
  return Math.max(k, -1);
}

/** Occurrences at or before `now`, newest first, back to (exclusive) `after`.
 * @param {Schedule} schedule @param {number} now @param {number} after */
export function occurrences(schedule, now, after) {
  /** @type {number[]} */
  const found = [];
  for (let k = latestIndex(schedule, now); k >= 0 && found.length < maxCatchUp; k--) {
    const t = nth(schedule, k);
    if (t <= after) break;
    found.push(t);
  }
  return found;
}

/** Days each run exports: the chosen number of days, or (unset) the days since the previous
 * run, so a run covers exactly the gap: 1 for daily, 7 for weekly.
 * @param {Schedule} schedule @param {number} [occurrence] a run's time; for monthly schedules
 *   it picks the month length */
export function lookbackDays(schedule, occurrence) {
  if (schedule.lookbackDays !== null) return clamp(schedule.lookbackDays, 1, maxLookbackDays);
  const c = cadence(schedule);
  if (!c.months) return Math.min(c.stride, maxLookbackDays);
  if (occurrence === undefined) return 30;
  const k = latestIndex(schedule, occurrence);
  return Math.min(numOf(nth(schedule, k)) - numOf(nth(schedule, k - 1)), maxLookbackDays);
}

/** Days a run at `occurrence` exports: the look-back days before it, plus the run's own day
 * (so far) when "include today" is on; the next run rewrites it once it is complete.
 * @param {Schedule} schedule @param {number} occurrence */
export function occurrenceDays(schedule, occurrence) {
  const n = lookbackDays(schedule, occurrence);
  const day = numOf(occurrence);
  const days = Array.from({ length: n }, (_, i) => keyOf(day - n + i));
  if (schedule.includeToday) days.push(keyOf(day));
  return days;
}

/** Work due now. Completed days by default, so late Screen Time data isn't cut off; a missed
 * run catches up (at most seven occurrences); failed days retry oldest first; today is
 * refreshed as a partial note at the chosen interval.
 * @param {Schedule} schedule @param {ScheduleState} state @param {number} now
 * @returns {{days:DueDay[],through:number|null}} */
export function dueWork(schedule, state, now) {
  if (!schedule.enabled || state.enabledAt === null) return { days: [], through: null };
  const after = Math.max(state.enabledAt, state.handledThrough ?? -Infinity);
  const due = occurrences(schedule, now, after).reverse();
  const today = dateKey(new Date(now));
  /** @type {Map<string,DueDay>} */
  const days = new Map();
  for (const occurrence of due)
    for (const date of occurrenceDays(schedule, occurrence))
      days.set(date, { date, partial: date >= today, reason: 'scheduled' });
  if (schedule.retryFailed)
    for (const date of failedDays(state))
      if (!days.has(date)) days.set(date, { date, partial: false, reason: 'retry' });
  const every = refreshMs(schedule);
  if (
    schedule.refreshToday &&
    !days.has(today) &&
    (state.lastRefreshAt === null || now - state.lastRefreshAt >= every)
  )
    days.set(today, { date: today, partial: true, reason: 'refresh' });
  return { days: [...days.values()], through: due.at(-1) ?? null };
}

/** Failed days to retry, oldest first. @param {ScheduleState} state */
export function failedDays(state) {
  return Object.keys(state.failed).sort().slice(0, maxCatchUp);
}

/** @param {Schedule} schedule */
export function refreshMs(schedule) {
  return (
    (refreshOptions.includes(schedule.refreshMinutes)
      ? schedule.refreshMinutes
      : defaultRefreshMinutes) * 60000
  );
}

/** Next scheduled occurrence after `now`. @param {Schedule} schedule @param {number} now */
export function nextOccurrence(schedule, now) {
  if (!schedule.enabled) return null;
  return nth(schedule, latestIndex(schedule, now) + 1);
}

const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const unitNames = { day: 'day', week: 'week', month: 'month' };

/** "Every day", "Mondays", "Every 2 weeks", "Every month". @param {Schedule} s */
export function cadenceLabel(s) {
  if (s.repeat === 'daily') return 'Every day';
  if (s.repeat === 'weekly') return `${weekdayNames[s.weekday]}s`;
  const every = clamp(s.every, 1, maxEvery);
  const unit = unitNames[s.unit] ?? 'day';
  return every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
}

/** What each run writes, e.g. "Yesterday", "The previous 7 days and today". @param {Schedule} s */
export function windowLabel(s) {
  const today = s.includeToday ? ' and today' : '';
  if (s.lookbackDays === null && s.repeat === 'custom' && s.unit === 'month')
    return `Every day since the last run${today}`;
  const n = lookbackDays(s);
  return `${n === 1 ? 'Yesterday' : `The previous ${n} days`}${today}`;
}

/** "Every 30 minutes", "Every hour", "Every 2 hours". @param {number} minutes */
export function refreshLabel(minutes) {
  if (minutes < 60) return `Every ${minutes} minutes`;
  return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
}
