/** "Today 6:02 AM", "Tomorrow 6:00 AM", "Fri 6:00 AM". @param {number|null} ms */
export function whenLabel(ms) {
  if (ms === null) return '—';
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round(
    (new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000,
  );
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : days === -1
          ? 'Yesterday'
          : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${time}`;
}

/** "Nov 26" or "Nov 20 – 26". @param {string[]} dates */
export function rangeLabel(dates) {
  /** @param {string} x */
  const f = (x) => {
    const [, m = 1, d = 1] = x.split('-').map(Number);
    return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`;
  };
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return '';
  return first === last ? f(first) : `${f(first)} – ${f(last)}`;
}

/** @param {number} minuteOfDay */
export function clock(minuteOfDay) {
  return new Date(2000, 0, 1, Math.floor(minuteOfDay / 60), minuteOfDay % 60).toLocaleTimeString(
    [],
    { hour: 'numeric', minute: '2-digit' },
  );
}
