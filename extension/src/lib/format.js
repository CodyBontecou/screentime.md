/** "1h 05m", "38m", "<1m".
 * @param {number} ms */
export function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (ms > 0 && minutes === 0) return '<1m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
