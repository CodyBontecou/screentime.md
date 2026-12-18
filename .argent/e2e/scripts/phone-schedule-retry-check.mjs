// After tapping the failure notification: yesterday was retried on its own and written, no days
// are failed any more, and History has a successful "retry" entry for yesterday only.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { day, out, read, sleep } from './phone-schedule-state.mjs';

const until = Date.now() + 60000;
while (Date.now() < until && Object.keys(read('schedule-state')?.failed ?? {}).length)
  await sleep(1000);

const problems = [];
const state = read('schedule-state');
if (Object.keys(state?.failed ?? {}).length)
  problems.push(`still failed: ${JSON.stringify(state.failed)}`);
const file = join(out, `${day(-1)}.md`);
if (!existsSync(file) || statSync(file).isDirectory()) problems.push(`no note for ${day(-1)}`);
else if (!readFileSync(file, 'utf8').includes(`date: ${day(-1)}`))
  problems.push(`${day(-1)}.md has no date line`);
const retries = (read('history') ?? []).filter((/** @type {any} */ e) => e.kind === 'retry');
if (retries.length !== 1 || JSON.stringify(retries[0].dates) !== JSON.stringify([day(-1)]))
  problems.push(`expected one retry of ${day(-1)}: ${JSON.stringify(retries)}`);
else if (retries[0].status === 'failed') problems.push(`the retry failed: ${retries[0].message}`);
if (problems.length) throw new Error(problems.join('\n'));
console.log(`retry ok: ${day(-1)}.md written by one retry of that day only`);
