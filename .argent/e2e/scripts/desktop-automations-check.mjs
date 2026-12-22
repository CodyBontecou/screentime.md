// Checks settings.json during desktop-automations. WANT:
//   on     one automation, made from the Export once settings (folder, Markdown + JSON), on,
//          with a run state that starts now (nothing backfills)
//   edited its name, weekly repeat and CSV are its own; Export once still has no CSV
//   ran    Run now wrote its days: ok "manual" runs in History tagged with its id, files on disk
//   off    the same automation, switched off
//   gone   no automations; the files it wrote are still there
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const want = process.env.WANT ?? 'on';
const profile = process.env.PROFILE ?? '/tmp/screentime-md-e2e/desktop-automations';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const read = () => JSON.parse(readFileSync(join(profile, 'data', 'settings.json'), 'utf8')).export;
const notes = () => {
  try {
    return readdirSync(join(profile, 'out', 'Screen Time'));
  } catch {
    return [];
  }
};

/** @param {any} ex */
function problems(ex) {
  const out = [];
  const a = ex.automations?.[0];
  if (want === 'gone') {
    if (ex.automations?.length !== 0)
      out.push(`expected no automations, got ${ex.automations?.length}`);
    if (!notes().length) out.push('the files it wrote were removed');
    return out;
  }
  if (ex.automations?.length !== 1)
    out.push(`expected 1 automation, got ${ex.automations?.length}`);
  if (a?.folder?.path !== join(profile, 'out')) out.push(`folder ${a?.folder?.path}`);
  if (want === 'on') {
    if (a?.schedule?.enabled !== true) out.push('not on');
    if (!a?.formats?.md || !a?.formats?.json || a?.formats?.csv)
      out.push(`formats ${JSON.stringify(a?.formats)} not copied from Export once`);
    if (!(a?.state?.enabledAt > Date.now() - 120000)) out.push(`enabledAt ${a?.state?.enabledAt}`);
    if (!(a?.state?.handledThrough > Date.now() - 120000))
      out.push(`handledThrough ${a?.state?.handledThrough}: would backfill`);
    if (Object.keys(a?.state?.failed ?? {}).length) out.push('failed days on a new automation');
  }
  if (want === 'edited') {
    if (a?.name !== 'Weekly backup') out.push(`name ${a?.name}`);
    if (a?.schedule?.repeat !== 'weekly') out.push(`repeat ${a?.schedule?.repeat}`);
    if (!a?.formats?.csv) out.push('CSV not on for the automation');
    if (ex.formats?.csv) out.push('CSV turned on for Export once too');
  }
  if (want === 'ran') {
    const runs = (ex.history ?? []).filter((/** @type {any} */ r) => r.automationId === a?.id);
    if (!runs.length) out.push('no runs tagged with the automation');
    if (runs.some((/** @type {any} */ r) => !r.ok || r.reason !== 'manual'))
      out.push(`runs ${JSON.stringify(runs.map((/** @type {any} */ r) => [r.ok, r.reason]))}`);
    if (!notes().some((f) => f.endsWith('.csv'))) out.push('no CSV written');
  }
  if (want === 'off' && a?.schedule?.enabled !== false) out.push('still on');
  return out;
}

let found = problems(read());
for (let i = 0; i < 40 && found.length; i++) {
  await sleep(250);
  found = problems(read());
}
if (found.length) throw new Error(found.join('\n'));
console.log(`desktop automations: ${want} ok`);
