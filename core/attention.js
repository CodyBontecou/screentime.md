import { usageRecordGroups } from './usage-groups.js';
import { sorted } from './collections.js';

/** @typedef {import('./days.js').HourSlot} HourSlot */
/** @typedef {{minutes:number|null,apps:{name:string,minutes:number}[]}} AttentionCell */

/** @param {HourSlot[]} slots */
function slotFinder(slots) {
  const ordered = sorted(slots, (a, b) => a.start - b.start);
  /** @param {number} start @param {number} [end] */
  return (start, end = start) => {
    let lo = 0,
      hi = ordered.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const slot = ordered[mid];
      if (!slot) break;
      if (start < slot.start) hi = mid - 1;
      else if (start >= slot.end) lo = mid + 1;
      else return end <= slot.end ? slot : undefined;
    }
    return undefined;
  };
}

/** Observed attention per local clock hour from one usage series. Series are never summed:
 * the series with the most observed duration is chosen and named. Records that cross an
 * hour boundary are counted as unallocated, never prorated.
 * @param {import('./days.js').Day[]} days @param {import('./record.js').UsageRecord[]} records
 * @param {HourSlot[]} slots */
export function attentionHours(days, records, slots) {
  const { groups, counts } = usageRecordGroups(days, records);
  const candidates = [...groups.values()].map((g) =>
    Object.assign({}, g, { rows: g.rows.filter((r) => !r.conflict) }),
  );
  const chosen = sorted(
    candidates,
    (a, b) =>
      b.rows.reduce((s, r) => s + r.durationMs, 0) - a.rows.reduce((s, r) => s + r.durationMs, 0),
  )[0];
  /** @type {Map<string,{minutes:number,apps:Map<string,{name:string,minutes:number}>}>} */
  const cells = new Map();
  let unallocated = 0;
  const findSlot = slotFinder(slots);
  for (const row of chosen?.rows ?? []) {
    const slot = findSlot(row.start, row.end);
    if (!slot) {
      unallocated++;
      continue;
    }
    const key = `${slot.date}:${slot.hour}`;
    const cell = cells.get(key) ?? { minutes: 0, apps: new Map() };
    cell.minutes += row.durationMs / 60000;
    const app = cell.apps.get(row.identifier) ?? { name: row.name, minutes: 0 };
    app.minutes += row.durationMs / 60000;
    cell.apps.set(row.identifier, app);
    cells.set(key, cell);
  }
  /** @type {Set<string>} */
  const observedDates = new Set();
  for (const row of chosen?.rows ?? []) {
    const day = days[row.day];
    if (day) observedDates.add(day.date);
  }
  return {
    series: chosen
      ? {
          source: chosen.source,
          type: chosen.type,
          granularity: chosen.granularity,
          device: chosen.device,
        }
      : null,
    otherSeries: Math.max(0, candidates.length - 1),
    observedDates,
    unallocated,
    counts,
    /** @param {string} date @param {number} hour @returns {AttentionCell} */
    cell(date, hour) {
      const cell = cells.get(`${date}:${hour}`);
      if (!cell) return { minutes: null, apps: [] };
      return {
        minutes: Math.round(cell.minutes * 10) / 10,
        apps: sorted([...cell.apps.values()], (a, b) => b.minutes - a.minutes)
          .slice(0, 3)
          .map((a) => ({ name: a.name, minutes: Math.round(a.minutes) })),
      };
    },
  };
}
