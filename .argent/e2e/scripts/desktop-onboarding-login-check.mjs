// Reads the fresh-install profile's settings: setup isn't finished, and "Start at login" is what
// the step before expects. `LOGIN_EXPECT=on` after the user turned it on; off otherwise (the
// default: no login item before consent).
import { readFileSync } from 'node:fs';

const file = '/tmp/screentime-md-e2e/desktop-onboarding-login/data/settings.json';
const want = process.env.LOGIN_EXPECT === 'on';
const deadline = Date.now() + 10000;
for (;;) {
  /** @type {any} */
  let s = null;
  try {
    s = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  if (s && s.onboarded === false && s.tracking?.startAtLogin === want) {
    console.log(`startAtLogin ${want}, onboarded false`);
    break;
  }
  if (Date.now() > deadline) {
    console.error(
      `expected startAtLogin ${want} before setup ends, got`,
      s?.tracking,
      s?.onboarded,
    );
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300));
}
