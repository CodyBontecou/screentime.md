// Opens Calculator, then keeps Finder in front with Calculator open behind it for ~45 s. This Mac's
// day file must then give Calculator at least 30 s more running time (`running`) than focus time
// (`sessions`): backgrounded time is running time, never focus time. Only records that start after
// this script began count. Calculator stays open for the UI check; the cleanup script quits it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertUnlocked, frontBundleId } from './mac-session.mjs';

const profile = '/tmp/screentime-md-e2e/desktop-running-time';
const id = 'com.apple.calculator';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const devices = join(profile, 'sync', 'screentime.md', 'devices');
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const started = Date.now();

/** Seconds of Calculator per record type in this Mac's day file, from this run only. */
const seconds = () => {
  // This app's own device id: the instance the runner retired may have left another folder.
  const mine = JSON.parse(readFileSync(join(profile, 'data', 'settings.json'), 'utf8')).device?.id;
  if (!mine) return { sessions: 0, running: 0 };
  const day = JSON.parse(readFileSync(join(devices, mine, `${date}.json`), 'utf8'));
  /** @type {Record<string,number>} */
  const out = { sessions: 0, running: 0 };
  for (const r of day.records)
    if (r.native?.identifier === id && r.type in out && r.native.startMs >= started - 1000)
      out[r.type] += r.native.durationMs / 1000;
  return out;
};

assertUnlocked();
execFileSync('open', ['-a', 'Calculator']);
// Let Calculator finish opening its window, or it can take the front back from Finder.
await sleep(6000);
execFileSync('open', ['-a', 'Finder']);
console.log('Calculator open behind Finder; keeping Finder in front for 45 s');
let refronted = 0;
for (let i = 0; i < 45; i++) {
  await sleep(1000);
  if (frontBundleId() !== 'com.apple.finder') {
    refronted++;
    execFileSync('open', ['-a', 'Finder']);
  }
}
if (refronted) console.log(`Finder brought back to the front ${refronted} time(s)`);
// A switch makes the app write its day file within ~5 s.
execFileSync('open', ['-a', 'Calculator']);
await sleep(1500);
execFileSync('open', ['-a', 'Finder']);
let s = { sessions: 0, running: 0 };
for (let i = 0; i < 40; i++) {
  await sleep(500);
  try {
    s = seconds();
  } catch {
    continue;
  }
  if (s.running >= 45) break;
}
console.log(`Calculator: focused ${s.sessions.toFixed(1)} s, running ${s.running.toFixed(1)} s`);
if (s.running < 45) throw new Error(`Calculator running time ${s.running} s, expected >= 45 s.`);
if (s.running - s.sessions < 30)
  throw new Error(
    `Calculator running time (${s.running} s) is not 30 s above its focus time (${s.sessions} s).`,
  );
