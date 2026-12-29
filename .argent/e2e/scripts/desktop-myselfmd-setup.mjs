// Fresh desktop profile for the myself.md destination: the fictional sample sync folder
// (desktop/scripts/sample-folder.js), no automations, a fixed fictional device, tracking paused,
// and `own/<date>.json`: four weeks of a fictional Mac's day files (core/sample.js), which the
// app sends instead of this Mac's own (`--myselfmd-days`), so no real usage reaches staging.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const profile = '/tmp/screentime-md-e2e/desktop-myselfmd';
const desktop = join(process.cwd(), 'desktop');
execFileSync('node', ['scripts/prepare.js'], { cwd: desktop, stdio: 'inherit' });
execFileSync('node', ['scripts/sample-folder.js', profile], { cwd: desktop, stdio: 'inherit' });
const { dateKey, localDays } = await import(join(desktop, 'shared/core/days.js'));
const { sampleComputerDay } = await import(join(desktop, 'shared/core/sample.js'));
const device = { id: 'e2e-myself-mac', name: 'Sample Mac (e2e)' };
const file = join(profile, 'data', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.device = device;
settings.tracking = { ...settings.tracking, pausedUntil: Date.now() + 7 * 864e5 };
settings.export = { ...settings.export, runsHere: true, automations: [], history: [] };
writeFileSync(file, JSON.stringify(settings));
const own = join(profile, 'own');
rmSync(own, { recursive: true, force: true });
mkdirSync(own, { recursive: true });
const now = Date.now();
for (const day of localDays(dateKey(new Date(now)), 29)) {
  const value = sampleComputerDay(day, now);
  writeFileSync(
    join(own, `${day.date}.json`),
    JSON.stringify({ ...value, device: { ...value.device, ...device } }),
  );
}
rmSync(join(profile, 'browser.log'), { force: true });
console.log(`profile ready at ${profile}: no automations, 29 fictional own days`);
