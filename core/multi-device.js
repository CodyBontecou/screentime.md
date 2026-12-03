import { displayName } from './names.js';
import { dateKey } from './days.js';
import { formatMinutes } from './summary.js';
import { sorted } from './collections.js';

/** Phone-side views over one device or all devices: names applied to records, one shape for
 * "this phone", "one other device" and "all devices", backfill and nudge timing. Pure. */

/** @typedef {import('./summary.js').HourTotal} HourTotal */
/** @typedef {import('./summary.js').SeriesSummary} SeriesSummary */
/** @typedef {import('./combined.js').CombinedDay} CombinedDay */
/** @typedef {{key:string,identifier:string|null,name:string,minutes:number,detail:string,perDevice?:{label:string,minutes:number}[]}} ViewItem */
/** @typedef {{minutes:number|null,pickups:number|null,notifications:number|null,hours:HourTotal[],apps:ViewItem[],sites:ViewItem[],running:ViewItem[],categories:{name:string,minutes:number}[],unallocated:number,devices:{key:string,label:string,minutes:number,duplicate:boolean,updatedAt:string}[]}} UsageView */

/** Give records the names the user chose (aliases win over the OS label). Websites keep their
 * domain. Identifiers never change.
 * @param {import('./record.js').UsageRecord[]} records @param {Record<string,string>} aliases */
export function aliasRecords(records, aliases) {
  if (!Object.keys(aliases).length) return records;
  return records.map((r) => {
    if (r.type === 'websites' || !r.native || typeof r.native !== 'object') return r;
    const n = /** @type {Record<string,unknown>} */ (r.native);
    const id = n.identifier ?? n.packageName;
    if (typeof id !== 'string' || !aliases[id]?.trim()) return r;
    const name = displayName(id, typeof n.displayName === 'string' ? n.displayName : id, aliases);
    return { ...r, native: { ...n, displayName: name } };
  });
}

/** Records about this phone carry `native.ownDevice: true` (docs/sync-and-bridge.md). Android
 * usage is always the phone's own. On iOS the records of this phone's Screen Time name are marked
 * (`ownName`, else resolved by `resolveOwn`); when that is ambiguous nothing is marked.
 * @param {import('./record.js').UsageRecord[]} records @param {string|null} ownModel
 * @param {string|null} [ownName] */
export function markOwn(records, ownModel, ownName = null) {
  const name = ownName ?? resolveOwn(records, ownModel, '').name;
  return records.map((r) => {
    const n = /** @type {Record<string,unknown>} */ (r.native ?? {});
    const own =
      ownModel === null ||
      // Sample data without a model is a single fictional phone.
      (n.fictional === true && !n.deviceModel) ||
      (name !== null ? n.deviceName === name : n.deviceModel === ownModel && !n.deviceName);
    return own ? { ...r, native: { ...n, ownDevice: true } } : r;
  });
}

/** Screen Time can report several devices of one Apple Account, and gives no "this device" flag.
 * The model (iphone/ipad) narrows it down, but two iPhones share a model, so the name decides:
 * the user's choice when it is still reported, else the only name of this model, else ambiguous
 * (the app asks which one it is). Candidates are ordered by time, largest first.
 * @param {import('./record.js').UsageRecord[]} records @param {string|null} ownModel
 * @param {string} chosen the name the user picked ('' = not chosen)
 * @returns {{name:string|null,ambiguous:boolean,candidates:string[]}} */
export function resolveOwn(records, ownModel, chosen) {
  if (ownModel === null) return { name: null, ambiguous: false, candidates: [] };
  /** @type {Map<string,number>} */
  const minutes = new Map();
  for (const r of records) {
    const n = /** @type {Record<string,unknown>} */ (r.native ?? {});
    if (n.deviceModel !== ownModel || typeof n.deviceName !== 'string' || !n.deviceName) continue;
    const d = typeof n.durationMs === 'number' ? n.durationMs : 0;
    minutes.set(n.deviceName, (minutes.get(n.deviceName) ?? 0) + d);
  }
  const candidates = [...minutes.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  if (chosen) return { name: chosen, ambiguous: false, candidates };
  if (candidates.length === 1) return { name: candidates[0] ?? null, ambiguous: false, candidates };
  return { name: null, ambiguous: candidates.length > 1, candidates };
}

/** `running`: apps open while the device was in use, focused or not; never part of `minutes`.
 * @param {SeriesSummary|null|undefined} apps @param {SeriesSummary|null|undefined} sites
 * @param {SeriesSummary|null} [running] @returns {UsageView} */
export function seriesView(apps, sites, running = null) {
  return {
    minutes: apps ? apps.minutes : null,
    pickups: apps?.pickups ?? null,
    notifications: apps?.notifications ?? null,
    hours: apps?.hours ?? [],
    apps: (apps?.apps ?? []).map((a) => ({
      key: a.identifier,
      identifier: a.identifier,
      name: a.name,
      minutes: a.minutes,
      detail: a.category,
    })),
    sites: (sites?.apps ?? []).map((a) => ({
      key: a.identifier,
      identifier: null,
      name: a.identifier,
      minutes: a.minutes,
      detail: a.category,
    })),
    running: (running?.apps ?? []).map((a) => ({
      key: a.identifier,
      identifier: a.identifier,
      name: a.name,
      minutes: a.minutes,
      detail: a.category,
    })),
    categories: apps?.categories ?? [],
    unallocated: apps?.unallocated ?? 0,
    devices: [],
  };
}

/** One view of all devices for a day. Hours add the devices' known minutes (combined device time,
 * like the total); duplicates are never added. @param {CombinedDay} c @returns {UsageView} */
export function combinedView(c) {
  const counted = c.devices.filter((d) => !d.duplicate);
  /** @type {Map<number,{minutes:number|null,apps:Map<string,{identifier:string,name:string,category:string,minutes:number}>}>} */
  const hours = new Map();
  for (const d of counted)
    for (const h of d.apps?.hours ?? []) {
      const cell = hours.get(h.hour) ?? { minutes: null, apps: new Map() };
      if (h.minutes !== null) cell.minutes = (cell.minutes ?? 0) + h.minutes;
      for (const a of h.apps) {
        const e = cell.apps.get(a.name) ?? { ...a, minutes: 0 };
        e.minutes += a.minutes;
        cell.apps.set(a.name, e);
      }
      hours.set(h.hour, cell);
    }
  const order =
    c.devices[0]?.apps?.hours.map((h) => h.hour) ?? [...hours.keys()].sort((a, b) => a - b);
  // Cross-device totals are keyed by name; keep an app's identifier when one device knows it, so
  // an app can still be named from the All devices view.
  /** @type {Map<string,string>} */
  const ids = new Map();
  for (const d of counted)
    for (const a of d.apps?.apps ?? []) if (!ids.has(a.name)) ids.set(a.name, a.identifier);
  /** @param {import('./combined.js').CrossTotal[]} list @param {boolean} apps */
  const items = (list, apps) =>
    list.map((t) => ({
      key: t.name,
      identifier: apps ? t.identifier || (ids.get(t.name) ?? null) : null,
      name: t.name,
      minutes: t.minutes,
      detail: perDeviceText(t.perDevice),
      perDevice: t.perDevice,
    }));
  /** @param {(d:import('./combined.js').DeviceView)=>number|null} pick */
  const sum = (pick) => {
    const v = counted.map(pick).filter((x) => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  };
  return {
    minutes: c.devices.length ? c.combinedMinutes : null,
    pickups: sum((d) => d.apps?.pickups ?? null),
    notifications: sum((d) => d.apps?.notifications ?? null),
    hours: order.map((hour) => {
      const cell = hours.get(hour);
      return {
        hour,
        minutes: cell?.minutes === null || cell === undefined ? null : round(cell.minutes),
        apps: cell
          ? sorted([...cell.apps.values()], (a, b) => b.minutes - a.minutes).map((a) => ({
              ...a,
              minutes: round(a.minutes),
            }))
          : [],
      };
    }),
    apps: items(c.apps, true),
    sites: items(c.sites, false),
    running: items(c.running ?? [], true),
    categories: c.categories.map((x) => ({ name: x.name, minutes: x.minutes })),
    unallocated: counted.reduce((s, d) => s + (d.apps?.unallocated ?? 0), 0),
    devices: c.devices.map((d) => ({
      key: d.key,
      label: d.label,
      minutes: d.minutes,
      duplicate: d.duplicate,
      updatedAt: d.updatedAt,
    })),
  };
}

/** One device out of a combined day. @param {CombinedDay} c @param {string} key */
export function deviceView(c, key) {
  const d = c.devices.find((x) => x.key === key);
  return seriesView(d?.apps ?? null, d?.sites ?? null, d?.running ?? null);
}

const round = (/** @type {number} */ n) => Math.round(n * 10) / 10;

/** Add up a week of views: totals per item name, highest first.
 * @param {UsageView[]} views @param {'apps'|'sites'|'categories'} pick
 * @returns {{key:string,identifier:string|null,name:string,minutes:number,detail:string}[]} */
export function weekItems(views, pick) {
  /** @type {Map<string,{key:string,identifier:string|null,name:string,minutes:number,detail:string,devices:Map<string,number>|null}>} */
  const m = new Map();
  for (const v of views)
    for (const x of v[pick]) {
      const item =
        'key' in x
          ? x
          : { key: x.name, identifier: null, name: x.name, minutes: x.minutes, detail: '' };
      const id = pick === 'categories' ? item.name : item.key;
      const e = m.get(id) ?? {
        ...item,
        minutes: 0,
        detail: pick === 'apps' && !('perDevice' in item && item.perDevice) ? item.detail : '',
        devices: null,
      };
      e.minutes += item.minutes;
      // All-devices rows: add each device's minutes across the week.
      if (pick === 'apps' && 'perDevice' in item && item.perDevice) {
        e.devices ??= new Map();
        for (const p of item.perDevice)
          e.devices.set(p.label, (e.devices.get(p.label) ?? 0) + p.minutes);
      }
      m.set(id, e);
    }
  return sorted([...m.values()], (a, b) => b.minutes - a.minutes).map(({ devices, ...e }) => ({
    ...e,
    minutes: round(e.minutes),
    ...(devices
      ? {
          detail: perDeviceText(
            sorted(
              [...devices].map(([label, minutes]) => ({ label, minutes })),
              (a, b) => b.minutes - a.minutes,
            ),
          ),
        }
      : {}),
  }));
}

/** "iPhone 2h 03m · MacBook 12m" @param {{label:string,minutes:number}[]} list */
function perDeviceText(list) {
  return list.map((p) => `${p.label} ${formatMinutes(p.minutes)}`).join(' · ');
}

/** Daily totals for `weekSummary` from a view. @param {string} date @param {UsageView} v */
export function dayTotal(date, v) {
  return {
    date,
    minutes: v.minutes ?? 0,
    categories: v.categories,
    apps: v.apps.map((a) => ({ name: a.name, minutes: a.minutes })),
  };
}

/** Other devices seen in the sync folder, newest file per device, with freshness.
 * @param {import('./sync.js').DeviceDay[]} files @param {string|null} ownId */
export function seenDevices(files, ownId) {
  /** @type {Map<string,{device:import('./sync.js').DeviceInfo,updatedAt:string,latestDate:string,days:number}>} */
  const m = new Map();
  for (const f of files) {
    if (f.device.id === ownId) continue;
    const e = m.get(f.device.id);
    if (!e) {
      m.set(f.device.id, { device: f.device, updatedAt: f.updatedAt, latestDate: f.date, days: 1 });
      continue;
    }
    e.days++;
    if (f.updatedAt > e.updatedAt) e.updatedAt = f.updatedAt;
    if (f.date > e.latestDate) {
      e.latestDate = f.date;
      e.device = f.device;
    }
  }
  return sorted([...m.values()], (a, b) => a.device.name.localeCompare(b.device.name));
}

/** Backfill: days to try, newest first (today, yesterday, …). @param {string} today @param {number} max */
export function backfillDates(today, max) {
  const [y = 1970, m = 1, d = 1] = today.split('-').map(Number);
  return Array.from({ length: max }, (_, i) => dateKey(new Date(y, m - 1, d - i)));
}

/** Keep going until `limit` consecutive days are empty, after at least one day had data (a phone
 * whose Screen Time keeps only recent days stops early). @param {number[]} counts records per day, newest first
 * @param {number} limit */
export function backfillDone(counts, limit) {
  if (counts.length < limit) return false;
  return counts.slice(-limit).every((n) => n === 0);
}

/** The week a weekly summary is due for: on or after `weekday` at `hour` local time, the key is
 * that day's date; null before then or when already sent.
 * @param {Date} now @param {string} lastSent @param {number} weekday 0=Sunday @param {number} hour */
export function weeklyDue(now, lastSent, weekday = 1, hour = 9) {
  const back = (now.getDay() - weekday + 7) % 7;
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  if (back === 0 && now.getHours() < hour) return null;
  const key = dateKey(day);
  return key === lastSent ? null : key;
}

/** Goal alert keys worth keeping (today and the last few days). @param {string[]} keys @param {string} today */
export function pruneSent(keys, today) {
  const [y = 1970, m = 1, d = 1] = today.split('-').map(Number);
  const cutoff = dateKey(new Date(y, m - 1, d - 3));
  return keys.filter((k) => k.slice(0, 10) >= cutoff).slice(-200);
}

/** What the Home/Lock Screen widget shows. @param {{minutes:number|null,categories:{name:string,minutes:number}[],scope:string,now:Date}} input */
export function widgetProps(input) {
  const top = input.categories.find((c) => c.name !== 'Other' && c.minutes >= 1) ?? null;
  return {
    total: input.minutes === null ? '—' : formatMinutes(input.minutes),
    topCategory: top ? `${top.name} ${formatMinutes(top.minutes)}` : '',
    scope: input.scope,
    updated: `${String(input.now.getHours()).padStart(2, '0')}:${String(input.now.getMinutes()).padStart(2, '0')}`,
  };
}

/** Phones in the sync folder that write no day files (no Screen Time data access), known only from
 * the `about` in their settings file. A reinstalled phone gets a new id and leaves its old file
 * behind, so one entry per name and model is kept: the most recently seen. A device that also has
 * day files is not listed, nor this device (its id, or its name: its own file from before a
 * reinstall). Two view-only phones with the same name and model cannot be told apart and show once.
 * @param {import('./sync.js').DeviceSettings[]} settings @param {Iterable<string>} dayIds
 * @param {{id:string|null,name:string|null}} own */
export function viewOnlyDevices(settings, dayIds, own) {
  const ownName = own.name?.trim().toLowerCase() ?? null;
  const withDays = new Set(dayIds);
  /** @type {Map<string,import('./sync.js').DeviceAbout>} */
  const m = new Map();
  for (const s of settings) {
    const a = s.about;
    if (!a?.viewOnly || a.info.id === own.id || withDays.has(a.info.id)) continue;
    const name = a.info.name.trim().toLowerCase();
    if (name === ownName) continue;
    const key = [name, a.info.platform, a.model].join('\n');
    const e = m.get(key);
    if (!e || a.seenAt > e.seenAt) m.set(key, a);
  }
  return sorted([...m.values()], (a, b) => a.info.name.localeCompare(b.info.name));
}
