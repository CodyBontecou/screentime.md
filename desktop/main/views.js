import { localDays } from '../shared/core/days.js';
import { syncHealth } from '../shared/core/insights.js';
import { displayName, unnamed } from '../shared/core/names.js';
import { periodChange, periodSummary, sessionInsights } from '../shared/core/period.js';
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

/** @typedef {{aliases?:Record<string,string>,synced?:Record<string,string>,downloading?:number,now?:number}} OverviewExtras */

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
