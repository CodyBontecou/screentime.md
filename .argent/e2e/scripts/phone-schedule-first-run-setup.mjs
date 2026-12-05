// Phone first scheduled run: with the app stopped, rewrite its sample database so a custom
// schedule (every 2 days from today at 00:00, 2 days per run, include today) was turned on one
// minute before today's 00:00 run. The next launch's foreground catch-up (src/app/_layout.js →
// client/background.js runDue) must then run it. Clears earlier exports so the check sees only this
// run. Sample builds only (screentime-sample.sqlite); the booted simulator is ARGENT_DEVICE_ID.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const bundleId = 'tech.isolated.screentime';
const udid = process.env.ARGENT_DEVICE_ID;
if (!udid) throw new Error('ARGENT_DEVICE_ID is not set');
const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, bundleId, 'data'], {
  encoding: 'utf8',
}).trim();
try {
  execFileSync('xcrun', ['simctl', 'terminate', udid, bundleId], { stdio: 'ignore' });
} catch {
  // not running
}
const db = join(data, 'Library', 'SQLite', 'screentime-sample.sqlite');
const sql = (/** @type {string} */ q) =>
  execFileSync('sqlite3', [db, q], { encoding: 'utf8' }).trim();
const quote = (/** @type {unknown} */ v) => `'${JSON.stringify(v).replace(/'/g, "''")}'`;

const now = new Date();
const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const settings = JSON.parse(sql("SELECT value FROM kv WHERE key='settings'") || '{}');
if (!settings.onboarded) throw new Error('Onboard first (run onboarding-first-note).');
settings.formats = { md: true, json: false, csv: false };
settings.destination = { ...settings.destination, kind: 'documents' };
settings.schedule = {
  ...settings.schedule,
  enabled: true,
  repeat: 'custom',
  every: 2,
  unit: 'day',
  anchor: today,
  minuteOfDay: 0,
  lookbackDays: 2,
  includeToday: true,
  refreshToday: false,
  retryFailed: true,
  notifyOnFailure: true,
};
const state = {
  enabledAt: midnight - 60000,
  handledThrough: midnight - 60000,
  failed: {},
  lastRefreshAt: null,
};
sql(`INSERT OR REPLACE INTO kv (key, value) VALUES ('settings', ${quote(settings)})`);
sql(`INSERT OR REPLACE INTO kv (key, value) VALUES ('schedule-state', ${quote(state)})`);
sql(`INSERT OR REPLACE INTO kv (key, value) VALUES ('history', '[]')`);
rmSync(join(data, 'Documents', 'Sample exports'), { recursive: true, force: true });
console.log(`seeded ${db}: first run due at ${new Date(midnight).toString()}`);
