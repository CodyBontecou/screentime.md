// After the seeded run with yesterday blocked: only yesterday is marked failed (with the folder
// message), the day before yesterday and today were still written, today's run is handled, and
// History shows yesterday failed next to the days that were done.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { day, midnight, out, read, sleep } from './phone-schedule-state.mjs';

const until = Date.now() + 60000;
while (Date.now() < until && read('schedule-state')?.handledThrough !== midnight) await sleep(1000);

const problems = [];
const state = read('schedule-state');
if (state?.handledThrough !== midnight)
  problems.push(`handledThrough ${state?.handledThrough} != today 00:00 (${midnight})`);
const failed = Object.keys(state?.failed ?? {});
if (JSON.stringify(failed) !== JSON.stringify([day(-1)]))
  problems.push(`failed days ${JSON.stringify(state?.failed)}, expected only ${day(-1)}`);
else if (!/in the way/.test(state.failed[day(-1)]))
  problems.push(`unexpected failure message: ${state.failed[day(-1)]}`);
for (const d of [day(-2), day(0)])
  if (!existsSync(join(out, `${d}.md`)) || statSync(join(out, `${d}.md`)).isDirectory())
    problems.push(`no note for ${d}`);
const history = read('history') ?? [];
const done = history
  .filter((/** @type {any} */ e) => e.status !== 'failed')
  .flatMap((e) => e.dates);
const bad = history.filter((/** @type {any} */ e) => e.status === 'failed').flatMap((e) => e.dates);
if (!done.includes(day(-2)) || !done.includes(day(0)))
  problems.push(`History lacks the written days: ${JSON.stringify(history)}`);
if (!bad.includes(day(-1)) || done.includes(day(-1)))
  problems.push(`History should show ${day(-1)} failed only: ${JSON.stringify(history)}`);
// The batch that was retried day by day must not show up as a failure of the days that worked.
if (bad.includes(day(-2)) || bad.includes(day(0)))
  problems.push(`History lists a written day as failed: ${JSON.stringify(history)}`);
if (problems.length) throw new Error(problems.join('\n'));
console.log(
  `failure ok: ${day(-1)} failed ("${state.failed[day(-1)]}"); ${day(-2)} and ${day(0)} written`,
);
