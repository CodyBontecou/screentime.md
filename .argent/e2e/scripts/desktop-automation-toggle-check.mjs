// Checks settings.json after "Export automatically" was turned on (WANT=on) or off (WANT=off):
// exactly one automation, made from the Export settings (folder, formats), its schedule on or
// off, and (on) a run state that starts now, so nothing backfills.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const want = process.env.WANT !== 'off';
const profile = '/tmp/screentime-md-e2e/desktop-automation-toggle';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const read = () => JSON.parse(readFileSync(join(profile, 'data', 'settings.json'), 'utf8')).export;
let ex = read();
for (let i = 0; i < 20 && ex.automations?.[0]?.schedule?.enabled !== want; i++) {
  await sleep(250);
  ex = read();
}
const a = ex.automations?.[0];
const problems = [];
if (ex.automations?.length !== 1)
  problems.push(`expected 1 automation, got ${ex.automations?.length}`);
if (a?.schedule?.enabled !== want)
  problems.push(`schedule.enabled ${a?.schedule?.enabled} != ${want}`);
if (a?.folder?.path !== join(profile, 'out')) problems.push(`folder ${a?.folder?.path}`);
if (!a?.formats?.md || !a?.formats?.json || a?.formats?.csv)
  problems.push(`formats ${JSON.stringify(a?.formats)} not copied from Export`);
if (want && !(a?.state?.enabledAt > Date.now() - 120000))
  problems.push(`enabledAt ${a?.state?.enabledAt} doesn't start now`);
if (Object.keys(a?.state?.failed ?? {}).length) problems.push('failed days on a new automation');
if (problems.length) throw new Error(problems.join('\n'));
console.log(`automation ${a.id} ${want ? 'on' : 'off'}, from the Export settings`);
