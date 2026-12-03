import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { dateKey, localDays } from '../../../core/days.js';
import { sampleRecords } from '../../../core/sample.js';
import { serializeDeviceDay } from '../../../core/sync.js';

/** Plants a fictional device ("QA throwaway device") with day files for yesterday and today in a
 * sync folder, so device-list tests can delete its files without touching real data. Each run gets a
 * new id (qa-throwaway-<time>): a deleted device's id stays hidden until the next day, so reusing one
 * would hide the new copy. Tests find it by name. Every number is fictional (core/sample.js).
 * Usage: node .argent/e2e/scripts/qa-throwaway-device.mjs <sync folder> */
const arg = process.argv[2];
if (!arg) {
  console.error('usage: node qa-throwaway-device.mjs <sync folder>');
  process.exit(1);
}
const device = /** @type {const} */ ({
  id: `qa-throwaway-${Date.now().toString(36)}`,
  name: 'QA throwaway device',
  platform: 'ios',
  kind: 'phone',
});
const now = Date.now();
const dir = join(resolve(arg), 'screentime.md', 'devices', device.id);
mkdirSync(dir, { recursive: true });
for (const day of localDays(dateKey(new Date(now)), 2)) {
  const start = Date.parse(day.start),
    end = Date.parse(day.end);
  writeFileSync(
    join(dir, `${day.date}.json`),
    serializeDeviceDay(device, day.date, 'UTC', sampleRecords('applications', start, end, now), {
      partial: now < end,
      now: new Date(Math.min(now, end)),
    }),
  );
}
console.log(`planted ${device.id} in ${dir}`);
