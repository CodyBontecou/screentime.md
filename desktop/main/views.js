import { appHistory, appSessions } from '../shared/core/app-detail.js';
import { localDays } from '../shared/core/days.js';
import { syncHealth } from '../shared/core/insights.js';
import { displayName, unnamed } from '../shared/core/names.js';
import {
  deviceHours,
  periodChange,
  periodSummary,
  sessionInsights,
} from '../shared/core/period.js';
import {
  changePct,
  overviewInsights,
  peakHour,
  sharePct,
  shareSlices,
} from '../shared/core/overview.js';
import { formatMinutes, hourLabel } from '../shared/core/summary.js';

/** @typedef {import('../shared/core/combined.js').CombinedDay} CombinedDay */

const granularityLabel = /** @type {Record<string,string>} */ ({
  'hourly-aggregate': 'Hourly totals',
  'foreground-session': 'Exact sessions',
  'system-daily-aggregate': 'Daily totals',
  none: 'No data',
});
const platformLabel = /** @type {Record<string,string>} */ ({
  ios: 'iOS',
  android: 'Android',
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
});

/** @typedef {{aliases?:Record<string,string>,synced?:Record<string,string>,downloading?:number,now?:number,previous?:CombinedDay|null,slots?:import('../shared/core/days.js').HourSlot[],previousSlots?:import('../shared/core/days.js').HourSlot[],sessions?:import('../shared/core/focus-sessions.js').FocusSession[],earlier?:CombinedDay[]}} OverviewExtras */

/** Pie slices, formatted. @param {{name:string,identifier?:string|null,minutes:number}[]} list */
const slicesView = (list) =>
  shareSlices(list).map((s) => ({
    name: s.name,
    identifier: s.identifier,
    slot: s.slot,
    share: Math.round(s.share * 1000) / 1000,
    pct: sharePct(s.share),
    time: formatMinutes(s.minutes),
  }));

/** The time.md-style dashboard for one day and one device filter (`all` or a device key):
 * minutes per clock hour (null = unknown), peak hour, the change against yesterday (by the
 * same hour when the day is today), app shares, insights and the ranked breakdown.
 * @param {CombinedDay} c @param {string} key @param {OverviewExtras} extras @param {string} ownId */
export function dashboardView(c, key, extras, ownId) {
  const slots = extras.slots ?? [];
  const now = extras.now ?? Date.now();
  /** @param {CombinedDay|null|undefined} day @param {import('../shared/core/days.js').HourSlot[]} daySlots */
  const pick = (day, daySlots) => {
    const devices = (day?.devices ?? []).filter(
      (d) => !d.duplicate && (key === 'all' || d.key === key),
    );
    /** @type {(number|null)[]} */
    const hours = Array(24).fill(null);
    for (const d of devices)
      deviceHours(d, daySlots).forEach((m, h) => {
        if (m !== null) hours[h] = (hours[h] ?? 0) + m;
      });
    const minutes = devices.length ? devices.reduce((a, d) => a + d.minutes, 0) : null;
    return { devices, hours, minutes };
  };
  const day = pick(c, slots);
  const before = pick(extras.previous, extras.previousSlots ?? []);
  const lastSlot = slots[slots.length - 1];
  const today = !!lastSlot && now < lastSlot.end;
  const nowHour = new Date(now).getHours();
  /** @param {(number|null)[]} hours */
  const upTo = (hours) => {
    const known = hours.flatMap((m, h) => (h < nowHour && m !== null ? [m] : []));
    return known.length ? known.reduce((a, m) => a + m, 0) : null;
  };
  const change = today
    ? changePct(upTo(day.hours), upTo(before.hours))
    : changePct(day.minutes, before.minutes);
  const one = key === 'all' ? null : c.devices.find((d) => d.key === key);
  const apps =
    key === 'all'
      ? c.apps.map((a) => ({ name: a.name, identifier: a.identifier, minutes: a.minutes }))
      : (one?.apps?.apps ?? []).map((a) => ({
          name: a.name,
          identifier: a.identifier,
          minutes: a.minutes,
        }));
  const categories =
    key === 'all'
      ? c.categories.map((x) => ({ name: x.name, minutes: x.minutes }))
      : (one?.apps?.categories ?? []);
  const hourly = day.hours.map((minutes, hour) => ({ hour, minutes }));
  const peak = peakHour(hourly);
  // Exact sessions exist for this Mac only; they feed the longest session and session lengths.
  const own = key === 'all' || key === ownId;
  const s = own && extras.sessions?.length ? sessionInsights(extras.sessions) : null;
  /** @type {Map<string,number>} */
  const sessionCounts = new Map();
  if (key === ownId) for (const a of s?.byApp ?? []) sessionCounts.set(a.identifier, a.count);
  const max = Math.max(0, ...day.hours.map((m) => m ?? 0));
  const total = day.minutes ?? 0;
  const ranked = apps.filter((a) => a.minutes >= 0.5);
  // Earlier days of the week (not today), for the 7-day average.
  const week = (extras.earlier ?? []).map((d) => pick(d, []).minutes);
  return {
    hours: day.hours.map((m, hour) => ({
      hour,
      minutes: m,
      time: m === null ? null : formatMinutes(m),
      level: m === null || !max ? 0 : Math.round((m / max) * 1000) / 1000,
    })),
    hourMax: formatMinutes(max),
    peak: peak
      ? {
          label: `${hourLabel(peak.hour)}–${hourLabel((peak.hour + 1) % 24)}`,
          time: formatMinutes(peak.minutes),
        }
      : null,
    change,
    changeLabel: today ? `vs yesterday by ${hourLabel(nowHour)}` : 'vs the day before',
    yesterday: before.minutes === null ? null : formatMinutes(before.minutes),
    weekAverage: (() => {
      const known = week.flatMap((m) => (m !== null && m > 0 ? [m] : []));
      return known.length ? formatMinutes(known.reduce((a, m) => a + m, 0) / known.length) : null;
    })(),
    topApp: ranked[0] ? { name: ranked[0].name, time: formatMinutes(ranked[0].minutes) } : null,
    longest:
      s?.longest && s.longest.durationMs >= 60000
        ? { name: s.longest.name, time: formatMinutes(s.longest.durationMs / 60000) }
        : null,
    slices: slicesView(ranked),
    insights: overviewInsights({
      scope: 'day',
      today,
      minutes: day.minutes,
      previousMinutes: before.minutes,
      apps: ranked,
      categories,
      peakHour: peak?.hour ?? null,
      peakHourMinutes: peak?.minutes ?? 0,
      longest: s?.longest ? { name: s.longest.name, minutes: s.longest.durationMs / 60000 } : null,
      lengths: s ? s.lengths.filter((b) => b.count > 0) : [],
    }),
    breakdown: ranked.map((a, i) => ({
      rank: String(i + 1).padStart(2, '0'),
      name: a.name,
      identifier: a.identifier,
      slot: i < 6 ? i : 'other',
      time: formatMinutes(a.minutes),
      pct: total ? `${((a.minutes / total) * 100).toFixed(1)}%` : '—',
      share: total ? Math.round((a.minutes / total) * 1000) / 1000 : 0,
      sessions: key === ownId ? (sessionCounts.get(a.identifier) ?? 0) : null,
    })),
  };
}

/** Bars for a ranked list: each entry's share of the largest one.
 * @template {{minutes:number}} T @param {T[]} list */
const withBars = (list) => {
  const max = Math.max(0, ...list.map((x) => x.minutes));
  return list.map((x) => ({ ...x, bar: max ? Math.round((x.minutes / max) * 1000) / 1000 : 0 }));
};

/** Sync freshness of another device, from its newest file. @param {string|undefined} updatedAt
 * @param {number} now */
export function freshness(updatedAt, now) {
  const h = syncHealth(updatedAt, now);
  return { state: h.state, label: h.label };
}

/** Everything the Overview needs for one day, already formatted.
 * @param {CombinedDay} c @param {string} ownId @param {OverviewExtras} [extras] */
export function overviewView(c, ownId, extras = {}) {
  const aliases = extras.aliases ?? {};
  const now = extras.now ?? Date.now();
  /** Apps the user can name: still only a bundle ID, or already given a name.
   * @param {{identifier:string,name:string}} a */
  const naming = (a) => ({
    identifier: a.identifier,
    unnamed: unnamed(a.identifier, a.name),
    renamable: unnamed(a.identifier, a.name) || !!aliases[a.identifier],
  });
  /** @type {Map<string,{identifier:string,name:string}>} */
  const byName = new Map();
  for (const d of c.devices)
    for (const a of d.apps?.apps ?? []) byName.set(a.name.trim().toLowerCase(), a);
  const day = localDays(c.date, 1)[0];
  const dayStart = Date.parse(day?.start ?? '');
  const hour = (/** @type {number} */ ms) => Math.max(0, Math.min(24, (ms - dayStart) / 3600000));
  const devices = c.devices.map((d) => {
    const pickups = d.apps?.pickups ?? null;
    const sitesMinutes = d.sites?.minutes ?? 0;
    const notes = [granularityLabel[d.granularity] ?? d.granularity];
    if (pickups !== null) notes.push(`${pickups} pickups`);
    if (sitesMinutes) notes.push(`websites ${formatMinutes(sitesMinutes)} inside`);
    return {
      key: d.key,
      label: d.label,
      own: d.key === ownId,
      platform: d.via ? `via ${d.via}` : (platformLabel[d.device.platform] ?? d.device.platform),
      kind: d.device.kind,
      minutes: d.minutes,
      time: formatMinutes(d.minutes),
      note: notes.join(' · '),
      updatedAt: d.updatedAt,
      partial: d.partial,
      exact: d.granularity === 'foreground-session',
      hours:
        d.granularity === 'hourly-aggregate'
          ? (d.apps?.hours ?? []).map((h) => ({ hour: h.hour, minutes: h.minutes }))
          : [],
      sessions: d.sessions.map((s) => ({ from: hour(s.startMs), to: hour(s.endMs) })),
      sites: d.siteSessions.map((s) => ({
        from: hour(s.startMs),
        to: hour(s.endMs),
        name: s.name,
      })),
      sitesTime: sitesMinutes ? formatMinutes(sitesMinutes) : null,
      // Freshness of the device's newest file (not just this day's), for other devices.
      health:
        d.key === ownId || d.via ? null : freshness(extras.synced?.[d.key] ?? d.updatedAt, now),
      // Per-device lists for the Overview's device filter.
      topApps: withBars(
        (d.apps?.apps ?? [])
          .filter((a) => a.minutes >= 0.5)
          .slice(0, 8)
          .map((a) => ({
            name: a.name,
            minutes: a.minutes,
            time: formatMinutes(a.minutes),
            chips: [`${d.label} ${formatMinutes(a.minutes)}`],
            ...naming(a),
          })),
      ),
      topSites: withBars(
        (d.sites?.apps ?? [])
          .filter((a) => a.minutes >= 0.5)
          .slice(0, 8)
          .map((a) => ({
            name: a.name,
            minutes: a.minutes,
            time: formatMinutes(a.minutes),
            chips: [`${d.label} ${formatMinutes(a.minutes)}`],
          })),
      ),
      categories: withBars(
        (d.apps?.categories ?? [])
          .filter((x) => x.minutes >= 0.5)
          .map((x) => ({ name: x.name, minutes: x.minutes, time: formatMinutes(x.minutes) })),
      ),
    };
  });
  /** @param {import('../shared/core/combined.js').CrossTotal[]} list @param {number} [limit] */
  const cross = (list, limit = 8) =>
    withBars(
      list
        .filter((t) => t.minutes >= 0.5)
        .slice(0, limit)
        .map((t) => ({
          name: t.name,
          identifier: t.identifier,
          minutes: t.minutes,
          time: formatMinutes(t.minutes),
          chips: t.perDevice.map((p) => `${p.label} ${formatMinutes(p.minutes)}`),
        })),
    );
  const app = (/** @type {string} */ name) => byName.get(name.trim().toLowerCase());
  return {
    date: c.date,
    combined: formatMinutes(c.combinedMinutes),
    combinedMinutes: c.combinedMinutes,
    deviceCount: c.devices.filter((d) => !d.duplicate).length,
    devices,
    apps: cross(c.apps).map((t) => {
      const a = app(t.name);
      return a ? { ...t, ...naming(a) } : t;
    }),
    sites: cross(c.sites),
    categories: cross(c.categories, 12),
    downloading: extras.downloading ?? 0,
    duplicates: c.duplicates,
    partial: c.partial,
    // One dashboard per device filter, so switching filters needs no new fetch.
    dashboards: Object.fromEntries(
      ['all', ...c.devices.filter((d) => !d.duplicate).map((d) => d.key)].map((key) => [
        key,
        dashboardView(c, key, extras, ownId),
      ]),
    ),
  };
}

/** @param {string} date */
const shortDate = (date) => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** Several days for the Overview's week and month views: stat tiles, a trend per day (stacked
 * by device), top apps and a weekday × hour heatmap. `previous` is the period just before, for
 * the change badge.
 * @param {CombinedDay[]} days @param {CombinedDay[]} previous
 * @param {import('../shared/core/days.js').HourSlot[]} slots Slots for `days`.
 * @param {string} filter `all` or a device key. */
export function periodView(days, previous, slots, filter) {
  const p = periodSummary(days, slots, filter);
  const before = periodSummary(previous, [], filter);
  const change = periodChange(p.totalMinutes, before.totalMinutes);
  const max = Math.max(0, ...p.days.map((d) => d.minutes));
  /** @type {Map<string,string>} */
  const labels = new Map();
  for (const d of days) for (const v of d.devices) if (!v.duplicate) labels.set(v.key, v.label);
  const cells = p.heatmap.flat().filter((/** @type {number|null} */ m) => m !== null);
  const insights = overviewInsights({
    scope: 'period',
    minutes: p.activeDays ? p.totalMinutes : null,
    days: p.activeDays,
    averageMinutes: p.averageMinutes,
    previousMinutes: before.activeDays ? before.totalMinutes : null,
    apps: p.apps,
    peakHour: p.peakHour,
    peakHourMinutes: p.peakHourMinutes,
    // A weekday needs a few occurrences before "Tuesdays are your busiest" means anything.
    weekdays: days.length >= 28 ? p.weekdays : [],
  });
  const hot = Math.max(0, ...cells);
  return {
    from: days[0]?.date ?? '',
    to: days[days.length - 1]?.date ?? '',
    count: days.length,
    total: formatMinutes(p.totalMinutes),
    average: formatMinutes(p.averageMinutes),
    activeDays: p.activeDays,
    peakHour:
      p.peakHour === null ? null : `${hourLabel(p.peakHour)}–${hourLabel((p.peakHour + 1) % 24)}`,
    peakHourTime: formatMinutes(p.peakHourMinutes),
    busiest: p.busiest
      ? {
          date: p.busiest.date,
          label: shortDate(p.busiest.date),
          time: formatMinutes(p.busiest.minutes),
        }
      : null,
    topApp: p.apps[0] ? { name: p.apps[0].name, time: formatMinutes(p.apps[0].minutes) } : null,
    change: change === null ? null : Math.round(change * 100),
    devices: [...labels].map(([key, label]) => ({ key, label })),
    trend: p.days.map((d) => ({
      date: d.date,
      label: shortDate(d.date),
      weekday: new Date(`${d.date}T12:00:00`).getDay(),
      known: d.known,
      time: d.known ? formatMinutes(d.minutes) : 'No data',
      bar: max ? Math.round((d.minutes / max) * 1000) / 1000 : 0,
      parts: d.perDevice
        .filter((x) => x.minutes > 0)
        .map((x) => ({
          key: x.key,
          label: x.label,
          time: formatMinutes(x.minutes),
          share: d.minutes ? Math.round((x.minutes / d.minutes) * 1000) / 1000 : 0,
        })),
    })),
    apps: withBars(
      p.apps
        .filter((a) => a.minutes >= 0.5)
        .slice(0, 8)
        .map((a) => ({
          name: a.name,
          identifier: a.identifier,
          minutes: a.minutes,
          time: formatMinutes(a.minutes),
        })),
    ),
    heatmap: p.heatmap.map((row) =>
      row.map((m) =>
        m === null
          ? null
          : { level: hot ? Math.round((m / hot) * 1000) / 1000 : 0, time: formatMinutes(m) },
      ),
    ),
    heatmapMax: formatMinutes(hot),
    insights,
    slices: slicesView(p.apps),
    weekdays: (() => {
      const top = Math.max(0, ...p.weekdays.map((m) => m ?? 0));
      return p.weekdays.map((m, weekday) => ({
        weekday,
        time: m === null ? null : formatMinutes(m),
        bar: m === null || !top ? 0 : Math.round((m / top) * 1000) / 1000,
      }));
    })(),
  };
}

/** This Mac's exact sessions for one day: a timeline of sessions (newest first), stats, top
 * app → app switches and switches per hour.
 * @param {import('../shared/core/focus-sessions.js').FocusSession[]} sessions
 * @param {Record<string,string>} aliases */
export function sessionsView(sessions, aliases) {
  const named = sessions
    .filter((s) => s.name && s.identifier)
    .map((s) => ({ ...s, name: displayName(s.identifier, s.name, aliases) }));
  const i = sessionInsights(named);
  const longestMs = Math.max(0, ...named.map((s) => s.durationMs));
  /** @param {number} ms */
  const clock = (ms) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  /** @param {number} ms */
  const length = (ms) =>
    ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : formatMinutes(ms / 60000);
  /** @type {Map<string,{identifier:string,name:string,ms:number}>} */
  const apps = new Map();
  for (const s of named) {
    const a = apps.get(s.identifier) ?? { identifier: s.identifier, name: s.name, ms: 0 };
    a.ms += s.durationMs;
    apps.set(s.identifier, a);
  }
  const switchMax = Math.max(0, ...i.switchesByHour);
  const appMax = Math.max(0, ...i.byApp.map((a) => a.totalMs));
  const lengthMax = Math.max(0, ...i.lengths.map((b) => b.count));
  return {
    count: i.count,
    total: length(i.totalMs),
    average: length(i.averageMs),
    apps: i.apps,
    longest: i.longest
      ? { name: i.longest.name, time: length(i.longest.durationMs), at: clock(i.longest.startMs) }
      : null,
    switches: i.switches,
    peakSwitchHour:
      i.peakSwitchHour === null
        ? null
        : {
            label: `${hourLabel(i.peakSwitchHour)}–${hourLabel((i.peakSwitchHour + 1) % 24)}`,
            count: i.switchesByHour[i.peakSwitchHour] ?? 0,
          },
    switchesByHour: i.switchesByHour.map((n, h) => ({
      hour: h,
      count: n,
      bar: switchMax ? Math.round((n / switchMax) * 1000) / 1000 : 0,
    })),
    transitions: i.transitions,
    byApp: i.byApp.map((a) => ({
      identifier: a.identifier,
      name: a.name,
      time: length(a.totalMs),
      count: a.count,
      longest: length(a.longestMs),
      share: i.totalMs ? Math.round((a.totalMs / i.totalMs) * 100) : 0,
      bar: appMax ? Math.round((a.totalMs / appMax) * 1000) / 1000 : 0,
    })),
    lengths: i.lengths.map((b) => ({
      label: b.label,
      count: b.count,
      time: length(b.totalMs),
      bar: lengthMax ? Math.round((b.count / lengthMax) * 1000) / 1000 : 0,
    })),
    appFilters: [...apps.values()]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 15)
      .map((a) => ({ identifier: a.identifier, name: a.name })),
    sessions: named
      .slice()
      .reverse()
      .map((s) => ({
        identifier: s.identifier,
        name: s.name,
        start: clock(s.startMs),
        end: s.endReason === 'open' ? 'now' : clock(s.endMs),
        time: length(s.durationMs),
        bar: longestMs ? Math.round((s.durationMs / longestMs) * 1000) / 1000 : 0,
        open: s.endReason === 'open',
      })),
  };
}

const weekdayLong = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** One app's detail page: the picked day, the period ending on it (7 or 30 days) against the
 * period before, per-device totals, hours and weekdays, and this Mac's exact sessions that day.
 * @param {{days:CombinedDay[],previous:CombinedDay[],slots:import('../shared/core/days.js').HourSlot[],app:{name:string,identifier?:string|null},filter:string,sessions:import('../shared/core/focus-sessions.js').FocusSession[],aliases:Record<string,string>,ownId:string,now?:number}} input */
export function appView(input) {
  const { app, filter } = input;
  const h = appHistory(input.days, input.slots, app, filter);
  const before = appHistory(input.previous, [], app, filter);
  const last = h.days[h.days.length - 1];
  const now = input.now ?? Date.now();
  /** @param {number} ms */
  const clock = (ms) =>
    new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  /** @param {number} ms */
  const length = (ms) =>
    ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : formatMinutes(ms / 60000);
  /** @param {number} part @param {number} whole */
  const pct = (part, whole) => (whole > 0 ? sharePct(part / whole) : '—');
  const named = input.sessions
    .filter((s) => s.name && s.identifier)
    .map((s) => ({ ...s, name: displayName(s.identifier, s.name, input.aliases) }));
  // Exact sessions belong to this Mac; another device's filter has none.
  const s = filter === 'all' || filter === input.ownId ? appSessions(named, app) : null;
  const dayStart = input.slots.filter((x) => x.date === last?.date)[0]?.start ?? 0;
  const at = (/** @type {number} */ ms) => Math.max(0, Math.min(24, (ms - dayStart) / 3600000));
  const maxDay = Math.max(0, ...h.days.map((d) => d.minutes));
  const dayHours = last?.hours ?? Array(24).fill(null);
  const maxHour = Math.max(0, ...dayHours.map((m) => m ?? 0));
  const cells = h.heatmap.flat().filter((/** @type {number|null} */ m) => m !== null);
  const hot = Math.max(0, ...cells);
  const topWeekday = Math.max(0, ...h.weekdays.map((m) => m ?? 0));
  const change = periodChange(h.totalMinutes, before.totalMinutes);
  const devTotal = h.devices.reduce((a, d) => a + d.minutes, 0);
  /** @type {import('../shared/core/overview.js').Insight[]} */
  const insights = [];
  if (h.usedDays)
    insights.push({
      key: 'days',
      icon: 'calendar',
      tone: 'neutral',
      text: `Used on ${h.usedDays} of ${h.days.length} days`,
    });
  if (h.streak > 1)
    insights.push({
      key: 'streak',
      icon: 'flame',
      tone: 'neutral',
      text: `${h.streak}-day streak`,
    });
  if (h.peakHour !== null)
    insights.push({
      key: 'peak',
      icon: 'clock',
      tone: 'neutral',
      text: `Most used ${hourLabel(h.peakHour)}–${hourLabel((h.peakHour + 1) % 24)}`,
    });
  const bestDay = h.weekdays.reduce(
    (/** @type {number} */ best, m, w) => (m !== null && m > (h.weekdays[best] ?? -1) ? w : best),
    0,
  );
  if (input.days.length >= 14 && topWeekday > 0)
    insights.push({
      key: 'weekday',
      icon: 'bars',
      tone: 'neutral',
      text: `Busiest on ${weekdayLong[bestDay]}s`,
    });
  if (change !== null && Math.abs(change) >= 0.05)
    insights.push({
      key: 'change',
      icon: change > 0 ? 'trend-up' : 'trend-down',
      tone: change > 0 ? 'negative' : 'positive',
      text: `${Math.round(Math.abs(change) * 100)}% ${change > 0 ? 'more' : 'less'} than the ${input.previous.length} days before`,
    });
  if (h.devices.length > 1 && h.devices[0])
    insights.push({
      key: 'device',
      icon: 'grid',
      tone: 'neutral',
      text: `${pct(h.devices[0].minutes, devTotal)} on ${h.devices[0].label}`,
    });
  if (s?.longest && s.longest.durationMs >= 60000)
    insights.push({
      key: 'longest',
      icon: 'timer',
      tone: 'neutral',
      text: `Longest stretch ${length(s.longest.durationMs)} at ${clock(s.longest.startMs)}`,
    });
  const lengthMax = Math.max(0, ...(s?.lengths ?? []).map((b) => b.count));
  return {
    name: h.name,
    identifier: h.identifiers[0] ?? app.identifier ?? '',
    identifiers: h.identifiers,
    category: h.category,
    date: last?.date ?? '',
    from: h.days[0]?.date ?? '',
    count: h.days.length,
    today: !!last && input.slots.some((x) => x.date === last.date && now < x.end),
    day: {
      known: !!last?.known,
      time: formatMinutes(last?.minutes ?? 0),
      share: last?.known ? pct(last.minutes, last.dayMinutes) : '—',
      rank: last?.rank ?? null,
      of: last?.dayMinutes ? formatMinutes(last.dayMinutes) : null,
      vsAverage:
        last?.known && h.averageMinutes > 0
          ? Math.round(((last.minutes - h.averageMinutes) / h.averageMinutes) * 100)
          : null,
    },
    total: formatMinutes(h.totalMinutes),
    totalShare: pct(h.totalMinutes, h.screenMinutes),
    average: formatMinutes(h.averageMinutes),
    knownDays: h.knownDays,
    usedDays: h.usedDays,
    change: change === null ? null : Math.round(change * 100),
    streak: h.streak,
    longestStreak: h.longestStreak,
    bestRank: h.bestRank,
    busiest: h.busiest
      ? {
          date: h.busiest.date,
          label: shortDate(h.busiest.date),
          time: formatMinutes(h.busiest.minutes),
        }
      : null,
    peakHour:
      h.peakHour === null ? null : `${hourLabel(h.peakHour)}–${hourLabel((h.peakHour + 1) % 24)}`,
    devices: h.devices.map((d) => ({
      key: d.key,
      label: d.label,
      platform: platformLabel[d.platform] ?? d.platform,
      time: formatMinutes(d.minutes),
      share: devTotal ? Math.round((d.minutes / devTotal) * 1000) / 1000 : 0,
      pct: pct(d.minutes, devTotal),
      days: d.days,
    })),
    filters: [
      ...new Map(
        input.days.flatMap((d) =>
          d.devices.filter((x) => !x.duplicate).map((x) => [x.key, { key: x.key, label: x.label }]),
        ),
      ).values(),
    ],
    trend: h.days.map((d) => ({
      date: d.date,
      label: shortDate(d.date),
      weekday: new Date(`${d.date}T12:00:00`).getDay(),
      known: d.known,
      time: d.known ? formatMinutes(d.minutes) : 'No data',
      share: d.known ? pct(d.minutes, d.dayMinutes) : null,
      bar: maxDay ? Math.round((d.minutes / maxDay) * 1000) / 1000 : 0,
      parts: d.perDevice.map((x) => ({
        key: x.key,
        label: x.label,
        time: formatMinutes(x.minutes),
        share: d.minutes ? Math.round((x.minutes / d.minutes) * 1000) / 1000 : 0,
      })),
    })),
    averageBar: maxDay ? Math.round((h.averageMinutes / maxDay) * 1000) / 1000 : 0,
    hours: dayHours.map((m, hour) => ({
      hour,
      minutes: m,
      time: m === null ? null : formatMinutes(m),
      level: m === null || !maxHour ? 0 : Math.round((m / maxHour) * 1000) / 1000,
    })),
    hourMax: formatMinutes(maxHour),
    heatmap: h.heatmap.map((row) =>
      row.map((m) =>
        m === null
          ? null
          : { level: hot ? Math.round((m / hot) * 1000) / 1000 : 0, time: formatMinutes(m) },
      ),
    ),
    heatmapMax: formatMinutes(hot),
    weekdays: h.weekdays.map((m, weekday) => ({
      weekday,
      time: m === null ? null : formatMinutes(m),
      bar: m === null || !topWeekday ? 0 : Math.round((m / topWeekday) * 1000) / 1000,
    })),
    insights,
    sessions: s
      ? {
          count: s.count,
          total: length(s.totalMs),
          average: s.count ? length(s.averageMs) : '—',
          longest: s.longest
            ? { time: length(s.longest.durationMs), at: clock(s.longest.startMs) }
            : null,
          first: s.firstMs === null ? null : clock(s.firstMs),
          last: s.lastMs === null ? null : clock(s.lastMs),
          track: s.sessions.map((x) => ({
            from: at(x.startMs),
            to: at(x.endMs),
            title: `${clock(x.startMs)} – ${x.endReason === 'open' ? 'now' : clock(x.endMs)} · ${length(x.durationMs)}`,
          })),
          list: s.sessions
            .slice()
            .reverse()
            .map((x) => ({
              start: clock(x.startMs),
              end: x.endReason === 'open' ? 'now' : clock(x.endMs),
              time: length(x.durationMs),
              open: x.endReason === 'open',
              bar: s.longest?.durationMs
                ? Math.round((x.durationMs / s.longest.durationMs) * 1000) / 1000
                : 0,
            })),
          from: s.from,
          to: s.to,
          lengths: s.lengths.map((b) => ({
            label: b.label,
            count: b.count,
            time: length(b.totalMs),
            bar: lengthMax ? Math.round((b.count / lengthMax) * 1000) / 1000 : 0,
          })),
        }
      : null,
  };
}
