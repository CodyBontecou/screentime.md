// Fresh desktop profile with no automations: the fictional sample sync folder
// (desktop/scripts/sample-folder.js) and an export folder inside the profile, with Markdown and
// JSON chosen for Export once. A new automation must start from these settings. PROFILE picks
// another profile folder (desktop-schedule-custom).
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const profile = process.env.PROFILE ?? '/tmp/screentime-md-e2e/desktop-automations';
const desktop = join(process.cwd(), 'desktop');
execFileSync('node', ['scripts/prepare.js'], { cwd: desktop, stdio: 'inherit' });
rmSync(join(profile, 'out'), { recursive: true, force: true });
execFileSync('node', ['scripts/sample-folder.js', profile], { cwd: desktop, stdio: 'inherit' });
const file = join(profile, 'data', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.export = {
  ...settings.export,
  runsHere: true,
  folder: { path: join(profile, 'out'), bookmark: null },
  subfolder: 'Screen Time',
  formats: { md: true, json: true, csv: false },
  automations: [],
  history: [],
};
writeFileSync(file, JSON.stringify(settings));
console.log(`profile ready at ${profile}: no automations`);
