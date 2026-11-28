import { screenTimeAppName } from './screen-time-app-name.js';
import { sorted } from './collections.js';
import { categoryFor } from './categories.js';
import { isAdDomain, siteName } from './names.js';

/** @typedef {{date:string,start:string,end:string}} Day */
/** @typedef {{day:number,start:number,end:number,durationMs:number,identifier:string,name:string,category:string,pickups:number|null,notifications:number|null,conflict:boolean}} UsageRow */
/** @typedef {{source:string,type:string,granularity:string,device:string,rows:UsageRow[]}} UsageGroup */

/** Validated usage intervals grouped by series (source, type, granularity, device).
 * Timing inside aggregate records is never invented. Overlapping snapshots of the same
 * identifier are flagged as conflicts rather than added or arbitrarily preferred.
 * @param {Day[]|undefined} days Undefined keeps every valid interval.
 * @param {import('./record.js').UsageRecord[]} records */
export function usageRecordGroups(days, records) {
  const counts = { duplicates: 0, invalid: 0, outside: 0, crossingDay: 0, ads: 0 };
  const seen = new Set();
  /** @type {Map<string,UsageGroup>} */
  const groups = new Map();
  for (const record of records) {
    const native =
      record.native && typeof record.native === 'object'
        ? /** @type {Record<string,unknown>} */ (record.native)
        : {};
    const start = Date.parse(record.start ?? ''),
      end = Date.parse(record.end ?? '');
    const durationMs = native.durationMs;
    const rawIdentifier = native.identifier ?? native.packageName ?? native.displayName;
    // Sites: one name per site (no www./m.), and ad/tracker hosts are not places anyone visited.
    const identifier =
      record.type === 'websites' && typeof rawIdentifier === 'string'
        ? siteName(rawIdentifier)
        : rawIdentifier;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      typeof durationMs !== 'number' ||
      !Number.isFinite(durationMs) ||
      durationMs < 0 ||
      durationMs > end - start ||
      typeof identifier !== 'string' ||
      !identifier ||
      identifier.length > 512 ||
      record.source.length > 200
    ) {
      counts.invalid++;
      continue;
    }
    if (record.type === 'websites' && isAdDomain(identifier)) {
      counts.ads++;
      continue;
    }
    const day = days
      ? days.findIndex((value) => start >= Date.parse(value.start) && start < Date.parse(value.end))
      : 0;
    if (day < 0) {
      counts.outside++;
      continue;
    }
    if (days && end > Date.parse(days[day]?.end ?? '')) {
      counts.crossingDay++;
      continue;
    }
    const granularity = typeof native.granularity === 'string' ? native.granularity : 'unspecified';
    const device = typeof native.deviceName === 'string' ? native.deviceName : '';
    if (granularity.length > 100 || device.length > 200) {
      counts.invalid++;
      continue;
    }
    const key = JSON.stringify([record.source, record.type, granularity, device]);
    const identity = JSON.stringify([key, identifier, start, end, durationMs]);
    if (seen.has(identity)) {
      counts.duplicates++;
      continue;
    }
    seen.add(identity);
    let group = groups.get(key);
    if (!group) {
      if (groups.size >= 32) throw new Error('At most 32 usage series can be combined.');
      group = { source: record.source, type: record.type, granularity, device, rows: [] };
      groups.set(key, group);
    }
    const name = screenTimeAppName(identifier, native.displayName, record.type);
    group.rows.push({
      day,
      start,
      end,
      durationMs,
      identifier,
      name,
      category: categoryFor({
        identifier,
        name,
        category: typeof native.category === 'string' ? native.category.slice(0, 100) : '',
        type: record.type,
      }),
      pickups: count(native.pickups),
      notifications: count(native.notifications),
      conflict: false,
    });
  }
  for (const group of groups.values()) {
    const ordered = sorted(
      group.rows,
      (a, b) => a.identifier.localeCompare(b.identifier) || a.start - b.start,
    );
    let active = ordered[0];
    for (const row of ordered.slice(1)) {
      if (active && active.identifier === row.identifier && row.start < active.end) {
        active.conflict = true;
        row.conflict = true;
      }
      if (!active || active.identifier !== row.identifier || row.end > active.end) active = row;
    }
  }
  return { counts, groups };
}

/** @param {unknown} value */
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
