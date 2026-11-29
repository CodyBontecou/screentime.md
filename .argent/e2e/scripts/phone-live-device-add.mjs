// Writes today's day file for a fictional computer, "QA Live Mac", into the Sample sync folder
// while the app is open: 30 minutes of one fictional app, ending a few minutes ago.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveDevice, sampleSyncFolders } from './sim-sample-sync.mjs';

const now = Date.now();
const d = new Date(now);
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const endMs = Math.max(dayStart + 60000, now - 2 * 60000);
const startMs = Math.max(dayStart, endMs - 30 * 60000);
const day = {
  format: 'screentime.md.device-day.v1',
  device: liveDevice,
  date,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  updatedAt: new Date(now).toISOString(),
  partial: true,
  records: [
    {
      type: 'sessions',
      source: 'desktop-app',
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      native: {
        identifier: 'com.example.qa-live',
        displayName: 'QA Live App',
        startMs,
        endMs,
        durationMs: endMs - startMs,
        granularity: 'foreground-session',
        deviceName: liveDevice.name,
        endReason: 'switch',
      },
    },
  ],
};
for (const { udid, path } of sampleSyncFolders()) {
  const dir = join(path, 'screentime.md', 'devices', liveDevice.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${date}.json`), JSON.stringify(day));
  console.log(`wrote ${liveDevice.id}/${date}.json on ${udid}`);
}
