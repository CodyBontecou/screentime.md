// Shared by the phone schedule tests. With the app stopped, rewrite its sample database so a
// custom schedule (every 2 days from today at 00:00, 2 days per run, include today) was turned on
// one minute before today's 00:00 run. The next launch's foreground catch-up (src/app/_layout.js →
// client/background.js runDue) must then run it. Clears History and earlier exports so checks see
// only this run. Sample builds only (screentime-sample.sqlite); the booted simulator is
// ARGENT_DEVICE_ID.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Seed the due run. `blockYesterday` puts a folder where yesterday's note goes; `retryFailed`
 * (default true) is the schedule's automatic retry.
 * @param {{blockYesterday?:boolean,retryFailed?:boolean}} [options] */
export function seed(options = {}) {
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
  // Settings from before automations: one top-level schedule and its state. The app migrates
  // them into automation 1 (auto-1) on launch (client/store.js).
  delete settings.automations;
  sql("DELETE FROM kv WHERE key='automation-states'");
  settings.formats = { md: true, json: false, csv: false };
  settings.conflict = 'replace'; // 'keep' would write around a folder in the way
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
    retryFailed: options.retryFailed ?? true,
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
  const exports = join(data, 'Documents', 'Sample exports');
  rmSync(exports, { recursive: true, force: true });
  if (options.blockYesterday) {
    // A folder where yesterday's note goes: writing that one file fails, the other days don't.
    const d = new Date(midnight - 12 * 3600000);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    mkdirSync(join(exports, 'Screen Time', `${yesterday}.md`), { recursive: true });
    console.log(`blocked ${yesterday}.md with a folder`);
  }
  console.log(`seeded ${db}: first run due at ${new Date(midnight).toString()}`);
}
