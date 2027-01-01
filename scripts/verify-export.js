import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

/** Checks client/exporter.js's all-devices (combined) export against fake I/O: the Include
 * choices must keep websites, pickups, notifications and categories out of what is posted or
 * written. Module hooks replace the client modules that touch the device; exporter.js,
 * combined.js and core/ run for real. */

const g = 'globalThis.__mock';
/** @type {Record<string,string>} */
const mocks = {
  'react-native': `export const Platform = { OS: 'ios' };`,
  'client/usage.js': `export const canReadOwn = async () => true;
export const readRange = async (_s, _e, websites) => ({ apps: ${g}.own.filter((r) => r.type !== 'websites' && r.type !== 'running'), websites: websites ? ${g}.own.filter((r) => r.type === 'websites') : [], running: ${g}.own.filter((r) => r.type === 'running'), warnings: [] });
export const storePhoneName = 'Phone';`,
  'client/devices.js': `export const readOtherDevices = async () => ({ files: ${g}.files, latest: [], seen: [], settings: [], invalid: 0, pending: 0, folderError: '', folder: true });`,
  'client/own.js': `export const ownModel = 'iphone'; export const whoAmI = () => ({ name: 'Phone' });`,
  'client/folder.js': `export const documentsLabel = () => 'Documents'; export const writeFiles = async (_t, files) => { ${g}.written.push(...files); return { written: files, skipped: [], folder: 'Vault' }; };`,
  'client/endpoint.js': `export const postDay = async (_u, body) => void ${g}.posted.push(body);`,
  'client/myselfmd.js': `export class MyselfError extends Error {} export const sendDays = async () => ({ sent: 0 });`,
  'client/store.js': `export const addHistory = () => {}; export const settings = () => ({});`,
  'client/purchases.js': `export const currentEntitlement = async () => ({ pro: true });`,
  'client/names.js': `export const aliases = () => ({});`,
  'client/sync-state.js': `export const syncState = () => ({ deviceId: 'phone-1', deviceName: 'Phone', folderId: 'f', viewOnly: false });`,
  'client/env.js': `export const sampleMode = false; export const storeShots = false;`,
  'client/prefs.js': `export const prefs = () => ({ duplicates: 'both', ownDeviceName: '', exportScope: 'all' });`,
  'client/places.js': `export const notePlaces = async () => null;`,
  'client/device-list.js': `export const deviceChoices = () => [];`,
  'client/platform.js': `export const copy = { thisPhone: 'This phone', localHttp: true, endpointRule: 'rule' };`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in mocks) return { url: `mock:${specifier}`, shortCircuit: true };
    const resolved = next(specifier, context);
    const local = Object.keys(mocks).find((m) => resolved.url.endsWith(`/${m}`));
    return local ? { url: `mock:${local}`, shortCircuit: true } : resolved;
  },
  load(url, context, next) {
    if (!url.startsWith('mock:')) return next(url, context);
    return { format: 'module', source: mocks[url.slice(5)] ?? '', shortCircuit: true };
  },
});

const { localDays } = await import('../core/days.js');
const { record } = await import('../core/record.js');
const { deviceDayFormat } = await import('../core/sync.js');
const date = '2026-11-25';
const day = /** @type {import('../core/days.js').Day} */ (localDays(date, 1)[0]);
const at = Date.parse(day.start) + 9 * 3600000;
const M = 60000;
/** @param {any} type @param {string} id @param {any} [extra] */
const mk = (type, id, extra = {}) =>
  record(type, 'test', {
    identifier: id,
    displayName: id,
    startMs: at,
    endMs: at + 30 * M,
    durationMs: 30 * M,
    granularity: type === 'running' ? 'running-session' : 'foreground-session',
    ...extra,
  });
/** @param {string} id */
const records = (id) => [
  mk('sessions', `App-${id}`, { category: 'Zebracat', pickups: 7, notifications: 9 }),
  mk('websites', `secret-${id}.example`),
  mk('running', `Run-${id}`),
];
const state = {
  own: records('own'),
  files: [
    {
      format: deviceDayFormat,
      device: {
        id: 'mac-1',
        name: 'Mac',
        platform: /** @type {const} */ ('macos'),
        kind: /** @type {const} */ ('computer'),
      },
      date,
      timezone: 'UTC',
      updatedAt: new Date().toISOString(),
      partial: false,
      records: records('mac'),
    },
  ],
  /** @type {string[]} */ posted: [],
  /** @type {{content:string}[]} */ written: [],
};
Object.assign(globalThis, { __mock: state });

const { runExport } = await import('../client/exporter.js');
const include = { apps: true, websites: false, pickups: false, categories: false };
/** @param {any} destination @param {any} formats */
const job = (destination, formats) => ({
  automationId: null,
  name: '',
  scope: /** @type {const} */ ('all'),
  include,
  devices: /** @type {const} */ ('each'),
  formats,
  destination,
  conflict: /** @type {const} */ ('skip'),
});
const endpoint = { kind: 'endpoint', endpoint: 'http://192.168.1.2/in' };
const vault = { kind: 'vault', folderId: 'f', folderName: 'Vault', subfolder: 'ST' };
const clean = /** @param {string} out */ (out) => {
  assert.ok(!/secret-|\.example/.test(out), 'no website domains');
  assert.ok(!/Zebracat|pickups|notifications|categor/i.test(out), 'no pickups or categories');
  assert.ok(/App-own/.test(out) && /App-mac/.test(out), 'apps of every device stay');
};

await runExport([date], 'manual', { job: job(endpoint, { md: false, json: true, csv: false }) });
assert.equal(state.posted.length, 1);
for (const body of state.posted) clean(body);
await runExport([date], 'manual', { job: job(vault, { md: true, json: true, csv: true }) });
assert.equal(state.written.length, 3);
for (const f of state.written) clean(f.content);
console.log('exporter: all-devices export honours Include ok');

// Phone-only exports honour the Include choices too, in every format.
/** @param {any} destination @param {any} formats @param {any} inc */
const phoneJob = (destination, formats, inc) => ({
  ...job(destination, formats),
  scope: /** @type {const} */ ('phone'),
  include: inc,
});
/** @param {string} out @param {boolean} apps */
const phoneClean = (out, apps) => {
  assert.ok(!/Zebracat|pickups|notifications/i.test(out), 'no category, pickups or notifications');
  assert.ok(!/secret-|\.example/.test(out), 'no website domains');
  assert.equal(/App-own/.test(out), apps, 'app names follow Include > Apps');
  assert.ok(!/App-mac|Run-/.test(out), 'phone scope only');
};
for (const inc of [
  { apps: false, websites: false, pickups: false, categories: false },
  { apps: true, websites: false, pickups: false, categories: false },
]) {
  state.posted.length = 0;
  state.written.length = 0;
  await runExport([date], 'manual', {
    job: phoneJob(endpoint, { md: false, json: true, csv: false }, inc),
  });
  assert.equal(state.posted.length, 1);
  for (const body of state.posted) {
    phoneClean(body, inc.apps);
    const s = JSON.parse(body).apps[0];
    assert.equal(s.minutes, 30, 'day minutes unchanged');
    assert.equal(s.hours.find((/** @type {any} */ h) => h.hour === 9).minutes, 30, 'hour minutes');
    if (!inc.apps) assert.ok(s.hours.every((/** @type {any} */ h) => h.apps.length === 0));
  }
  await runExport([date], 'manual', {
    job: phoneJob(vault, { md: true, json: true, csv: true }, inc),
  });
  assert.equal(state.written.length, 3);
  for (const f of state.written) phoneClean(f.content, inc.apps);
}
console.log('exporter: phone-only export honours Include ok');
