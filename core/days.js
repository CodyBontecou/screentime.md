/** @typedef {import('./usage-groups.js').Day} Day */
/** @typedef {{date:string,hour:number,start:number,end:number}} HourSlot */

/** @param {Date} date */
export function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Consecutive days on the runtime's local clock, ending with `last` (YYYY-MM-DD).
 * @param {string} last @param {number} count @returns {Day[]} */
export function localDays(last, count) {
  const [y = 0, m = 1, d = 1] = last.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(y, m - 1, d - (count - 1 - index));
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    return { date: dateKey(start), start: start.toISOString(), end: end.toISOString() };
  });
}

/** Local clock hours; nonexistent DST hours are skipped and repeated hours share a slot.
 * @param {Day[]} days @returns {HourSlot[]} */
export function localHourSlots(days) {
  return days.flatMap((day) => {
    const base = new Date(day.start);
    return Array.from({ length: 24 }, (_, hour) => {
      const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour);
      const end =
        hour === 23
          ? new Date(day.end)
          : new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour + 1);
      return {
        date: day.date,
        hour,
        start: start.getTime(),
        end: end.getTime(),
        real: start.getHours() === hour,
      };
    })
      .filter((s) => s.real && s.end > s.start)
      .map(({ real: _real, ...slot }) => slot);
  });
}
