// Seeds a LOCAL screentime.md Cloud (cloud/ under `wrangler dev`) for desktop-cloud-join. Usage:
//   node desktop/.argent/e2e/seed-cloud-qa.mjs <qa root> [base, default http://127.0.0.1:8797]
// Resets <root>/data-cloud, deletes the QA sync group and creates it again with a synthetic
// iPhone ("QA Cloud iPhone": today's day file and its settings file), sealed like a real phone
// does. The group's key is a fixed test-only key, so the test can join it with its recovery key
// (printed). Synthetic data only; never point this at the real server.
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cloud from '../../shared/core/cloud.js';

const root = process.argv[2];
const base = process.argv[3] ?? 'http://127.0.0.1:8797';
if (!root) throw new Error('Pass the QA root folder.');
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base))
  throw new Error('Seed a local server only.');

const subtle = webcrypto.subtle;
/** @type {import('../../shared/core/cloud.js').CloudCrypto} */
const c = {
  sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
  random: (n) => new Uint8Array(randomBytes(n)),
  seal: async (key, iv, plain, aad) =>
    new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad },
        await subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']),
        plain,
      ),
    ),
  open: async (key, iv, sealed, aad) =>
    new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aad },
        await subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']),
        sealed,
      ),
    ),
  encode: (t) => new TextEncoder().encode(t),
  decode: (b) => new TextDecoder().decode(b),
};

await rm(join(root, 'data-cloud'), { recursive: true, force: true });
await mkdir(join(root, 'data-cloud'), { recursive: true });
// Past first-run setup, so the test opens on the app (it also passes --dev-pro for the Pro gate).
await writeFile(join(root, 'data-cloud', 'settings.json'), JSON.stringify({ onboarded: true }));

const syncKey = await c.sha256(c.encode('screentime.md desktop-cloud-join test key'));
const keys = await cloud.cloudKeys(c, syncKey);
const client = cloud.cloudClient((url, init) => fetch(url, init), base, keys);
// A test proof: only a local server started with ALLOW_DEV_PROOF=1 accepts it.
await client.join({ store: 'dev' });
await client.destroy();
await client.join({ store: 'dev' });

const now = new Date();
const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const phone = { id: 'iphone-cloud-qa', name: 'QA Cloud iPhone', platform: 'ios', kind: 'phone' };
const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0);
const day = {
  format: 'screentime.md.device-day.v1',
  device: phone,
  date,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  updatedAt: now.toISOString(),
  partial: true,
  records: [
    {
      type: 'applications',
      source: 'native-usage',
      start: start.toISOString(),
      end: new Date(start.getTime() + 3600000).toISOString(),
      native: {
        identifier: 'com.apple.MobileSMS',
        displayName: 'Messages',
        durationMs: 20 * 60000,
        granularity: 'hourly-aggregate',
        deviceName: phone.name,
        ownDevice: true,
      },
    },
  ],
};
const settings = {
  format: 'screentime.md.device-settings.v1',
  device: phone.id,
  updatedAt: now.toISOString(),
  aliases: {},
};
for (const [path, value] of [
  [`devices/${phone.id}/${date}.json`, day],
  [`settings/${phone.id}.json`, settings],
]) {
  const sealed = await cloud.sealFile(c, keys, String(path), JSON.stringify(value));
  await client.files.put(sealed.hid, sealed.meta, sealed.body);
}
console.log(`seeded ${root}/data-cloud and the QA group at ${base}`);
console.log(`recovery key: ${await cloud.recoveryKey(c, syncKey)}`);
