// Switches the front app twice, ~20 s apart, and requires this Mac's day file in the sync folder to
// include the new front app within 8 s each time. The once-a-minute write cannot cover both
// switches, so passing proves the write that follows an app switch (desktop/main/index.js).
// Side effect: opens Calculator and Finder; quits Calculator at the end.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assertUnlocked, frontBundleId, profile } from './mac-session.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const devices = join(profile, 'sync', 'screentime.md', 'devices');
const sample = new Set(['sample-iphone-0001', 'sample-macbook-0001']);
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

assertUnlocked();
/** This Mac's day file: in the only device folder the sample profile did not create. The app
 * writes it only once it has a session, so it may not exist before the first switch. */
const dayFile = () => {
  const mine = readdirSync(devices).find((id) => !sample.has(id));
  return mine ? join(devices, mine, `${date}.json`) : null;
};
const mtime = () => {
  const file = dayFile();
  try {
    return file ? statSync(file).mtimeMs : 0;
  } catch {
    return 0;
  }
};
const contains = (text) => {
  const file = dayFile();
  try {
    return file ? readFileSync(file, 'utf8').includes(text) : false;
  } catch {
    return false;
  }
};

try {
  for (const [i, app] of ['Calculator', 'Finder'].entries()) {
    if (i) await sleep(20000);
    const before = mtime();
    const t0 = Date.now();
    execFileSync('open', ['-a', app]);
    let id = null;
    let ok = false;
    while (Date.now() - t0 < 8000) {
      await sleep(250);
      id ??= frontBundleId();
      if (id && mtime() > before && contains(`"identifier":"${id}"`)) {
        ok = true;
        break;
      }
    }
    if (!ok)
      throw new Error(
        `${app} (${id ?? 'not in front'}) was not in this Mac's day file within 8 s of the switch.`,
      );
    console.log(
      `${app}: day file written ${((Date.now() - t0) / 1000).toFixed(1)} s after the switch`,
    );
  }
} finally {
  try {
    execFileSync('pkill', ['-x', 'Calculator']);
  } catch {
    // not running
  }
}
