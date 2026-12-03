// Fresh desktop test profile for running time: the fictional sample sync folder
// (desktop/scripts/sample-folder.js) with idle detection set to 24 h, because nobody touches the
// keyboard during the run and switching apps by script is not input. Quits Calculator so the test
// sees it open from launch.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertUnlocked } from './mac-session.mjs';

export const profile = '/tmp/screentime-md-e2e/desktop-running-time';

assertUnlocked();
try {
  execFileSync('pkill', ['-x', 'Calculator']);
} catch {
  // not running
}
const desktop = join(process.cwd(), 'desktop');
execFileSync('node', ['scripts/prepare.js'], { cwd: desktop, stdio: 'inherit' });
execFileSync('node', ['scripts/sample-folder.js', profile], { cwd: desktop, stdio: 'inherit' });
const file = join(profile, 'data', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.tracking = { ...settings.tracking, idleMinutes: 1440 };
// A fixed device id: the app instance the runner retires after this script (it booted before the
// reset) then writes to the same day file as the fresh one, not to a second "this Mac".
settings.device = { id: 'e2e-this-mac', name: 'This Mac (e2e)' };
writeFileSync(file, JSON.stringify(settings));
console.log(`profile ready at ${profile} (idle after 24 h)`);
