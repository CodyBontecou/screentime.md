import { sampleRecords } from './sample.js';

/** Demo mode (docs/demo-mode.md): fictional usage from core/sample.js, shown only on screen to a
 * phone that can't read its own Screen Time. Demo records carry `demo: true` so every writer can
 * tell them from real ones (and from sample-build records, which are written to a separate
 * folder) and refuse them. */

/** The banner every screen shows while demo is on. */
export const demoBannerText = 'Demo data, not your usage';

/** Fictional records for a range, marked as demo.
 * @param {import('./record.js').UsageType} type @param {number} start @param {number} end
 * @param {number} now */
export function demoRecords(type, start, end, now) {
  return sampleRecords(type, start, end, now).map((r) => ({
    ...r,
    native: { .../** @type {Record<string,unknown>} */ (r.native), demo: true },
  }));
}

/** @param {import('./record.js').UsageRecord} r */
export function isDemoRecord(r) {
  const n = /** @type {{demo?:unknown}|null} */ (r.native);
  return !!n && typeof n === 'object' && n.demo === true;
}

/** Throw if any record is demo data. Called by everything that writes records out: export,
 * sync folder, screentime.md Cloud.
 * @param {import('./record.js').UsageRecord[]} records @param {string} action e.g. "exported" */
export function assertNoDemo(records, action) {
  if (records.some(isDemoRecord)) throw new Error(`Demo data is never ${action}.`);
}

/** True when serialized records (a sync file's text) contain a demo record.
 * @param {string} text */
export function hasDemoText(text) {
  return /"demo":\s*true/.test(text);
}

/** Throw if serialized records contain demo data. @param {string} text @param {string} action */
export function assertNoDemoText(text, action) {
  if (hasDemoText(text)) throw new Error(`Demo data is never ${action}.`);
}
