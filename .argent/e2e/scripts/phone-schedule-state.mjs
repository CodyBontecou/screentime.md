// Shared by the phone schedule checks: the booted simulator's app container (ARGENT_DEVICE_ID),
// its sample database and dates relative to today.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const bundleId = 'tech.isolated.screentime';
const udid = process.env.ARGENT_DEVICE_ID;
if (!udid) throw new Error('ARGENT_DEVICE_ID is not set');
export const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, bundleId, 'data'], {
  encoding: 'utf8',
}).trim();
export const out = join(data, 'Documents', 'Sample exports', 'Screen Time');
const db = join(data, 'Library', 'SQLite', 'screentime-sample.sqlite');

/** A value from the app's key-value table. @param {string} key */
export const read = (key) =>
  JSON.parse(
    execFileSync('sqlite3', [db, `SELECT value FROM kv WHERE key='${key}'`], {
      encoding: 'utf8',
    }).trim() || 'null',
  );
export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** YYYY-MM-DD, `offset` days from today. @param {number} offset */
export const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const midnight = new Date(new Date().setHours(0, 0, 0, 0)).getTime();

/** The seeded schedule's run state. The seed writes settings from before automations, so the app
 * migrates that schedule into automation 1 (auto-1), which takes over its state. */
export const autoState = () => read('automation-states')?.['auto-1'] ?? null;
