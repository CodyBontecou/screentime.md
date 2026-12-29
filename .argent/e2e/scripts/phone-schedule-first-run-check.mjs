// Waits up to 60 s for the phone's first scheduled run (seeded by
// phone-schedule-first-run-setup.mjs), then checks it in the simulator's app container: one
// Markdown note each for the day before yesterday, yesterday and today in
// Documents/Sample exports/Screen Time/, today's 00:00 run marked handled, no failed days, and
// History holding the scheduled runs (the complete days, then today so far).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const bundleId = 'tech.isolated.screentime';
const udid = process.env.ARGENT_DEVICE_ID;
if (!udid) throw new Error('ARGENT_DEVICE_ID is not set');
const data = execFileSync('xcrun', ['simctl', 'get_app_container', udid, bundleId, 'data'], {
  encoding: 'utf8',
}).trim();
const out = join(data, 'Documents', 'Sample exports', 'Screen Time');
const db = join(data, 'Library', 'SQLite', 'screentime-sample.sqlite');
const read = (/** @type {string} */ key) =>
  JSON.parse(
    execFileSync('sqlite3', [db, `SELECT value FROM kv WHERE key='${key}'`], {
      encoding: 'utf8',
    }).trim() || 'null',
  );
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** The seeded schedule's run state: the app migrated it into automation 1 (auto-1). */
const autoState = () => read('automation-states')?.['auto-1'] ?? null;
/** @param {number} offset days from today */
const key = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const days = [key(-2), key(-1), key(0)];
const midnight = new Date(new Date().setHours(0, 0, 0, 0)).getTime();

const until = Date.now() + 60000;
while (Date.now() < until && autoState()?.handledThrough !== midnight) await sleep(1000);

const problems = [];
const missing = days.filter((d) => !existsSync(join(out, `${d}.md`)));
if (missing.length) problems.push(`no note for ${missing.join(', ')} in ${out}`);
const state = autoState();
const migrated = read('settings');
if (
  migrated?.automations?.length !== 1 ||
  migrated.automations[0]?.id !== 'auto-1' ||
  'schedule' in migrated
)
  throw new Error(
    `schedule not migrated to auto-1: ${JSON.stringify(migrated?.automations?.map((/** @type {any} */ a) => a.id))}`,
  );
if (state?.handledThrough !== midnight)
  problems.push(`handledThrough ${state?.handledThrough} != today 00:00 (${midnight})`);
if (Object.keys(state?.failed ?? {}).length)
  problems.push(`failed days ${JSON.stringify(state.failed)}`);
const runs = (read('history') ?? []).filter((/** @type {any} */ e) => e.kind === 'scheduled');
const dates = runs.flatMap((/** @type {any} */ e) => e.dates).sort();
if (JSON.stringify(dates) !== JSON.stringify(days))
  problems.push(`scheduled history covers ${dates} instead of ${days}: ${JSON.stringify(runs)}`);
if (runs.some((/** @type {any} */ e) => e.status === 'failed'))
  problems.push(`a scheduled run failed: ${JSON.stringify(runs)}`);
if (!missing.includes(key(-1))) {
  const note = readFileSync(join(out, `${key(-1)}.md`), 'utf8');
  if (!note.includes(`date: ${key(-1)}`)) problems.push(`yesterday's note has no date line`);
}
if (problems.length) throw new Error(problems.join('\n'));
console.log(
  `phone first run ok: ${days.map((d) => `${d}.md`).join(', ')}; history ${runs.map((/** @type {any} */ e) => `${e.dates.join('+')} ${e.status}`).join(', ')}`,
);
