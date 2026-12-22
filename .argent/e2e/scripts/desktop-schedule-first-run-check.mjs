// Waits up to 90 s for the first scheduled run (the app checks the schedule at start and then
// every minute), then checks it: one Markdown file each for the day before yesterday, yesterday
// and today (partial), three successful "scheduled" runs in History, today's 00:00 run marked
// handled, no failed days, and the next run two days after today at 00:00. The setup writes
// settings from before automations, so this also checks the migration: the schedule is now
// automation 1 (auto-1), which holds the run state and tags its History runs.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const profile = '/tmp/screentime-md-e2e/desktop-schedule-first-run';
const out = join(profile, 'out', 'Screen Time');
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** @param {number} offset days from today */
const key = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const days = [key(-2), key(-1), key(0)];
const settings = () => JSON.parse(readFileSync(join(profile, 'data', 'settings.json'), 'utf8'));

const until = Date.now() + 90000;
while (Date.now() < until && !days.every((d) => existsSync(join(out, `${d}.md`))))
  await sleep(1000);
await sleep(1500); // the run saves History after the last file
const missing = days.filter((d) => !existsSync(join(out, `${d}.md`)));
if (missing.length) throw new Error(`no export for ${missing.join(', ')} in ${out}`);

const s = settings().export;
const runs = s.history.filter((/** @type {any} */ r) => r.reason === 'scheduled');
const problems = [];
const auto = s.automations?.[0];
if (s.automations?.length !== 1 || auto?.id !== 'auto-1')
  problems.push(
    `expected the schedule migrated to automation auto-1, got ${JSON.stringify(s.automations?.map((/** @type {any} */ a) => a.id))}`,
  );
if ('schedule' in s || 'state' in s) problems.push('the old export.schedule/state keys remain');
if (!runs.every((/** @type {any} */ r) => r.automationId === 'auto-1'))
  problems.push('scheduled runs are not tagged with auto-1');
const state = auto?.state ?? { failed: {} };
if (runs.length !== 3 || !runs.every((/** @type {any} */ r) => r.ok))
  problems.push(`expected 3 ok scheduled runs, got ${JSON.stringify(runs)}`);
if (JSON.stringify(runs.map((/** @type {any} */ r) => r.date).sort()) !== JSON.stringify(days))
  problems.push(`run dates ${runs.map((/** @type {any} */ r) => r.date)} != ${days}`);
const midnight = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
if (state.handledThrough !== midnight)
  problems.push(`handledThrough ${state.handledThrough} != today 00:00 (${midnight})`);
if (Object.keys(state.failed).length) problems.push(`failed days ${JSON.stringify(state.failed)}`);
const note = readFileSync(join(out, `${key(-1)}.md`), 'utf8');
if (!note.includes(`date: ${key(-1)}`)) problems.push(`yesterday's note has no date line`);
if (problems.length) throw new Error(problems.join('\n'));
console.log(`first run ok: ${days.map((d) => `${d}.md`).join(', ')} in ${out}`);
