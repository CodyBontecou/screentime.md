import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { dateKey, localDays } from '../shared/core/days.js';
import { sampleComputerDay, sampleRecords } from '../shared/core/sample.js';
import { serializeDeviceDay } from '../shared/core/sync.js';

/** A throwaway test profile with fictional devices, for QA of the Overview:
 * `<dir>/sync` holds 30 days of a sample iPhone (hourly totals) and a sample MacBook (exact
 * sessions and websites); `<dir>/data` is a data dir whose settings point at that folder.
 * Start the app with `--data-dir=<dir>/data`. Every number is fictional.
 * `--store` gives the apps, sites and devices store-screenshot names (core/sample.js STORE_NAMES).
 * Usage: node scripts/prepare.js && node scripts/sample-folder.js <dir> [--store] */
const store = process.argv.includes('--store');
const arg = process.argv.slice(2).find((a) => a !== '--store');
if (!arg) {
  console.error('usage: node scripts/sample-folder.js <dir> [--store]');
  process.exit(1);
}
const dir = resolve(arg);
rmSync(dir, { recursive: true, force: true });
const sync = join(dir, 'sync');
const data = join(dir, 'data');
const now = Date.now();
const phone = /** @type {const} */ ({
  id: 'sample-iphone-0001',
  name: store ? 'iPhone' : 'Sample iPhone',
  platform: 'ios',
  kind: 'phone',
});
for (const day of localDays(dateKey(new Date(now)), 30)) {
  const start = Date.parse(day.start),
    end = Date.parse(day.end);
  const phoneDir = join(sync, 'screentime.md', 'devices', phone.id);
  mkdirSync(phoneDir, { recursive: true });
  writeFileSync(
    join(phoneDir, `${day.date}.json`),
    serializeDeviceDay(
      phone,
      day.date,
      'UTC',
      sampleRecords('applications', start, end, now, { store }),
      {
        partial: now < end,
        now: new Date(Math.min(now, end)),
      },
    ),
  );
  const mac = sampleComputerDay(day, now, { store });
  const macDir = join(sync, 'screentime.md', 'devices', mac.device.id);
  mkdirSync(macDir, { recursive: true });
  writeFileSync(join(macDir, `${day.date}.json`), JSON.stringify(mac));
}
mkdirSync(data, { recursive: true });
writeFileSync(
  join(data, 'settings.json'),
  JSON.stringify({ sync: { folder: { path: sync, bookmark: null }, duplicates: 'computer' } }),
);
console.log(`sample profile ready: --data-dir=${data}`);
