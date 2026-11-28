import { sorted } from './collections.js';

/** @typedef {import('./combined.js').CombinedDay} CombinedDay */
/** @typedef {import('./combined.js').DeviceView} DeviceView */
/** @typedef {import('./days.js').HourSlot} HourSlot */
/** @typedef {import('./focus-sessions.js').FocusSession} FocusSession */
/** @typedef {{date:string,minutes:number,known:boolean,perDevice:{key:string,label:string,minutes:number}[]}} TrendDay */
/** @typedef {{name:string,identifier:string,minutes:number}} NamedTotal */
/** @typedef {{days:TrendDay[],totalMinutes:number,activeDays:number,averageMinutes:number,peakHour:number|null,peakHourMinutes:number,busiest:TrendDay|null,apps:NamedTotal[],heatmap:(number|null)[][],weekdays:(number|null)[]}} PeriodSummary */

/** Devices a period view counts: every non-duplicate device, or just the one picked.
 * @param {CombinedDay} day @param {string} filter */
function picked(day, filter) {
  return day.devices.filter((d) => !d.duplicate && (filter === 'all' || d.key === filter));
}

/** Minutes of one device in each clock hour of its day, `null` where the hour is unknown.
 * Exact sessions are split at hour boundaries (their timing is known); hourly totals are used
 * as reported. A device with only a day total has no hours.
 * @param {DeviceView} d @param {HourSlot[]} slots Slots for this day. @returns {(number|null)[]} */
export function deviceHours(d, slots) {
  /** @type {(number|null)[]} */
  const out = Array(24).fill(null);
  if (d.granularity === 'foreground-session') {
    for (const s of slots) {
      let ms = 0;
      for (const x of d.sessions)
        ms += Math.max(0, Math.min(x.endMs, s.end) - Math.max(x.startMs, s.start));
      out[s.hour] = (out[s.hour] ?? 0) + ms / 60000;
    }
    return out;
  }
  for (const h of d.apps?.hours ?? []) if (h.hour >= 0 && h.hour < 24) out[h.hour] = h.minutes;
  return out;
}

/** Totals over several days: a trend per day, an hour-of-day peak, top apps across the period,
 * and a weekday × hour grid of average minutes. Devices are added the same way the day view's
 * combined total adds them. Days with no device files are unknown, not zero, and are left out
 * of the daily and weekday averages. Grid cells with no known hour on any of their days, and
 * weekdays with no known day, are `null`. `weekdays` is indexed Sunday = 0.
 * @param {CombinedDay[]} days In date order. @param {HourSlot[]} slots Slots for these days.
 * @param {string} filter `all` or a device key. @returns {PeriodSummary} */
export function periodSummary(days, slots, filter) {
  /** @type {Map<string,number>} */
  const apps = new Map();
  /** @type {Map<string,{name:string,identifier:string}>} */
  const appNames = new Map();
  const byHour = Array(24).fill(0);
  /** @type {{sum:number,count:number}[][]} */
  const grid = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ sum: 0, count: 0 })),
  );
  /** @type {{sum:number,count:number}[]} */
  const byWeekday = Array.from({ length: 7 }, () => ({ sum: 0, count: 0 }));
  const trend = days.map((day) => {
    const devices = picked(day, filter);
    const daySlots = slots.filter((s) => s.date === day.date);
    const weekday = new Date(daySlots[0]?.start ?? Date.parse(`${day.date}T12:00:00`)).getDay();
    /** @type {(number|null)[]} */
    const hours = Array(24).fill(null);
    for (const d of devices) {
      deviceHours(d, daySlots).forEach((m, h) => {
        if (m !== null) hours[h] = (hours[h] ?? 0) + m;
      });
      for (const a of d.apps?.apps ?? []) {
        const key = a.name.trim().toLowerCase();
        apps.set(key, (apps.get(key) ?? 0) + a.minutes);
        if (!appNames.has(key)) appNames.set(key, { name: a.name, identifier: a.identifier });
      }
    }
    hours.forEach((m, h) => {
      if (m === null) return;
      byHour[h] += m;
      const cell = /** @type {{sum:number,count:number}} */ (grid[weekday]?.[h]);
      cell.sum += m;
      cell.count++;
    });
    const minutes = devices.reduce((a, d) => a + d.minutes, 0);
    const w = /** @type {{sum:number,count:number}} */ (byWeekday[weekday]);
    if (devices.length) {
      w.sum += minutes;
      w.count++;
    }
    return {
      date: day.date,
      minutes,
      known: devices.length > 0,
      perDevice: devices.map((d) => ({ key: d.key, label: d.label, minutes: d.minutes })),
    };
  });
  const known = trend.filter((t) => t.known);
  const totalMinutes = known.reduce((a, t) => a + t.minutes, 0);
  const peak = byHour.reduce((best, m, h) => (m > (byHour[best] ?? 0) ? h : best), 0);
  const busiest = known.reduce(
    (/** @type {TrendDay|null} */ best, t) => (!best || t.minutes > best.minutes ? t : best),
    null,
  );
  return {
    days: trend,
    totalMinutes,
    activeDays: known.length,
    averageMinutes: known.length ? totalMinutes / known.length : 0,
    peakHour: (byHour[peak] ?? 0) > 0 ? peak : null,
    peakHourMinutes: byHour[peak] ?? 0,
    busiest: busiest && busiest.minutes > 0 ? busiest : null,
    apps: sorted(
      [...apps].map(([key, minutes]) => ({
        name: appNames.get(key)?.name ?? key,
        identifier: appNames.get(key)?.identifier ?? '',
        minutes,
      })),
      (a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name),
    ),
    heatmap: grid.map((row) => row.map((c) => (c.count ? c.sum / c.count : null))),
    weekdays: byWeekday.map((w) => (w.count ? w.sum / w.count : null)),
  };
}

/** Change from the previous period as a fraction (0.25 = 25% more), or `null` when the
 * previous period has no time to compare with. @param {number} now @param {number} before */
export function periodChange(now, before) {
  return before > 0 ? (now - before) / before : null;
}

/** @typedef {{from:string,to:string,fromId:string,toId:string,count:number}} Transition */
/** @typedef {{identifier:string,name:string,totalMs:number,count:number,longestMs:number}} AppSessions */
/** @typedef {{label:string,minMs:number,count:number,totalMs:number}} LengthBucket */
/** @typedef {{count:number,totalMs:number,averageMs:number,longest:FocusSession|null,apps:number,transitions:Transition[],switches:number,switchesByHour:number[],peakSwitchHour:number|null,byApp:AppSessions[],lengths:LengthBucket[]}} SessionInsights */

/** Session length buckets, shortest first; each holds sessions from its `minMs` up to the next. */
export const lengthBuckets = /** @type {const} */ ([
  ['Under 1 min', 0],
  ['1–5 min', 60000],
  ['5–15 min', 300000],
  ['15–30 min', 900000],
  ['30–60 min', 1800000],
  ['Over 1 hour', 3600000],
]);

/** Session stats for exact sessions: counts, the longest one, the most frequent app → app
 * switches, switches per clock hour, time and session counts per app, and how many sessions
 * fall in each length bucket (`lengthBuckets`). A switch is one session ending and a different app's
 * session starting within `gapMs`; a longer gap (idle, sleep, lock) is a break, not a switch.
 * Excluded apps carry no name and are left out.
 * @param {FocusSession[]} sessions @param {{gapMs?:number,limit?:number}} [options]
 * @returns {SessionInsights} */
export function sessionInsights(sessions, options = {}) {
  const gapMs = options.gapMs ?? 5000;
  const list = sorted(
    sessions.filter((s) => s.name && s.identifier),
    (a, b) => a.startMs - b.startMs,
  );
  const totalMs = list.reduce((a, s) => a + s.durationMs, 0);
  /** @type {Map<string,Transition>} */
  const pairs = new Map();
  const switchesByHour = Array(24).fill(0);
  let switches = 0;
  for (let i = 1; i < list.length; i++) {
    const a = /** @type {FocusSession} */ (list[i - 1]),
      b = /** @type {FocusSession} */ (list[i]);
    if (a.identifier === b.identifier || b.startMs - a.endMs > gapMs) continue;
    switches++;
    switchesByHour[new Date(b.startMs).getHours()]++;
    const key = `${a.identifier}\n${b.identifier}`;
    const t = pairs.get(key) ?? {
      from: a.name,
      to: b.name,
      fromId: a.identifier,
      toId: b.identifier,
      count: 0,
    };
    t.count++;
    pairs.set(key, t);
  }
  const peak = switchesByHour.reduce(
    (best, n, h) => (n > (switchesByHour[best] ?? 0) ? h : best),
    0,
  );
  /** @type {Map<string,AppSessions>} */
  const byApp = new Map();
  /** @type {LengthBucket[]} */
  const lengths = lengthBuckets.map(([label, minMs]) => ({ label, minMs, count: 0, totalMs: 0 }));
  for (const s of list) {
    const a = byApp.get(s.identifier) ?? {
      identifier: s.identifier,
      name: s.name,
      totalMs: 0,
      count: 0,
      longestMs: 0,
    };
    a.totalMs += s.durationMs;
    a.count++;
    a.longestMs = Math.max(a.longestMs, s.durationMs);
    byApp.set(s.identifier, a);
    let b = /** @type {LengthBucket} */ (lengths[0]);
    for (const x of lengths) if (s.durationMs >= x.minMs) b = x;
    b.count++;
    b.totalMs += s.durationMs;
  }
  return {
    byApp: sorted(
      [...byApp.values()],
      (a, b) => b.totalMs - a.totalMs || a.name.localeCompare(b.name),
    ),
    lengths,
    count: list.length,
    totalMs,
    averageMs: list.length ? totalMs / list.length : 0,
    longest: list.reduce(
      (/** @type {FocusSession|null} */ best, s) =>
        !best || s.durationMs > best.durationMs ? s : best,
      null,
    ),
    apps: new Set(list.map((s) => s.identifier)).size,
    transitions: sorted(
      [...pairs.values()],
      (a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
    ).slice(0, options.limit ?? 8),
    switches,
    switchesByHour,
    peakSwitchHour: switches ? peak : null,
  };
}
