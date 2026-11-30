// Seeds synthetic QA data for the desktop sync e2e tests (no real usage). Usage:
//   node desktop/.argent/e2e/seed-sync-qa.mjs <qa root>
// Creates (after deleting) <root>/data-a, <root>/data-b, <root>/icloud-empty and
// <root>/icloud/screentime.md sync with a synthetic iPhone: yesterday's file (last synced
// ~30 h ago, so "stale"), today's file only as an iCloud placeholder (still downloading), and
// the phone's settings file naming one app.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Pass the QA root folder.');
const key = (/** @type {Date} */ d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const now = new Date();
const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
const phone = { id: 'iphone-qa-1', name: 'QA iPhone', platform: 'ios', kind: 'phone' };
for (const d of ['data-a', 'data-b', 'icloud-empty', 'icloud'])
  await rm(join(root, d), { recursive: true, force: true });
await rm(join(root, 'notify-b.log'), { force: true });
for (const d of ['data-a', 'data-b', 'icloud-empty'])
  await mkdir(join(root, d), { recursive: true });
// Past first-run setup, so the tests open on the app (they also pass --dev-pro for the Pro gate).
for (const d of ['data-a', 'data-b'])
  await writeFile(join(root, d, 'settings.json'), JSON.stringify({ onboarded: true }));
const sync = join(root, 'icloud', 'screentime.md sync', 'screentime.md');
const dev = join(sync, 'devices', phone.id);
await mkdir(dev, { recursive: true });
await mkdir(join(sync, 'settings'), { recursive: true });
/** @param {number} hour @param {string} id @param {string} name @param {number} minutes */
const app = (hour, id, name, minutes) => {
  const start = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), hour);
  return {
    type: 'applications',
    source: 'native-usage',
    start: start.toISOString(),
    end: new Date(start.getTime() + 3600000).toISOString(),
    native: {
      identifier: id,
      displayName: name,
      durationMs: minutes * 60000,
      granularity: 'hourly-aggregate',
      deviceName: phone.name,
      ownDevice: true,
    },
  };
};
await writeFile(
  join(dev, `${key(yesterday)}.json`),
  JSON.stringify({
    format: 'screentime.md.device-day.v1',
    device: phone,
    date: key(yesterday),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    updatedAt: new Date(now.getTime() - 30 * 3600000).toISOString(),
    partial: false,
    records: [
      app(9, 'com.apple.MobileSMS', 'Messages', 40),
      app(10, 'com.acme.qatool', 'com.acme.qatool', 25),
      app(11, 'com.example.renamed', 'com.example.renamed', 15),
    ],
  }),
);
// Older macOS keeps cloud-only files as `.name.icloud` placeholders.
await writeFile(join(dev, `.${key(now)}.json.icloud`), 'bplist00');
await writeFile(
  join(sync, 'settings', `${phone.id}.json`),
  JSON.stringify({
    format: 'screentime.md.device-settings.v1',
    device: phone.id,
    updatedAt: new Date(now.getTime() - 40 * 3600000).toISOString(),
    aliases: { 'com.example.renamed': 'Phone Named' },
  }),
);
console.log(`seeded ${root}`);
