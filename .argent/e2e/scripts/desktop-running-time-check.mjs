// Opens Calculator, then brings Finder to the front and leaves Calculator open behind it for ~45 s.
// This Mac's day file must then hold a `running` record for Calculator far longer than its focus
// sessions (`sessions`), and its focus time must stay short: backgrounded time is running time,
// never focus time. Calculator stays open for the UI check; the cleanup script quits it.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertUnlocked } from './mac-session.mjs';

const profile = '/tmp/screentime-md-e2e/desktop-running-time';
const id = 'com.apple.calculator';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const devices = join(profile, 'sync', 'screentime.md', 'devices');
const sample = new Set(['sample-iphone-0001', 'sample-macbook-0001']);
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Seconds of Calculator per record type in this Mac's day file. */
const seconds = () => {
  const mine = readdirSync(devices).find((x) => !sample.has(x));
  if (!mine) return { sessions: 0, running: 0 };
  const day = JSON.parse(readFileSync(join(devices, mine, `${date}.json`), 'utf8'));
  /** @type {Record<string,number>} */
  const out = { sessions: 0, running: 0 };
  for (const r of day.records)
    if (r.native?.identifier === id && r.type in out) out[r.type] += r.native.durationMs / 1000;
  return out;
};

assertUnlocked();
execFileSync('open', ['-a', 'Calculator']);
await sleep(3000);
execFileSync('open', ['-a', 'Finder']);
console.log('Calculator open behind Finder; waiting 45 s');
await sleep(45000);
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
if (s.sessions > 15) throw new Error(`Calculator focus time ${s.sessions} s, expected < 15 s.`);
