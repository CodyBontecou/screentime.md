import { usageRecordGroups } from './usage-groups.js';
import { sorted } from './collections.js';

/** @typedef {import('./days.js').Day} Day */
/** @typedef {import('./days.js').HourSlot} HourSlot */
/** @typedef {{identifier:string,name:string,category:string,minutes:number,pickups:number|null,notifications:number|null}} AppTotal */
/** @typedef {{hour:number,minutes:number|null,apps:{identifier:string,name:string,category:string,minutes:number}[]}} HourTotal */
/** @typedef {{device:string,source:string,type:string,granularity:string,minutes:number,pickups:number|null,notifications:number|null,apps:AppTotal[],categories:{name:string,minutes:number}[],hours:HourTotal[],unknownHours:number[],unallocated:number}} SeriesSummary */
/** @typedef {{date:string,series:SeriesSummary[],otherSeries:number,invalid:number}} DaySummary */

const round = (/** @type {number} */ n) => Math.round(n * 10) / 10;
/** @param {(number|null)[]} values */
function total(values) {
  const known = values.filter((v) => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/** Summarize one local day of one record type. Series (devices) are never added together:
 * `main` keeps the series with the most observed time, `each` keeps every series.
 * Hours are filled only from records that fit inside one clock hour; the rest count toward
 * the day total but are reported as unallocated, never spread across hours.
 * @param {Day} day @param {HourSlot[]} slots Slots for this day.
 * @param {import('./record.js').UsageRecord[]} records @param {'main'|'each'} devices
 * @param {string|null} [prefer] Screen Time name of this device: its series ranks first (and is
 *   the one `main` keeps) even when another device on the account has more time.
 * @returns {DaySummary} */
export function daySummary(day, slots, records, devices, prefer = null) {
  const { groups, counts } = usageRecordGroups([day], records);
  const ordered = sorted(
    [...groups.values()].map((g) => ({ ...g, rows: g.rows.filter((r) => !r.conflict) })),
    (a, b) =>
      Number(prefer !== null && b.device === prefer) -
        Number(prefer !== null && a.device === prefer) ||
      b.rows.reduce((s, r) => s + r.durationMs, 0) - a.rows.reduce((s, r) => s + r.durationMs, 0),
  ).filter((g) => g.rows.length);
  const kept = devices === 'each' ? ordered : ordered.slice(0, 1);
  const daySlots = sorted(
    slots.filter((s) => s.date === day.date),
    (a, b) => a.start - b.start,
  );
  const series = kept.map((group) => {
    /** @type {Map<string,AppTotal>} */
    const apps = new Map();
    /** @type {Map<number,Map<string,{identifier:string,name:string,category:string,minutes:number}>>} */
    const hours = new Map();
    let unallocated = 0;
    for (const row of group.rows) {
      const minutes = row.durationMs / 60000;
      const app = apps.get(row.identifier) ?? {
        identifier: row.identifier,
        name: row.name,
        category: row.category,
        minutes: 0,
        pickups: null,
        notifications: null,
      };
      app.minutes += minutes;
      app.pickups = total([app.pickups, row.pickups]);
      app.notifications = total([app.notifications, row.notifications]);
      apps.set(row.identifier, app);
      const slot = daySlots.find((s) => row.start >= s.start && row.end <= s.end);
      if (!slot) {
        unallocated++;
        continue;
      }
      const cell = hours.get(slot.hour) ?? new Map();
      const entry = cell.get(row.identifier) ?? {
        identifier: row.identifier,
        name: row.name,
        category: row.category,
        minutes: 0,
      };
      entry.minutes += minutes;
      cell.set(row.identifier, entry);
      hours.set(slot.hour, cell);
    }
    const appList = sorted([...apps.values()], (a, b) => b.minutes - a.minutes).map((a) => ({
      ...a,
      minutes: round(a.minutes),
    }));
    /** @type {Map<string,number>} */
    const categories = new Map();
    for (const a of appList)
      if (a.category) categories.set(a.category, (categories.get(a.category) ?? 0) + a.minutes);
    const hourList = daySlots.map((slot) => {
      const cell = hours.get(slot.hour);
      return {
        hour: slot.hour,
        minutes: cell ? round([...cell.values()].reduce((s, a) => s + a.minutes, 0)) : null,
        apps: cell
          ? sorted([...cell.values()], (a, b) => b.minutes - a.minutes).map((a) => ({
              ...a,
              minutes: round(a.minutes),
            }))
          : [],
      };
    });
    return {
      device: group.device,
      source: group.source,
      type: group.type,
      granularity: group.granularity,
      minutes: round(appList.reduce((s, a) => s + a.minutes, 0)),
      pickups: total(appList.map((a) => a.pickups)),
      notifications: total(appList.map((a) => a.notifications)),
      apps: appList,
      categories: sorted(
        [...categories].map(([name, minutes]) => ({ name, minutes: round(minutes) })),
        (a, b) => b.minutes - a.minutes,
      ),
      hours: hourList,
      unknownHours: hourList.filter((h) => h.minutes === null).map((h) => h.hour),
      unallocated,
    };
  });
  return {
    date: day.date,
    series,
    otherSeries: ordered.length - kept.length,
    invalid: counts.invalid,
  };
}

/** Minutes as "4h 12m" / "38m". @param {number|null} minutes */
export function formatMinutes(minutes) {
  if (minutes === null) return '—';
  const m = Math.round(minutes);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** "12a", "6p". @param {number} hour */
export function hourLabel(hour) {
  return `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? 'a' : 'p'}`;
}
