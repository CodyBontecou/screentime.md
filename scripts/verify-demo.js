import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  demoBannerText,
  demoRecords,
  assertNoDemo,
  hasDemoText,
  isDemoRecord,
} from '../core/demo.js';
import { sampleRecords } from '../core/sample.js';
import { sealFile } from '../core/cloud.js';
import { serializeDeviceDay } from '../core/sync.js';
import { widgetProps } from '../core/multi-device.js';

/** Demo mode (docs/demo-mode.md): demo records are fictional, marked, and refused by every writer:
 * the export writer, the sync folder, screentime.md Cloud and the widget. */

const now = Date.parse('2026-12-04T15:00:00');
const start = Date.parse('2026-12-04T00:00:00');
const device = {
  id: 'phone-1',
  name: 'iPhone',
  platform: /** @type {const} */ ('ios'),
  kind: /** @type {const} */ ('phone'),
};
const options = { partial: true, now: new Date(now) };

// The generator is core/sample.js's: same fictional names, same minutes, plus the demo mark.
const demo = demoRecords('applications', start, now, now);
const plain = sampleRecords('applications', start, now, now);
assert.ok(demo.length > 0);
assert.equal(demo.length, plain.length);
assert.ok(demo.every(isDemoRecord));
assert.ok(demo.every((r) => /** @type {any} */ (r.native).fictional === true));
assert.ok(
  plain.every((r) => !isDemoRecord(r)),
  'sample-build records are not demo records',
);
assert.ok(
  demo.every(
    (r, i) =>
      /** @type {any} */ (r.native).identifier === /** @type {any} */ (plain[i]?.native).identifier,
  ),
);
assert.ok(demoRecords('websites', start, now, now).every(isDemoRecord));
assert.equal(demoBannerText, 'Demo data, not your usage');

// The export writer: a note built from demo records is refused.
assert.throws(() => assertNoDemo(demo, 'exported'), /Demo data is never exported/);
assert.doesNotThrow(() => assertNoDemo(plain, 'exported'));
assert.doesNotThrow(() => assertNoDemo([], 'exported'));

// The sync writer: no demo record is serialized into a device day file, alone or among real ones.
assert.throws(
  () => serializeDeviceDay(device, '2026-12-04', 'UTC', demo, options),
  /Demo data is never written to the sync folder/,
);
assert.throws(
  () => serializeDeviceDay(device, '2026-12-04', 'UTC', [...plain, ...demo.slice(0, 1)], options),
  /Demo data is never/,
);
const written = serializeDeviceDay(device, '2026-12-04', 'UTC', plain, options);
assert.ok(!hasDemoText(written));

// screentime.md Cloud: the upload seals file text; demo text is refused before any key is used.
const noCrypto = /** @type {any} */ (null);
await assert.rejects(
  sealFile(
    noCrypto,
    noCrypto,
    'devices/phone-1/2026-12-04.json',
    JSON.stringify({ records: demo }),
  ),
  /Demo data is never uploaded to screentime.md Cloud/,
);
assert.ok(hasDemoText(JSON.stringify({ records: demo })));
assert.ok(
  !hasDemoText(JSON.stringify({ aliases: { x: '{"demo":true}' } })),
  'text that merely mentions demo inside a string is not a demo record',
);

// The widget takes numbers only; the app skips the widget while demo is on (checked below).
assert.deepEqual(
  Object.keys(widgetProps({ minutes: 5, categories: [], scope: 'x', now: new Date(now) })).sort(),
  ['scope', 'topCategory', 'total', 'updated'],
);

// Structure: demo records are made only by client/demo.js and read only by the views' hook; the
// real read path, the writers and the widget never see them.
/** @param {string} dir @returns {string[]} */
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(`${dir}/${e.name}`)
      : e.name.endsWith('.js')
        ? [`${dir}/${e.name}`]
        : [],
  );
const source = (/** @type {string} */ f) => readFileSync(f, 'utf8');
const users = [...files('client'), ...files('src')].filter((f) =>
  /loadDemoDays|demoRecords/.test(source(f)),
);
assert.deepEqual(users.sort(), ['client/demo.js', 'src/ui/hooks.js']);
for (const f of [
  'client/usage.js',
  'client/data.js',
  'client/exporter.js',
  'client/sync.js',
  'client/cloud.js',
  'client/nudges.js',
  'client/combined.js',
])
  assert.ok(
    !/demoOn|loadDemoDays|demoRecords/.test(source(f).replace(/assertNoDemo/g, '')),
    `${f} reads demo`,
  );
assert.match(source('client/exporter.js'), /assertNoDemo\(/);
assert.match(source('client/sync.js'), /assertNoDemo\(/);
assert.match(source('client/widget.js'), /demoOn\(\)/);
// Purchases and the entitlement do not know about demo.
for (const f of ['client/purchases.js', 'client/store.js'])
  assert.ok(!/demo/i.test(source(f)), `${f} mentions demo`);

console.log('demo: isolation ok');
