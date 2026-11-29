// Fresh desktop test profile: the fictional sample sync folder (desktop/scripts/sample-folder.js)
// with idle detection set to 24 h, because nobody touches the keyboard during the run and switching
// apps by script is not input.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertUnlocked, profile } from './mac-session.mjs';

assertUnlocked();
const desktop = join(process.cwd(), 'desktop');
execFileSync('node', ['scripts/prepare.js'], { cwd: desktop, stdio: 'inherit' });
execFileSync('node', ['scripts/sample-folder.js', profile], { cwd: desktop, stdio: 'inherit' });
const file = join(profile, 'data', 'settings.json');
const settings = JSON.parse(readFileSync(file, 'utf8'));
settings.tracking = { ...settings.tracking, idleMinutes: 1440 };
writeFileSync(file, JSON.stringify(settings));
console.log(`profile ready at ${profile} (idle after 24 h)`);
