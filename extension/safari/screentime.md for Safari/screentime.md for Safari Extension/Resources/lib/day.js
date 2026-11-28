/** Local calendar day helpers. Days follow the browser's time zone, like the desktop app.
 * @param {number} ms */
export function dayKey(ms) {
  const d = new Date(ms);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** @param {string} key @returns {number} local midnight that starts the day */
export function dayStart(key) {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** @param {string} key @returns {number} local midnight that ends the day */
export function dayEnd(key) {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
  return new Date(y, m - 1, d + 1).getTime();
}
