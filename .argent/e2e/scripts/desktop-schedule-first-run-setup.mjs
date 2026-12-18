// Fresh desktop profile whose first scheduled export is due as soon as the app starts: the
// fictional sample sync folder (desktop/scripts/sample-folder.js), an export folder inside the
// profile, and a custom schedule (every 2 days from today at 00:00, 2 days per run, include today)
// that was turned on one minute before today's 00:00 run.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const profile = '/tmp/screentime-md-e2e/desktop-schedule-first-run';

const desktop = join(process.cwd(), 'desktop');
execFileSync('node', ['scripts/prepare.js'], { cwd: desktop, stdio: 'inherit' });
execFileSync('node', ['scripts/sample-folder.js', profile], { cwd: desktop, stdio: 'inherit' });
const file = join(profile, 'data', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
const now = new Date();
const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
settings.export = {
  ...settings.export,
  runsHere: true,
  folder: { path: join(profile, 'out'), bookmark: null },
  subfolder: 'Screen Time',
  formats: { md: true, json: false, csv: false },
  schedule: {
    ...settings.export?.schedule,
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
  },
  state: {
    enabledAt: midnight - 60000,
    handledThrough: midnight - 60000,
    failed: {},
    lastRefreshAt: null,
  },
  history: [],
};
writeFileSync(file, JSON.stringify(settings));
console.log(`profile ready at ${profile}: first run due at ${new Date(midnight).toString()}`);
