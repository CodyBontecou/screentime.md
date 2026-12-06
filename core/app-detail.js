import { sorted } from './collections.js';
import { hourLabel } from './summary.js';
import { sharePct } from './overview.js';

/** One app followed across days and devices, for its detail page. Apps are matched the way the
 * combined totals match them (by name, case ignored), or by identifier, so the same app on the
 * phone and on the computer is one app. Days with no device files are unknown, not zero. */

/** @typedef {import('./combined.js').CombinedDay} CombinedDay */
/** @typedef {import('./combined.js').DeviceView} DeviceView */
/** @typedef {import('./days.js').HourSlot} HourSlot */
/** @typedef {import('./focus-sessions.js').FocusSession} FocusSession */
/** @typedef {{name:string,identifier?:string|null}} AppRef */
/** @typedef {{date:string,known:boolean,minutes:number,dayMinutes:number,rank:number|null,perDevice:{key:string,label:string,minutes:number}[],hours:(number|null)[],pickups:number|null,notifications:number|null}} AppDay */
/** @typedef {{key:string,label:string,platform:string,minutes:number,days:number}} AppDevice */
/** @typedef {{days:AppDay[],name:string,identifiers:string[],category:string,totalMinutes:number,screenMinutes:number,knownDays:number,usedDays:number,averageMinutes:number,hours:number[],heatmap:(number|null)[][],weekdays:(number|null)[],devices:AppDevice[],streak:number,longestStreak:number,busiest:AppDay|null,peakHour:number|null,bestRank:number|null,pickups:number|null,notifications:number|null}} AppHistory */

const norm = (/** @type {string} */ s) => s.trim().toLowerCase();
/** Sum of the known values, `null` when none is known. @param {(number|null)[]} values */
const total = (values) => {
  const known = values.filter((v) => v !== null);
  return known.length ? known.reduce((a, v) => a + v, 0) : null;
};

/** Does a listed app entry belong to the app? @param {AppRef} app
 * @param {{name:string,identifier?:string|null}} entry */
export function sameApp(app, entry) {
  return (
    norm(entry.name) === norm(app.name) ||
    (!!app.identifier && !!entry.identifier && entry.identifier === app.identifier)
  );
}

/** The app's minutes in each clock hour of one device's day, `null` where the hour is unknown.
 * Exact sessions were split at hour boundaries before summing, so their hours are known.
 * @param {DeviceView} d @param {AppRef} app @returns {(number|null)[]} */
export function appHours(d, app) {
  /** @type {(number|null)[]} */
  const out = Array(24).fill(null);
  for (const h of d.apps?.hours ?? []) {
    if (h.hour < 0 || h.hour > 23 || h.minutes === null) continue;
    out[h.hour] = h.apps.filter((a) => sameApp(app, a)).reduce((s, a) => s + a.minutes, 0);
  }
  return out;
}

/** The app over several days: minutes per day (split by device), its share and rank among the
 * day's apps, hours of the day, a weekday × hour grid of average minutes on known days, totals
 * per device, and streaks of days it was used (half a minute or more).
 * @param {CombinedDay[]} days In date order. @param {HourSlot[]} slots Slots for these days.
 * @param {AppRef} app @param {string} filter `all` or a device key. @returns {AppHistory} */
export function appHistory(days, slots, app, filter) {
  /** @type {Map<string,AppDevice>} */
  const devices = new Map();
  /** @type {Set<string>} */
  const identifiers = new Set(app.identifier ? [app.identifier] : []);
  /** @type {Map<string,number>} */
  const categories = new Map();
  let name = app.name;
  const byHour = Array(24).fill(0);
  /** @type {{sum:number,count:number}[][]} */
  const grid = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ sum: 0, count: 0 })),
  );
  /** @type {{sum:number,count:number}[]} */
  const byWeekday = Array.from({ length: 7 }, () => ({ sum: 0, count: 0 }));
  /** @type {AppDay[]} */
  const list = days.map((day) => {
    const picked = day.devices.filter(
      (d) => !d.duplicate && (filter === 'all' || d.key === filter),
    );
    const daySlots = slots.filter((s) => s.date === day.date);
    const weekday = new Date(daySlots[0]?.start ?? Date.parse(`${day.date}T12:00:00`)).getDay();
    /** @type {(number|null)[]} */
    const hours = Array(24).fill(null);
    /** @type {AppDay['perDevice']} */
    const perDevice = [];
    /** @type {Map<string,number>} */
    const ranking = new Map();
    // Phones report pickups and notifications per app; computers don't (null, not zero).
    /** @type {number|null} */
    let pickups = null;
    /** @type {number|null} */
    let notifications = null;
    for (const d of picked) {
      let minutes = 0;
      for (const a of d.apps?.apps ?? []) {
        ranking.set(norm(a.name), (ranking.get(norm(a.name)) ?? 0) + a.minutes);
        if (!sameApp(app, a)) continue;
        minutes += a.minutes;
        if (a.identifier) identifiers.add(a.identifier);
        if (typeof a.pickups === 'number') pickups = (pickups ?? 0) + a.pickups;
        if (typeof a.notifications === 'number')
          notifications = (notifications ?? 0) + a.notifications;
        if (a.category) categories.set(a.category, (categories.get(a.category) ?? 0) + a.minutes);
        name = a.name;
      }
      appHours(d, app).forEach((m, h) => {
        if (m !== null) hours[h] = (hours[h] ?? 0) + m;
      });
      if (minutes < 0.5) continue;
      perDevice.push({ key: d.key, label: d.label, minutes });
      const dev = devices.get(d.key) ?? {
        key: d.key,
        label: d.label,
        platform: d.device.platform,
        minutes: 0,
        days: 0,
      };
      dev.minutes += minutes;
      dev.days++;
      devices.set(d.key, dev);
    }
    const minutes = perDevice.reduce((s, x) => s + x.minutes, 0);
    const known = picked.length > 0;
    if (known) {
      hours.forEach((m, h) => {
        if (m === null) return;
        byHour[h] += m;
        const cell = /** @type {{sum:number,count:number}} */ (grid[weekday]?.[h]);
        cell.sum += m;
        cell.count++;
      });
      const w = /** @type {{sum:number,count:number}} */ (byWeekday[weekday]);
      w.sum += minutes;
      w.count++;
    }
    const ranked = sorted([...ranking.values()], (a, b) => b - a);
    return {
      date: day.date,
      known,
      minutes,
      dayMinutes: picked.reduce((s, d) => s + d.minutes, 0),
      rank: minutes >= 0.5 ? ranked.filter((m) => m > minutes + 1e-9).length + 1 : null,
      perDevice: sorted(perDevice, (a, b) => b.minutes - a.minutes),
      hours,
      pickups,
      notifications,
    };
  });
  const known = list.filter((d) => d.known);
  const used = list.filter((d) => d.minutes >= 0.5);
  const totalMinutes = known.reduce((s, d) => s + d.minutes, 0);
  let streak = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const d = /** @type {AppDay} */ (list[i]);
    // Today may not have reached the app yet: it doesn't break a streak that ran to yesterday.
    if (d.minutes >= 0.5) streak++;
    else if (i < list.length - 1 || !d.known) break;
  }
  let longestStreak = 0;
  let run = 0;
  for (const d of list) {
    run = d.minutes >= 0.5 ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }
  const peak = byHour.reduce((best, m, h) => (m > (byHour[best] ?? 0) ? h : best), 0);
  const ranks = used.flatMap((d) => (d.rank === null ? [] : [d.rank]));
  return {
    days: list,
    name,
    identifiers: [...identifiers],
    category: sorted([...categories], (a, b) => b[1] - a[1])[0]?.[0] ?? '',
    totalMinutes,
    screenMinutes: known.reduce((s, d) => s + d.dayMinutes, 0),
    knownDays: known.length,
    usedDays: used.length,
    averageMinutes: known.length ? totalMinutes / known.length : 0,
    hours: byHour,
    heatmap: grid.map((row) => row.map((c) => (c.count ? c.sum / c.count : null))),
    weekdays: byWeekday.map((w) => (w.count ? w.sum / w.count : null)),
    devices: sorted([...devices.values()], (a, b) => b.minutes - a.minutes),
    streak,
    longestStreak,
    busiest: used.reduce(
      (/** @type {AppDay|null} */ best, d) => (!best || d.minutes > best.minutes ? d : best),
      null,
    ),
    peakHour: (byHour[peak] ?? 0) > 0 ? peak : null,
    bestRank: ranks.length ? Math.min(...ranks) : null,
    pickups: total(known.map((d) => d.pickups)),
    notifications: total(known.map((d) => d.notifications)),
  };
}

/** @typedef {{name:string,identifier:string,count:number}} Neighbour */
/** @typedef {{sessions:FocusSession[],count:number,totalMs:number,averageMs:number,longest:FocusSession|null,firstMs:number|null,lastMs:number|null,from:Neighbour[],to:Neighbour[],lengths:{label:string,count:number,totalMs:number}[]}} AppSessionStats */

/** Length buckets for one app's sessions (shorter than the day-wide ones: a single app is
 * mostly visited briefly). */
const buckets = /** @type {[string,number][]} */ ([
  ['Under 1 min', 0],
  ['1–5 min', 60000],
  ['5–15 min', 5 * 60000],
  ['15–30 min', 15 * 60000],
  ['30–60 min', 30 * 60000],
  ['Over 1 hour', 60 * 60000],
]);

/** The app's exact sessions on one day, and which apps came right before and after it. A
 * neighbour counts only when the switch happened within `gapMs` (a longer gap is a break).
 * @param {FocusSession[]} all Every session of the day. @param {AppRef} app
 * @param {{gapMs?:number,limit?:number}} [options] @returns {AppSessionStats} */
export function appSessions(all, app, options = {}) {
  const gapMs = options.gapMs ?? 5000;
  const limit = options.limit ?? 5;
  const list = sorted(
    all.filter((s) => s.name && s.identifier),
    (a, b) => a.startMs - b.startMs,
  );
  const mine = list.filter((s) => sameApp(app, s));
  /** @type {Map<string,Neighbour>} */
  const from = new Map();
  /** @type {Map<string,Neighbour>} */
  const to = new Map();
  /** @param {Map<string,Neighbour>} m @param {FocusSession} s */
  const add = (m, s) => {
    const n = m.get(s.identifier) ?? { name: s.name, identifier: s.identifier, count: 0 };
    n.count++;
    m.set(s.identifier, n);
  };
  for (let i = 0; i < list.length; i++) {
    const s = /** @type {FocusSession} */ (list[i]);
    if (!sameApp(app, s)) continue;
    const before = list[i - 1];
    const after = list[i + 1];
    if (before && !sameApp(app, before) && s.startMs - before.endMs <= gapMs) add(from, before);
    if (after && !sameApp(app, after) && after.startMs - s.endMs <= gapMs) add(to, after);
  }
  const top = (/** @type {Map<string,Neighbour>} */ m) =>
    sorted([...m.values()], (a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(
      0,
      limit,
    );
  const totalMs = mine.reduce((s, x) => s + x.durationMs, 0);
  const lengths = buckets.map(([label]) => ({ label, count: 0, totalMs: 0 }));
  for (const s of mine) {
    let at = 0;
    buckets.forEach(([, min], i) => {
      if (s.durationMs >= min) at = i;
    });
    const b = /** @type {{label:string,count:number,totalMs:number}} */ (lengths[at]);
    b.count++;
    b.totalMs += s.durationMs;
  }
  return {
    sessions: mine,
    count: mine.length,
    totalMs,
    averageMs: mine.length ? totalMs / mine.length : 0,
    longest: mine.reduce(
      (/** @type {FocusSession|null} */ best, s) =>
        !best || s.durationMs > best.durationMs ? s : best,
      null,
    ),
    firstMs: mine[0]?.startMs ?? null,
    lastMs: mine.length ? Math.max(...mine.map((s) => s.endMs)) : null,
    from: top(from),
    to: top(to),
    lengths,
  };
}

const weekdayLong = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Short notes about the app over the period: days used, streak, peak hour, busiest weekday
 * (14 days or more), the change from the period before and the device it is used on most.
 * @param {AppHistory} h @param {AppHistory} before The period just before.
 * @param {number} previousDays Days in that period.
 * @returns {import('./overview.js').Insight[]} */
export function appInsights(h, before, previousDays) {
  /** @type {import('./overview.js').Insight[]} */
  const out = [];
  if (h.usedDays)
    out.push({
      key: 'days',
      icon: 'calendar',
      tone: 'neutral',
      text: `Used on ${h.usedDays} of ${h.days.length} days`,
    });
  if (h.streak > 1)
    out.push({ key: 'streak', icon: 'flame', tone: 'neutral', text: `${h.streak}-day streak` });
  if (h.peakHour !== null)
    out.push({
      key: 'peak',
      icon: 'clock',
      tone: 'neutral',
      text: `Most used ${hourLabel(h.peakHour)}–${hourLabel((h.peakHour + 1) % 24)}`,
    });
  const best = h.weekdays.reduce(
    (/** @type {number} */ b, m, w) => (m !== null && m > (h.weekdays[b] ?? -1) ? w : b),
    0,
  );
  if (h.days.length >= 14 && (h.weekdays[best] ?? 0) > 0)
    out.push({
      key: 'weekday',
      icon: 'bars',
      tone: 'neutral',
      text: `Busiest on ${weekdayLong[best]}s`,
    });
  const change =
    before.totalMinutes > 0 ? (h.totalMinutes - before.totalMinutes) / before.totalMinutes : null;
  if (change !== null && Math.abs(change) >= 0.05)
    out.push({
      key: 'change',
      icon: change > 0 ? 'trend-up' : 'trend-down',
      tone: change > 0 ? 'negative' : 'positive',
      text: `${Math.round(Math.abs(change) * 100)}% ${change > 0 ? 'more' : 'less'} than the ${previousDays} days before`,
    });
  const all = h.devices.reduce((a, d) => a + d.minutes, 0);
  const top = h.devices[0];
  if (h.devices.length > 1 && top && all > 0)
    out.push({
      key: 'device',
      icon: 'grid',
      tone: 'neutral',
      text: `${sharePct(top.minutes / all)} on ${top.label}`,
    });
  return out;
}

/** This phone's own days in the shape `appHistory` reads, for when no other device is synced:
 * one device per day that has a Screen Time series, none (unknown) otherwise.
 * @param {{date:string,series:import('./summary.js').SeriesSummary[]}[]} days
 * @param {{key:string,label:string,platform:string}} phone @returns {CombinedDay[]} */
export function phoneDays(days, phone) {
  return days.map((d) => {
    const series = d.series[0];
    return /** @type {CombinedDay} */ (
      /** @type {unknown} */ ({
        date: d.date,
        devices: series
          ? [
              {
                key: phone.key,
                label: phone.label,
                device: {
                  id: phone.key,
                  name: phone.label,
                  platform: phone.platform,
                  kind: 'phone',
                },
                via: null,
                duplicate: false,
                minutes: series.minutes,
                granularity: series.granularity,
                apps: series,
                sites: null,
                running: null,
                sessions: [],
                siteSessions: [],
                updatedAt: '',
                partial: false,
              },
            ]
          : [],
      })
    );
  });
}
