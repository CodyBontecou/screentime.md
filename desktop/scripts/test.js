import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { settingsChange } from '../main/actions.js';
import { Bridge, hashToken } from '../main/bridge.js';
import { DeviceFiles, folderHealth } from '../main/devices.js';
import { dayEntries, Downloads, fileState, isDataless, placeholderTarget } from '../main/icloud.js';
import { mergedAliases, renamed, withAliases } from '../main/names.js';
import { goalAlerts, summaryDates, weekOf, weeklyDue } from '../main/nudges.js';
import { extensionLinks, icloudChoice, legalLinks } from '../main/setup.js';
import { Exporter, exportFiles } from '../main/exporter.js';
import { MyselfDesktop } from '../main/myselfmd.js';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { clipToActive, parseSiteSession } from '../main/sites.js';
import {
  defaultDesktopSettings,
  mergeKnown,
  migrateSettings,
  SettingsStore,
} from '../main/store.js';
import { Tracker } from '../main/tracker.js';
import { appView, dashboardView, overviewView, periodView, sessionsView } from '../main/views.js';
import { Icons } from '../main/icons.js';
import { dockVisible, loginItemChange, openedAtLogin } from '../main/login.js';
import { afterTransactions, parseReceipt, recheck } from '../main/entitlement.js';
import { freeEntitlement, graceMs, productIds } from '../shared/core/plans.js';
import { localDays, localHourSlots, dateKey } from '../shared/core/days.js';
import { defaultSchedule, legacyAutomationId } from '../shared/core/settings.js';
import {
  parseDeviceSettings,
  serializeDeviceDay,
  serializeDeviceSettings,
} from '../shared/core/sync.js';

const M = 60000,
  H = 60 * M;
const tmp = await mkdtemp(join(tmpdir(), 'screentime-desktop-'));
let failures = 0;
/** @param {string} name @param {()=>Promise<void>|void} fn */
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}`);
    console.log(error);
  }
}

await test('settings merge keeps known keys and types', () => {
  const d = defaultDesktopSettings('mac-1', 'Mac');
  const merged = mergeKnown(d, {
    device: { id: 'mac-2', name: 7, extra: true },
    tracking: { idleMinutes: 5, excludedApps: 'nope' },
    export: { history: [{ date: '2026-01-01' }], folder: { path: '/x', bookmark: null } },
    unknown: 1,
  });
  assert.equal(merged.device.id, 'mac-2');
  assert.equal(merged.device.name, 'Mac', 'wrong type falls back');
  assert.equal(/** @type {any} */ (merged.device).extra, undefined);
  assert.equal(merged.tracking.idleMinutes, 5);
  assert.deepEqual(merged.tracking.excludedApps, []);
  assert.equal(merged.export.history.length, 1);
  assert.equal(merged.export.folder?.path, '/x');
  assert.equal(/** @type {any} */ (merged).unknown, undefined);
});

await test('settings actions are validated', () => {
  const s = defaultDesktopSettings('mac-1', 'Mac');
  settingsChange({ type: 'idle', minutes: 5 })(s);
  assert.equal(s.tracking.idleMinutes, 5);
  assert.throws(() => settingsChange({ type: 'idle', minutes: 3 }));
  assert.throws(() => settingsChange({ type: 'nope' }));
  assert.throws(() => settingsChange({ type: 'excludeDomain', domain: 'not a domain!' }));
  settingsChange({ type: 'excludeDomain', domain: 'https://www.Bank.example/login' })(s);
  assert.deepEqual(s.tracking.excludedDomains, ['bank.example']);
  settingsChange({ type: 'schedule', patch: { enabled: true, minuteOfDay: 420 } })(s);
  // Without an id the first automation; made from the Export settings when there is none.
  assert.equal(s.export.automations.length, 1);
  const first = /** @type {import('../main/automations.js').DesktopAutomation} */ (
    s.export.automations[0]
  );
  const sch = first.schedule;
  assert.equal(sch.enabled, true);
  assert.ok(first.state.enabledAt, 'turning the schedule on starts it from now');
  assert.throws(() =>
    settingsChange({ type: 'schedule', id: 'missing', patch: { enabled: true } })(s),
  );
  assert.throws(() => settingsChange({ type: 'schedule', id: 'Bad Id!', patch: {} }));
  assert.throws(() => settingsChange({ type: 'schedule', patch: { minuteOfDay: 2000 } }));
  settingsChange({ type: 'schedule', patch: { repeat: 'custom', every: 3, unit: 'week' } })(s);
  assert.equal(sch.every, 3);
  assert.match(sch.anchor ?? '', /^\d{4}-\d{2}-\d{2}$/, 'custom starts today');
  settingsChange({
    type: 'schedule',
    patch: { lookbackDays: 10, includeToday: true, refreshMinutes: 30, anchor: '2026-03-02' },
  })(s);
  assert.deepEqual([sch.lookbackDays, sch.refreshMinutes, sch.anchor], [10, 30, '2026-03-02']);
  settingsChange({ type: 'schedule', patch: { lookbackDays: null } })(s);
  assert.equal(sch.lookbackDays, null, 'null matches the schedule');
  assert.equal(s.export.automations.length, 1, 'later changes edit the same automation');
  for (const patch of [
    { every: 0 },
    { unit: 'year' },
    { anchor: 'soon' },
    { lookbackDays: 40 },
    { refreshMinutes: 7 },
  ])
    assert.throws(() => settingsChange({ type: 'schedule', patch }), JSON.stringify(patch));
  assert.throws(() => settingsChange({ type: 'exportFormat', format: 'exe', on: true }));
  assert.equal(s.tracking.menuBar, true, 'the menu bar item is on by default');
  settingsChange({ type: 'menuBar', on: false })(s);
  assert.equal(s.tracking.menuBar, false);
  assert.throws(() => settingsChange({ type: 'menuBar', on: 'no' }));
});

await test('automations: new, own export settings, name, remove', () => {
  const s = defaultDesktopSettings('mac-1', 'Mac');
  s.export.folder = { path: '/notes', bookmark: null };
  s.export.formats = { md: true, json: true, csv: false };
  const before = Date.now();
  settingsChange({ type: 'automationNew' })(s);
  settingsChange({ type: 'automationNew' })(s);
  assert.equal(s.export.automations.length, 2);
  const [a, b] = /** @type {import('../main/automations.js').DesktopAutomation[]} */ (
    s.export.automations
  );
  if (!a || !b) throw new Error('missing automations');
  assert.notEqual(a.id, b.id);
  assert.equal(a.folder?.path, '/notes', 'starts from Export once');
  assert.deepEqual(a.formats, { md: true, json: true, csv: false });
  assert.equal(a.schedule.enabled, true);
  assert.ok(
    (a.state.enabledAt ?? 0) >= before && (a.state.handledThrough ?? 0) >= before,
    'a new automation starts now and never backfills',
  );
  // Export settings by id change only that automation; without one, Export once.
  settingsChange({ type: 'exportFormat', format: 'csv', on: true, id: a.id })(s);
  settingsChange({ type: 'exportConflict', mode: 'skip', id: a.id })(s);
  settingsChange({ type: 'exportSubfolder', name: 'Daily', id: a.id })(s);
  settingsChange({ type: 'exportLayout', layout: 'split', id: a.id })(s);
  settingsChange({ type: 'exportDevices', devices: ['mac-1'], id: a.id })(s);
  assert.deepEqual(
    [a.formats.csv, a.conflict, a.subfolder, a.layout, a.devices],
    [true, 'skip', 'Daily', 'split', ['mac-1']],
  );
  assert.deepEqual(
    [b.formats.csv, b.conflict, b.layout, s.export.formats.csv, s.export.conflict],
    [false, 'replace', 'combined', false, 'replace'],
  );
  settingsChange({ type: 'exportFormat', format: 'csv', on: true })(s);
  assert.equal(s.export.formats.csv, true);
  settingsChange({ type: 'schedule', id: b.id, patch: { repeat: 'weekly', weekday: 1 } })(s);
  assert.deepEqual([a.schedule.repeat, b.schedule.repeat], ['daily', 'weekly']);
  settingsChange({ type: 'automationName', id: a.id, name: '  Weekly backup ' })(s);
  assert.equal(a.name, 'Weekly backup');
  settingsChange({ type: 'automationName', id: a.id, name: '' })(s);
  assert.equal(a.name, '', 'empty: named after its schedule');
  assert.throws(() => settingsChange({ type: 'automationName', name: 'x' }));
  assert.throws(() =>
    settingsChange({ type: 'exportFormat', format: 'md', on: true, id: 'gone' })(s),
  );
  settingsChange({ type: 'automationRemove', id: a.id })(s);
  assert.deepEqual(
    s.export.automations.map((x) => x.id),
    [b.id],
  );
  assert.throws(() => settingsChange({ type: 'automationRemove' }));
  for (let i = s.export.automations.length; i < 10; i++)
    settingsChange({ type: 'automationNew' })(s);
  assert.throws(() => settingsChange({ type: 'automationNew' })(s), /up to 10/);
});

await test('first-run setup: new installs see it, existing settings skip it', async () => {
  assert.equal(defaultDesktopSettings('m', 'M').onboarded, false);
  assert.deepEqual(migrateSettings({ tracking: {} }), { tracking: {}, onboarded: true });
  assert.deepEqual(migrateSettings({ onboarded: false }), { onboarded: false });
  // A settings file written before setup existed: that person already uses the app.
  const old = join(tmp, 'onboard-old');
  await mkdir(old, { recursive: true });
  await writeFile(join(old, 'settings.json'), JSON.stringify({ tracking: { idleMinutes: 5 } }));
  const upgraded = await new SettingsStore(old, defaultDesktopSettings('m', 'M')).load();
  assert.equal(upgraded.onboarded, true);
  assert.equal(upgraded.tracking.idleMinutes, 5);
  // No settings file: a new install goes through setup, and finishing it is saved.
  const fresh = new SettingsStore(join(tmp, 'onboard-new'), defaultDesktopSettings('m', 'M'));
  assert.equal((await fresh.load()).onboarded, false);
  await fresh.update(() => {}); // the first launch persists the device id
  assert.equal(
    (await new SettingsStore(join(tmp, 'onboard-new'), defaultDesktopSettings('m', 'M')).load())
      .onboarded,
    false,
    'a file written during setup is not mistaken for an old install',
  );
  await fresh.update(settingsChange({ type: 'onboarded', on: true }));
  assert.equal(
    (await new SettingsStore(join(tmp, 'onboard-new'), defaultDesktopSettings('m', 'M')).load())
      .onboarded,
    true,
  );
  assert.throws(() => settingsChange({ type: 'onboarded', on: 'yes' }));
  for (const url of [...Object.values(extensionLinks), ...Object.values(legalLinks)])
    assert.match(url, /^https:\/\/[a-z0-9.-]+\//);
});

await test('login item: never registered before setup, only after the user turns it on', async () => {
  const d = defaultDesktopSettings('m', 'M');
  assert.equal(d.tracking.startAtLogin, false, 'off until the user turns it on');
  // First launch: nothing to register, so macOS shows no "login item added" notice.
  assert.equal(loginItemChange(d, false), null);
  // Turned on during setup: still waits until setup is done.
  const during = structuredClone(d);
  settingsChange({ type: 'startAtLogin', on: true })(during);
  assert.equal(loginItemChange(during, false), null);
  settingsChange({ type: 'onboarded', on: true })(during);
  assert.equal(loginItemChange(during, false), true);
  assert.equal(loginItemChange(during, true), null, 'registered once, not on every launch');
  // Finished setup with it off: never registered; turning it off later unregisters.
  const off = { ...d, onboarded: true };
  assert.equal(loginItemChange(off, false), null);
  assert.equal(loginItemChange(off, true), false);
  // A new install's saved settings keep it off; an older install's choice is kept.
  const store = new SettingsStore(join(tmp, 'login-new'), defaultDesktopSettings('m', 'M'));
  assert.equal((await store.load()).tracking.startAtLogin, false);
  const old = join(tmp, 'login-old');
  await mkdir(old, { recursive: true });
  await writeFile(join(old, 'settings.json'), JSON.stringify({ tracking: { startAtLogin: true } }));
  const kept = await new SettingsStore(old, defaultDesktopSettings('m', 'M')).load();
  assert.equal(loginItemChange(kept, true), null);
});

await test('quiet start: only when macOS opened the app at login', () => {
  const enabled = { wasOpenedAtLogin: false, status: 'enabled', openAtLogin: true };
  assert.equal(openedAtLogin({ ...enabled, wasOpenedAtLogin: true }, null), true);
  // SMAppService launches may not set wasOpenedAtLogin: a launch right after login counts.
  assert.equal(openedAtLogin(enabled, 30000), true);
  assert.equal(openedAtLogin(enabled, 10 * M), false, 'opened by the user later on');
  assert.equal(openedAtLogin(enabled, null), false);
  assert.equal(openedAtLogin({ ...enabled, status: 'requires-approval' }, 30000), false);
  assert.equal(openedAtLogin({ ...enabled, status: 'not-registered' }, 30000), false);
});

await test('Dock icon: kept whenever there is no menu bar item', () => {
  assert.equal(dockVisible({ windowVisible: true, menuBar: true }), true);
  assert.equal(dockVisible({ windowVisible: false, menuBar: true }), false);
  assert.equal(dockVisible({ windowVisible: false, menuBar: false }), true);
  assert.equal(dockVisible({ windowVisible: true, menuBar: false }), true);
  // Launch: the menu bar item comes before the window exists; the Dock is left alone then,
  // not hidden under the window that is about to open.
  assert.equal(dockVisible({ windowVisible: null, menuBar: true }), null);
  assert.equal(dockVisible({ windowVisible: null, menuBar: false }), true);
});

/** A DER element. @param {number} tag @param {Uint8Array} body */
function der(tag, body) {
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return new Uint8Array([tag, ...len, ...body]);
}
/** @param {Uint8Array[]} parts */
const cat = (...parts) => new Uint8Array(parts.flatMap((p) => [...p]));
/** @param {number} n */
const int = (n) => der(0x02, n < 128 ? new Uint8Array([n]) : new Uint8Array([n >> 8, n & 255]));
/** @param {number} type @param {Uint8Array} value */
const attr = (type, value) => der(0x30, cat(int(type), int(1), der(0x04, value)));
/** @param {string} s */
const ia5 = (s) => der(0x16, new TextEncoder().encode(s));
/** @param {string} s */
const utf8 = (s) => der(0x0c, new TextEncoder().encode(s));
/** An App Store receipt as Apple builds it: PKCS #7 with indefinite lengths around the payload.
 * @param {{product:string,expires?:string,cancelled?:string}[]} items */
function receipt(items) {
  const inApps = items.map((i) =>
    attr(
      17,
      der(
        0x31,
        cat(
          attr(1702, utf8(i.product)),
          attr(1703, utf8('2000001')),
          attr(1708, ia5(i.expires ?? '')),
          attr(1712, ia5(i.cancelled ?? '')),
        ),
      ),
    ),
  );
  const payload = der(0x31, cat(attr(2, utf8('tech.isolated.screentime')), ...inApps));
  const oid = new Uint8Array([0x06, 0x03, 1, 2, 3]);
  const eoc = new Uint8Array([0, 0]);
  /** @param {number} tag @param {Uint8Array} body */
  const indef = (tag, body) => cat(new Uint8Array([tag, 0x80]), body, eoc);
  const encap = indef(0x30, cat(oid, indef(0xa0, indef(0x24, der(0x04, payload)))));
  const signed = indef(0x30, cat(int(1), der(0x31, new Uint8Array()), encap));
  return indef(0x30, cat(oid, indef(0xa0, signed)));
}

await test('subscriptions expire: the receipt decides, re-checked with a short grace', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const D = 24 * H;
  const iso = (/** @type {number} */ t) => new Date(t).toISOString();
  const weekly = productIds.weekly;
  const list = parseReceipt(
    receipt([
      { product: weekly, expires: iso(now - 20 * D) },
      { product: weekly, expires: iso(now + 5 * D) },
      { product: productIds.yearly, expires: iso(now + 300 * D), cancelled: iso(now - D) },
      { product: 'something.else', expires: iso(now + 900 * D) },
    ]),
  );
  assert.deepEqual(list, [
    { plan: 'weekly', expiresAt: now - 20 * D, cancelled: false },
    { plan: 'weekly', expiresAt: now + 5 * D, cancelled: false },
    { plan: 'yearly', expiresAt: now + 300 * D, cancelled: true },
  ]);
  assert.throws(() => parseReceipt(new Uint8Array([1, 2, 3])));

  // Buying a week: Pro until the receipt's expiry, not forever.
  const bought = afterTransactions(
    freeEntitlement(),
    [{ productId: weekly, state: 'purchased', date: now }],
    list,
    now,
  );
  assert.equal(bought.pro, true);
  assert.equal(bought.plan, 'weekly');
  assert.equal(bought.expiresAt, now + 5 * D);
  // Without a readable receipt, a new purchase lasts one period from its date.
  const noReceipt = afterTransactions(
    freeEntitlement(),
    [{ productId: weekly, state: 'purchased', date: now }],
    null,
    now,
  );
  assert.equal(noReceipt.expiresAt, now + 7 * D);
  // A readable but stale receipt that doesn't list the new purchase yet: one period from its date.
  const stale = afterTransactions(
    freeEntitlement(),
    [{ productId: weekly, state: 'purchased', date: now }],
    [{ plan: 'weekly', expiresAt: now - 20 * D, cancelled: false }],
    now,
  );
  assert.deepEqual([stale.pro, stale.expiresAt], [true, now + 7 * D]);
  // Daily re-check: still Pro in the offline grace period, then it ends.
  assert.equal(recheck(bought, null, now + 6 * D).pro, true);
  assert.equal(recheck(bought, null, now + 5 * D + graceMs + 1).pro, false);
  const ended = recheck(bought, [], now + 9 * D);
  assert.equal(ended.pro, false);
  assert.equal(ended.expiresAt, now + 5 * D);
  // A renewal in the receipt extends it.
  const renewed = recheck(
    ended,
    [{ plan: 'weekly', expiresAt: now + 12 * D, cancelled: false }],
    now + 9 * D,
  );
  assert.equal(renewed.pro, true);
  assert.equal(renewed.expiresAt, now + 12 * D);

  // Restoring an expired subscription doesn't bring Pro back.
  const restored = afterTransactions(
    freeEntitlement(),
    [{ productId: weekly, state: 'restored', date: now }],
    [{ plan: 'weekly', expiresAt: now - 20 * D, cancelled: false }],
    now,
  );
  assert.equal(restored.pro, false);
  // Nor does a restore with no receipt to back it.
  assert.equal(
    afterTransactions(
      freeEntitlement(),
      [{ productId: weekly, state: 'restored', date: now }],
      null,
      now,
    ).pro,
    false,
  );
  // An older version saved subscriptions without an expiry: the receipt decides now.
  const legacy = {
    pro: true,
    plan: /** @type {const} */ ('weekly'),
    expiresAt: null,
    trialEndsAt: null,
    checkedAt: 0,
  };
  assert.equal(
    recheck(legacy, [{ plan: 'weekly', expiresAt: now - 20 * D, cancelled: false }], now).pro,
    false,
  );
  assert.equal(recheck(legacy, [], now).pro, false);
  assert.deepEqual(recheck(legacy, null, now), legacy, 'kept when the receipt cannot be read');

  // Lifetime never expires, and a receipt without it doesn't take it away.
  const lifetime = afterTransactions(
    bought,
    [{ productId: productIds.lifetime, state: 'restored', date: now }],
    [],
    now,
  );
  assert.deepEqual([lifetime.pro, lifetime.plan, lifetime.expiresAt], [true, 'lifetime', null]);
  assert.equal(recheck(lifetime, [], now + 1000 * D).pro, true);
});

await test('site sessions are validated', () => {
  assert.equal(
    parseSiteSession({ id: 'a', domain: 'Github.com', startMs: 0, endMs: 1000 }, 'chrome')?.domain,
    'github.com',
  );
  assert.equal(
    parseSiteSession({ id: 'a', domain: 'https://x.com/y', startMs: 0, endMs: 1 }, 'chrome'),
    null,
  );
  assert.equal(
    parseSiteSession({ id: 'a', domain: 'x.com', startMs: 5, endMs: 5 }, 'chrome'),
    null,
  );
  assert.equal(
    parseSiteSession({ id: 'a', domain: 'x.com', startMs: 0, endMs: 25 * H }, 'chrome'),
    null,
  );
});

await test('site time is clipped to when the computer was in use', () => {
  const site = {
    identifier: 'a.com',
    name: 'a.com',
    startMs: 0,
    endMs: 60 * M,
    durationMs: 60 * M,
    endReason: 'x',
    granularity: 'tab-session',
  };
  const out = clipToActive(
    [site],
    [
      { startMs: 10 * M, endMs: 20 * M },
      { startMs: 30 * M, endMs: 90 * M },
    ],
  );
  assert.deepEqual(
    out.map((s) => [s.startMs / M, s.endMs / M]),
    [
      [10, 20],
      [30, 60],
    ],
  );
});

await test('tracker records events, survives restarts and handles idle', async () => {
  let now = Date.parse('2026-03-02T09:00:00');
  let idleSeconds = 0;
  /** @type {Record<string,()=>void>} */
  const handlers = {};
  const power = {
    getSystemIdleTime: () => idleSeconds,
    on: (/** @type {string} */ e, /** @type {()=>void} */ f) => (handlers[e] = f),
  };
  const dir = join(tmp, 'events');
  const make = () =>
    new Tracker({
      dir,
      helper: '/bin/cat',
      power,
      idleMinutes: () => 2,
      countMedia: () => true,
      pausedUntil: () => null,
      now: () => now,
    });
  let t = make();
  await t.start();
  await t.fromHelper(
    JSON.stringify({ kind: 'focus', identifier: 'com.code', name: 'Code', timeMs: now }),
  );
  now += 30 * M;
  await t.fromHelper(
    JSON.stringify({ kind: 'focus', identifier: 'com.chrome', name: 'Chrome', timeMs: now }),
  );
  now += 10 * M;
  idleSeconds = 5 * 60; // idle began 5 minutes ago
  await t.poll();
  now += 10 * M;
  idleSeconds = 0;
  await t.poll();
  now += 5 * M;
  const day = /** @type {{date:string,start:string,end:string}} */ (localDays('2026-03-02', 1)[0]);
  let sessions = await t.sessions(day, new Set());
  assert.deepEqual(
    sessions.map((s) => [s.name, Math.round(s.durationMs / M), s.endReason]),
    [
      ['Code', 30, 'switch'],
      ['Chrome', 5, 'idle'],
      ['Chrome', 5, 'open'],
    ],
  );
  // Quit, then the Mac is off for an hour: that hour is not counted.
  await t.stop();
  now += H;
  t = make();
  await t.start();
  await t.fromHelper(
    JSON.stringify({ kind: 'focus', identifier: 'com.chrome', name: 'Chrome', timeMs: now }),
  );
  now += 10 * M;
  sessions = await t.sessions(day, new Set(['com.code']));
  assert.equal(Math.round(sessions.reduce((s, x) => s + x.durationMs, 0) / M), 30 + 10 + 10);
  assert.equal(sessions[0]?.identifier, 'excluded');
  // The events folder can disappear while running ("Delete this Mac's data").
  await rm(dir, { recursive: true, force: true });
  t.cache.clear();
  await t.fromHelper(
    JSON.stringify({ kind: 'focus', identifier: 'com.chrome', name: '\u200eChrome', timeMs: now }),
  );
  assert.equal(t.front?.name, 'Chrome', 'invisible direction marks are stripped');
  assert.equal(
    (await t.events(dateKey(new Date(now)))).length,
    1,
    'recording continues after the folder is deleted',
  );
  await t.stop();
});

await test('tracker: the lock screen is never app use; activity never ends a lock or a pause', async () => {
  let now = Date.parse('2026-03-03T09:00:00');
  let idleSeconds = 0;
  let pausedUntil = /** @type {number|null} */ (null);
  /** @type {Record<string,()=>void>} */
  const handlers = {};
  const t = new Tracker({
    dir: join(tmp, 'events-lock'),
    helper: '/bin/cat',
    power: {
      getSystemIdleTime: () => idleSeconds,
      on: (/** @type {string} */ e, /** @type {()=>void} */ f) => (handlers[e] = f),
    },
    idleMinutes: () => 2,
    countMedia: () => true,
    pausedUntil: () => pausedUntil,
    now: () => now,
  });
  /** @param {string} identifier @param {string} name */
  const focus = (identifier, name) =>
    t.fromHelper(JSON.stringify({ kind: 'focus', identifier, name, timeMs: now }));
  // Started while the Mac sits locked and an app keeps the display awake ("media"): the lock
  // screen is in front and tracking runs, but loginwindow is not counted.
  await t.start();
  await t.fromHelper(JSON.stringify({ kind: 'media', active: true, timeMs: now }));
  await focus('com.apple.loginwindow', 'loginwindow');
  now += 45 * M;
  await t.poll();
  await focus('com.code', 'Code');
  await t.fromHelper(JSON.stringify({ kind: 'media', active: false, timeMs: now }));
  now += 10 * M;
  // Idle for 5 minutes, then locked: input on the lock screen (idle → active) must not resume.
  idleSeconds = 5 * 60;
  await t.poll();
  handlers['lock-screen']?.();
  idleSeconds = 0;
  await t.poll();
  now += 20 * M;
  handlers['unlock-screen']?.();
  now += 5 * M;
  // A manual pause also survives coming back from idle.
  pausedUntil = now + H;
  await t.poll();
  idleSeconds = 5 * 60;
  await t.poll();
  idleSeconds = 0;
  await t.poll();
  now += 30 * M;
  const day = /** @type {{date:string,start:string,end:string}} */ (localDays('2026-03-03', 1)[0]);
  const sessions = await t.sessions(day, new Set());
  assert.deepEqual(
    sessions.map((s) => [s.name, Math.round(s.durationMs / M)]),
    [
      ['Code', 5], // until input stopped (idle is back-dated)
      ['Code', 5], // unlock until the manual pause
    ],
    'no loginwindow; nothing counted while locked or paused',
  );
  await t.stop();
});

await test('bridge: origins, pairing, uploads, auth', async () => {
  /** @type {import('../main/store.js').PairedBrowser[]} */
  const paired = [];
  /** @type {unknown[]} */
  const received = [];
  const port = 47600 + Math.floor(Math.random() * 10);
  const bridge = new Bridge({
    version: '1.0.0',
    port,
    browsers: () => paired,
    excluded: () => ['bank.example'],
    onPaired: async (b) => void paired.push(b),
    onSessions: async (_id, list) => void received.push(...list),
  });
  await bridge.listen();
  const base = `http://127.0.0.1:${port}`;
  const ext = { Origin: 'chrome-extension://abcdefghijklmnop', 'Content-Type': 'application/json' };
  try {
    assert.equal(
      (await fetch(`${base}/v1/status`, { headers: { Origin: 'https://evil.example' } })).status,
      403,
    );
    const status = await fetch(`${base}/v1/status`, { headers: ext });
    assert.equal(status.headers.get('access-control-allow-origin'), ext.Origin);
    assert.equal((await status.json()).app, 'screentime.md');
    assert.equal(
      (await fetch(`${base}/v1/pair`, { method: 'POST', headers: ext, body: '{"code":"000000"}' }))
        .status,
      403,
      'no pairing window',
    );
    const { code } = bridge.startPairing();
    const wrong = code === '111111' ? '222222' : '111111';
    assert.equal(
      (
        await fetch(`${base}/v1/pair`, {
          method: 'POST',
          headers: ext,
          body: JSON.stringify({ code: wrong }),
        })
      ).status,
      403,
    );
    const ok = await fetch(`${base}/v1/pair`, {
      method: 'POST',
      headers: ext,
      body: JSON.stringify({ code, browser: 'firefox', name: 'Firefox' }),
    });
    const { token } = await ok.json();
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal(paired[0]?.tokenHash, hashToken(token));
    assert.equal(paired[0]?.browser, 'firefox');
    assert.equal(
      (
        await fetch(`${base}/v1/pair`, {
          method: 'POST',
          headers: ext,
          body: JSON.stringify({ code }),
        })
      ).status,
      403,
      'a code works once',
    );
    const body = JSON.stringify({
      sessions: [
        { id: 's1', domain: 'github.com', startMs: 0, endMs: 60000 },
        { id: 's2', domain: 'bad domain', startMs: 0, endMs: 1 },
      ],
    });
    assert.equal(
      (await fetch(`${base}/v1/sites`, { method: 'POST', headers: ext, body })).status,
      401,
    );
    const sent = await fetch(`${base}/v1/sites`, {
      method: 'POST',
      headers: { ...ext, Authorization: `Bearer ${token}` },
      body,
    });
    assert.deepEqual(await sent.json(), { accepted: 1 });
    assert.equal(/** @type {any} */ (received[0]).browser, 'firefox');
    const excluded = await fetch(`${base}/v1/excluded`, {
      headers: { ...ext, Authorization: `Bearer ${token}` },
    });
    assert.deepEqual(await excluded.json(), { domains: ['bank.example'] });
    // fetch() won't send a custom Host header, so use node:http for the DNS rebinding case.
    const rebinding = await new Promise((resolve) =>
      request(
        { host: '127.0.0.1', port, path: '/v1/status', headers: { Host: 'evil.example' } },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        },
      ).end(),
    );
    assert.equal(rebinding, 403, 'DNS rebinding');
  } finally {
    bridge.close();
  }
});

await test('device files: write, read other devices, export combined and split', async () => {
  const data = join(tmp, 'data');
  const sync = join(tmp, 'sync');
  const out = join(tmp, 'notes');
  const date = '2026-03-02';
  const days = localDays(date, 1);
  const day = /** @type {{date:string,start:string,end:string}} */ (days[0]);
  const base = Date.parse(day.start);
  const store = new SettingsStore(data, defaultDesktopSettings('macbook-1', 'MacBook Pro'));
  await store.load();
  await mkdir(sync, { recursive: true });
  await store.update((s) => {
    s.sync.folder = { path: sync, bookmark: null };
    s.export.folder = { path: out, bookmark: null };
  });
  const files = new DeviceFiles({
    dir: data,
    device: () => ({ id: 'macbook-1', name: 'MacBook Pro', platform: 'macos', kind: 'computer' }),
    folder: () => store.value.sync.folder,
    timezone: 'UTC',
  });
  const session = (
    /** @type {string} */ id,
    /** @type {number} */ h,
    /** @type {number} */ m,
    /** @type {string} */ g,
  ) => ({
    identifier: id,
    name: id,
    startMs: base + h * H,
    endMs: base + h * H + m * M,
    durationMs: m * M,
    endReason: 'switch',
    granularity: g,
  });
  await files.write(
    date,
    [session('Code', 9, 90, 'foreground-session')],
    [{ browser: 'chrome', sessions: [session('github.com', 9, 20, 'tab-session')] }],
    // Running time: Music open (not focused) for three hours. Never focus time.
    [session('Music', 8, 180, 'running-session')],
    false,
  );
  const written = JSON.parse(
    await readFile(join(sync, 'screentime.md', 'devices', 'macbook-1', `${date}.json`), 'utf8'),
  );
  assert.equal(written.records.length, 3);
  assert.equal(written.records.filter((/** @type {any} */ r) => r.type === 'running').length, 1);
  // A phone and a stray file from another device id.
  const phone = {
    id: 'iphone-1',
    name: 'iPhone',
    platform: /** @type {const} */ ('ios'),
    kind: /** @type {const} */ ('phone'),
  };
  await mkdir(join(sync, 'screentime.md', 'devices', 'iphone-1'), { recursive: true });
  await writeFile(
    join(sync, 'screentime.md', 'devices', 'iphone-1', `${date}.json`),
    serializeDeviceDay(
      phone,
      date,
      'UTC',
      [
        {
          type: 'applications',
          source: 'native-usage',
          start: new Date(base + 9 * H).toISOString(),
          end: new Date(base + 10 * H).toISOString(),
          native: {
            identifier: 'Messages',
            displayName: 'Messages',
            durationMs: 20 * M,
            granularity: 'hourly-aggregate',
            deviceName: 'iPhone',
          },
        },
      ],
      { partial: false, now: new Date(base + 25 * H) },
    ),
  );
  await mkdir(join(sync, 'screentime.md', 'devices', 'liar'), { recursive: true });
  await writeFile(
    join(sync, 'screentime.md', 'devices', 'liar', `${date}.json`),
    serializeDeviceDay(phone, date, 'UTC', [], { partial: false, now: new Date() }),
  );
  const read = await files.read(date);
  assert.deepEqual(
    read.map((d) => d.device.id).sort(),
    ['iphone-1', 'macbook-1'],
    'a file must match its folder',
  );
  assert.equal((await files.devices()).length, 2);

  const exporter = new Exporter({
    settings: () => store.value,
    update: (c) => store.update(c),
    read: (d) => files.readStatus(d),
    flush: async () => {},
    notify: () => {},
  });
  const c = await exporter.combined(date);
  assert.equal(c.combinedMinutes, 110);
  const view = overviewView(c, 'macbook-1');
  assert.equal(view.devices.find((d) => d.own)?.sites.length, 1);
  assert.equal(view.combined, '1h 50m');
  assert.equal(view.running[0]?.name, 'Music');
  assert.ok(!view.apps.some((/** @type {any} */ a) => a.name === 'Music'));

  // Free: one Markdown export.
  let runs = await exporter.run([{ date, partial: false, reason: 'manual' }], false);
  assert.equal(runs[0]?.ok, true);
  const note = await readFile(join(out, 'Screen Time', `${date}.md`), 'utf8');
  assert.match(note, /combined_device_minutes: 110/);
  assert.match(note, /## MacBook Pro · 1h 30m \(exact sessions\)/);
  assert.match(note, /- Running \(open while in use, focused or not\): Music 3h/);
  await assert.rejects(
    exporter.run([{ date, partial: false, reason: 'manual' }], false),
    /Needs Pro/,
  );
  assert.deepEqual(exporter.blocked(true), ['Scheduled exports', 'More than one export']);

  // Pro: split layout, every format, keep both on conflict.
  await store.update((s) => {
    s.entitlement.pro = true;
    s.export.layout = 'split';
    s.export.formats = { md: true, json: true, csv: true };
    s.export.conflict = 'keep';
  });
  assert.equal(exportFiles(c, store.value.export, 'x').length, 6);
  runs = await exporter.run([{ date, partial: false, reason: 'manual' }], false);
  assert.equal(runs[0]?.files, 6);
  assert.deepEqual((await readdir(join(out, 'Screen Time'))).sort(), [
    `${date}.md`,
    'MacBook Pro',
    'iPhone',
  ]);
  await store.update((s) => void (s.export.layout = 'combined'));
  await exporter.run([{ date, partial: false, reason: 'manual' }], false);
  assert.ok((await readdir(join(out, 'Screen Time'))).includes(`${date} (2).md`), 'keep both');
  assert.equal(store.value.export.history.length, 3);

  // "Delete this Mac's data" removes only this Mac's folder from the sync folder.
  await files.forgetOwn();
  assert.deepEqual((await readdir(join(sync, 'screentime.md', 'devices'))).sort(), [
    'iphone-1',
    'liar',
  ]);
  // An older day this Mac never tracked doesn't get an empty file.
  assert.equal(await files.write('2026-01-01', [], [], [], false), null);
});

await test('schedule runs only on the chosen device', async () => {
  const data = join(tmp, 'sched');
  const store = new SettingsStore(data, defaultDesktopSettings('m', 'Mac'));
  await store.load();
  const start = Date.parse('2026-03-02T08:00:00');
  await store.update((s) => {
    s.entitlement.pro = true;
    s.export.folder = { path: join(tmp, 'sched-out'), bookmark: null };
  });
  await store.update(settingsChange({ type: 'schedule', patch: { enabled: true } }));
  await store.update((s) => {
    const a = /** @type {import('../main/automations.js').DesktopAutomation} */ (
      s.export.automations[0]
    );
    a.state.enabledAt = start;
  });
  /** @type {string[]} */
  const flushed = [];
  const exporter = new Exporter({
    settings: () => store.value,
    update: (c) => store.update(c),
    read: async () => ({ days: [], pending: [] }),
    flush: async (d) => void flushed.push(d),
    notify: () => {},
  });
  await store.update((s) => void (s.export.runsHere = false));
  await exporter.tick(start + 2 * H);
  assert.deepEqual(flushed, []);
  await store.update((s) => void (s.export.runsHere = true));
  await exporter.tick(start + 2 * H); // 10:00, after the 9:00 run
  assert.deepEqual(flushed, ['2026-03-01']);
  await exporter.tick(start + 3 * H);
  assert.deepEqual(flushed, ['2026-03-01'], 'handled once');
  const a = store.value.export.automations[0];
  assert.equal(dateKey(new Date(a?.state.handledThrough ?? 0)), '2026-03-02');
  assert.equal(store.value.export.history[0]?.automationId, a?.id);
});

await test('automations run side by side, reading each day once', async () => {
  const data = join(tmp, 'autos');
  const store = new SettingsStore(data, defaultDesktopSettings('m', 'Mac'));
  await store.load();
  const start = Date.parse('2026-03-02T08:00:00');
  const outA = join(tmp, 'autos-a');
  const outB = join(tmp, 'autos-b');
  await store.update((s) => {
    s.entitlement.pro = true;
    s.export.folder = { path: outA, bookmark: null };
    s.export.formats = { md: true, json: false, csv: false };
  });
  await store.update(settingsChange({ type: 'schedule', patch: { enabled: true } }));
  await store.update((s) => {
    const [a] = s.export.automations;
    if (!a) throw new Error('no automation');
    a.state.enabledAt = start - 7 * 24 * H;
    a.state.handledThrough = start - 20 * H; // after 1 March's 9:00 run
    s.export.automations.push({
      ...structuredClone(a),
      id: 'b-json',
      name: 'JSON copy',
      folder: { path: outB, bookmark: null },
      formats: { md: false, json: true, csv: false },
      // Weekly on Mondays, a week at a time.
      schedule: { ...a.schedule, repeat: 'weekly', weekday: 1 },
      state: { ...a.state, failed: { '2026-02-20': 'earlier' } },
    });
  });
  /** @type {string[]} */
  const flushed = [];
  /** @type {string[]} */
  const notified = [];
  const exporter = new Exporter({
    settings: () => store.value,
    update: (c) => store.update(c),
    read: async () => ({ days: [], pending: [] }),
    flush: async (d) => void flushed.push(d),
    notify: (title) => void notified.push(title),
  });
  await exporter.tick(start + 2 * H);
  const days = [...new Set(flushed)].sort();
  assert.equal(flushed.length, days.length, 'each day flushed and read once for both');
  assert.ok(
    days.includes('2026-03-01') && days.includes('2026-02-23') && days.includes('2026-02-20'),
  );
  assert.ok((await readdir(join(outA, 'Screen Time'))).includes('2026-03-01.md'));
  assert.equal((await readdir(join(outA, 'Screen Time'))).length, 1, 'A writes only its day');
  const bFiles = await readdir(join(outB, 'Screen Time'));
  assert.ok(bFiles.includes('2026-02-23.json') && bFiles.includes('2026-02-20.json'));
  assert.ok(!bFiles.some((f) => f.endsWith('.md')), 'each with its own formats');
  const [a, b] = store.value.export.automations;
  assert.deepEqual(b?.state.failed, {}, 'B retried its failed day; A never had it');
  assert.ok((a?.state.handledThrough ?? 0) >= start && (b?.state.handledThrough ?? 0) >= start);
  const ids = new Set(store.value.export.history.map((r) => r.automationId));
  assert.deepEqual([...ids].sort(), [a?.id, 'b-json'].sort());
  // A manual run (Export once) leaves the automations' states alone.
  await exporter.run([{ date: '2026-03-01', partial: false, reason: 'manual' }], false);
  assert.equal(store.value.export.history[0]?.automationId, undefined);
  assert.deepEqual(notified, []);
});

await test('settings from before automations migrate without re-exporting', async () => {
  const data = join(tmp, 'migrate');
  await mkdir(data, { recursive: true });
  const old = defaultDesktopSettings('m', 'Mac');
  const legacy = {
    ...old,
    export: {
      ...old.export,
      automations: undefined,
      folder: { path: '/notes', bookmark: 'bm' },
      formats: { md: true, json: true, csv: false },
      layout: 'split',
      schedule: { ...defaultSchedule(), enabled: true, minuteOfDay: 9 * 60 },
      state: {
        enabledAt: 1,
        handledThrough: 2,
        failed: { '2026-02-01': 'x' },
        lastRefreshAt: null,
      },
    },
  };
  await writeFile(join(data, 'settings.json'), JSON.stringify(legacy));
  const store = new SettingsStore(data, defaultDesktopSettings('m', 'Mac'));
  await store.load();
  const [a] = store.value.export.automations;
  assert.equal(store.value.export.automations.length, 1);
  assert.equal(a?.id, legacyAutomationId);
  assert.deepEqual(
    [
      a?.folder?.bookmark,
      a?.layout,
      a?.formats.json,
      a?.schedule.minuteOfDay,
      a?.state.handledThrough,
    ],
    ['bm', 'split', true, 540, 2],
  );
  assert.deepEqual(a?.state.failed, { '2026-02-01': 'x' });
  assert.equal(/** @type {any} */ (store.value.export).schedule, undefined, 'old keys dropped');
  // Off before: no automation. Already migrated: unchanged.
  const off = { ...legacy, export: { ...legacy.export, schedule: defaultSchedule() } };
  assert.deepEqual(/** @type {any} */ (migrateSettings(off)).export.automations, []);
  const again = migrateSettings(JSON.parse(JSON.stringify(store.value)));
  assert.deepEqual(/** @type {any} */ (again).export.automations, store.value.export.automations);
  // Bad entries are dropped on load.
  await writeFile(
    join(data, 'settings.json'),
    JSON.stringify({
      ...store.value,
      export: { ...store.value.export, automations: [{ id: '../x' }, 7] },
    }),
  );
  await store.load();
  assert.deepEqual(store.value.export.automations, []);
});

await test('iCloud placeholders and dataless files are detected, never read as empty', async () => {
  assert.equal(placeholderTarget('.2026-11-26.json.icloud'), '2026-11-26.json');
  assert.equal(placeholderTarget('2026-11-26.json'), null);
  assert.equal(placeholderTarget('.DS_Store'), null);
  const entries = dayEntries([
    '2026-11-25.json',
    '.2026-11-26.json.icloud',
    '.2026-11-25.json.icloud', // stale placeholder next to the downloaded file
    '.notes.md.icloud',
    'x.json',
  ]);
  assert.deepEqual(entries.dates, ['2026-11-25', '2026-11-26']);
  assert.deepEqual([...entries.placeholders], ['2026-11-26']);
  const file = (/** @type {number} */ size, /** @type {number} */ blocks) => ({
    size,
    blocks,
    isFile: () => true,
  });
  assert.equal(isDataless(file(48888, 0)), true, 'evicted by Optimize Mac Storage');
  assert.equal(isDataless(file(48888, 96)), false);
  assert.equal(isDataless(file(0, 0)), false, 'an empty file is just empty');
  assert.equal(isDataless({ size: 10, blocks: 0, isFile: () => false }), false);

  // A device folder where one day is a placeholder: it counts as downloading, not as no data.
  const sync = join(tmp, 'icloud-sync');
  const dev = join(sync, 'screentime.md', 'devices', 'iphone-1');
  await mkdir(dev, { recursive: true });
  const phone = /** @type {const} */ ({
    id: 'iphone-1',
    name: 'iPhone',
    platform: 'ios',
    kind: 'phone',
  });
  await writeFile(
    join(dev, '2026-03-01.json'),
    serializeDeviceDay(phone, '2026-03-01', 'UTC', [], { partial: false, now: new Date() }),
  );
  await writeFile(join(dev, '.2026-03-02.json.icloud'), 'bplist00');
  assert.equal(await fileState(join(dev, '2026-03-02.json')), 'cloud');
  assert.equal(await fileState(join(dev, '2026-03-01.json')), 'local');
  assert.equal(await fileState(join(dev, '2026-03-09.json')), 'missing');
  /** @type {string[][]} */
  const asked = [];
  let now = 0;
  const downloads = new Downloads({
    helper: '/nonexistent',
    now: () => now,
    spawnHelper: async (args) => void asked.push(args),
  });
  const files = new DeviceFiles({
    dir: join(tmp, 'icloud-data'),
    device: () => ({ id: 'mac-1', name: 'Mac', platform: 'macos', kind: 'computer' }),
    folder: () => ({ path: sync, bookmark: null }),
    timezone: 'UTC',
    downloads,
  });
  const status = await files.readStatus('2026-03-02');
  assert.deepEqual(status.pending, ['iphone-1']);
  assert.deepEqual(status.days, []);
  assert.deepEqual(asked, [['--download', join(dev, '2026-03-02.json')]]);
  await files.readStatus('2026-03-02');
  assert.equal(asked.length, 1, 'asked once a minute at most');
  now += 61000;
  await files.readStatus('2026-03-02');
  assert.equal(asked.length, 2);
  assert.equal(downloads.count(sync), 1);
  const listed = await files.devices();
  assert.equal(listed[0]?.lastDate, '2026-03-01', 'newest readable day');
  assert.equal(listed[0]?.downloading, 1);
  // The file arrives.
  await rm(join(dev, '.2026-03-02.json.icloud'));
  await writeFile(
    join(dev, '2026-03-02.json'),
    serializeDeviceDay(phone, '2026-03-02', 'UTC', [], { partial: false, now: new Date() }),
  );
  assert.deepEqual((await files.readStatus('2026-03-02')).pending, []);
  assert.equal(downloads.count(sync), 0);

  // An export waits for a pending file and then fails instead of leaving the phone out.
  const store = new SettingsStore(join(tmp, 'icloud-data'), defaultDesktopSettings('mac-1', 'Mac'));
  const exporter = new Exporter({
    settings: () => store.value,
    update: (c) => store.update(c),
    read: async () => ({ days: [], pending: ['iphone-1'] }),
    flush: async () => {},
    notify: () => {},
    waitMs: 0,
  });
  await assert.rejects(exporter.complete('2026-03-02'), /1 file is still downloading from iCloud/);
});

await test('folder problems are reported, and a missing folder is not recreated', async () => {
  assert.equal((await folderHealth(null)).state, 'none');
  const gone = join(tmp, 'gone-folder');
  assert.equal((await folderHealth({ path: gone, bookmark: null })).state, 'missing');
  const notDir = join(tmp, 'not-a-dir');
  await writeFile(notDir, 'x');
  assert.equal((await folderHealth({ path: notDir, bookmark: null })).state, 'missing');
  const files = new DeviceFiles({
    dir: join(tmp, 'gone-data'),
    device: () => ({ id: 'mac-1', name: 'Mac', platform: 'macos', kind: 'computer' }),
    folder: () => ({ path: gone, bookmark: null }),
    timezone: 'UTC',
  });
  await files.write('2026-03-02', [], [], [], true);
  assert.equal(files.health.state, 'missing');
  await assert.rejects(readdir(gone), /ENOENT/);
  assert.equal((await files.readStatus('2026-03-02')).days.length, 1, 'this Mac still shows');
});

await test('"Use iCloud Drive" creates the suggested folder only when iCloud Drive itself is picked', () => {
  const root = '/Users/me/Library/Mobile Documents/com~apple~CloudDocs';
  assert.deepEqual(icloudChoice(root + '/', root), {
    path: `${root}/screentime.md sync`,
    create: true,
  });
  assert.deepEqual(icloudChoice(`${root}/Phone sync`, root), {
    path: `${root}/Phone sync`,
    create: false,
  });
});

await test('app names: rename, write settings file, read and merge other devices', async () => {
  const sync = join(tmp, 'names-sync');
  await mkdir(join(sync, 'screentime.md', 'settings'), { recursive: true });
  const files = new DeviceFiles({
    dir: join(tmp, 'names-data'),
    device: () => ({ id: 'mac-1', name: 'Mac', platform: 'macos', kind: 'computer' }),
    folder: () => ({ path: sync, bookmark: null }),
    timezone: 'UTC',
  });
  await files.check();
  // The phone named an app yesterday; a file named after another device is ignored.
  const settingsDir = join(sync, 'screentime.md', 'settings');
  await writeFile(
    join(settingsDir, 'iphone-1.json'),
    serializeDeviceSettings(
      'iphone-1',
      { 'com.acme.tool': 'Acme', 'com.x.y': 'Old' },
      new Date('2026-03-01T00:00:00Z'),
    ),
  );
  await writeFile(
    join(settingsDir, 'liar.json'),
    serializeDeviceSettings(
      'iphone-1',
      { 'com.acme.tool': 'Hijack' },
      new Date('2026-03-05T00:00:00Z'),
    ),
  );
  await writeFile(join(settingsDir, '.ipad-1.json.icloud'), 'bplist00');
  const others = await files.otherSettings();
  assert.deepEqual(
    others.map((o) => o.device),
    ['iphone-1'],
  );
  let own = {
    aliases: /** @type {Record<string,string>} */ ({}),
    times: /** @type {Record<string,string>} */ ({}),
    updatedAt: '',
  };
  let merged = mergedAliases(own, others);
  assert.deepEqual(merged, { 'com.acme.tool': 'Acme', 'com.x.y': 'Old' });
  // Rename on the Mac: each name carries its own time; clearing a name keeps an empty entry.
  own = renamed('com.x.y', '', own, Date.parse('2026-03-02T00:00:00Z'));
  own = renamed('com.new.app', '  Newly ', own, Date.parse('2026-03-02T00:00:00Z'));
  merged = mergedAliases(own, others);
  assert.deepEqual(merged, { 'com.acme.tool': 'Acme', 'com.new.app': 'Newly' });
  assert.throws(() => renamed('', 'x', own, 0));
  assert.throws(() => renamed('a.b.c', 'x'.repeat(81), own, 0));
  assert.equal(await files.writeSettings(own.aliases, own.updatedAt, own.times), true);
  assert.equal(
    await files.writeSettings(own.aliases, own.updatedAt, own.times),
    false,
    'unchanged',
  );
  const written = parseDeviceSettings(await readFile(join(settingsDir, 'mac-1.json'), 'utf8'));
  assert.equal(written?.device, 'mac-1');
  assert.equal(
    written?.updatedAt,
    '2026-03-02T00:00:00.000Z',
    'time of the change, not of the write',
  );
  assert.equal(written?.aliases['com.x.y'], '');
  // The phone renames later: its newer file wins over the Mac's older one.
  await writeFile(
    join(settingsDir, 'iphone-1.json'),
    serializeDeviceSettings(
      'iphone-1',
      { 'com.new.app': 'Phone name' },
      new Date('2026-03-03T00:00:00Z'),
    ),
  );
  assert.equal(mergedAliases(own, await files.otherSettings())['com.new.app'], 'Phone name');
  // A device that still lists an older name, but writes its file later, doesn't bring it back.
  await writeFile(
    join(settingsDir, 'iphone-1.json'),
    serializeDeviceSettings(
      'iphone-1',
      { 'com.x.y': 'Old', 'com.new.app': 'Phone name' },
      new Date('2026-03-04T00:00:00Z'),
      { 'com.x.y': '2026-03-01T00:00:00Z', 'com.new.app': '2026-03-03T00:00:00Z' },
    ),
  );
  assert.equal(mergedAliases(own, await files.otherSettings())['com.x.y'], undefined);

  // Aliases reach every list and the exports; websites keep their names.
  const day = /** @type {{date:string,start:string,end:string}} */ (localDays('2026-03-02', 1)[0]);
  const base = Date.parse(day.start);
  const mac = /** @type {const} */ ({
    id: 'mac-1',
    name: 'Mac',
    platform: 'macos',
    kind: 'computer',
  });
  const record = (/** @type {'sessions'|'websites'} */ type, /** @type {string} */ id) => ({
    type,
    source: 'desktop-app',
    start: new Date(base + 9 * H).toISOString(),
    end: new Date(base + 9 * H + 30 * M).toISOString(),
    native: {
      identifier: id,
      displayName: id,
      durationMs: 30 * M,
      granularity: 'foreground-session',
      deviceName: 'Mac',
    },
  });
  const text = serializeDeviceDay(
    mac,
    '2026-03-02',
    'UTC',
    [
      record('sessions', 'com.acme.tool'),
      record('sessions', 'com.other.thing'),
      record('websites', 'com.acme.tool'),
    ],
    { partial: false, now: new Date() },
  );
  const parsed = JSON.parse(text);
  const exporter = new Exporter({
    settings: () => defaultDesktopSettings('mac-1', 'Mac'),
    update: async () => defaultDesktopSettings('mac-1', 'Mac'),
    read: async () => ({ days: withAliases([parsed], {}), pending: [] }),
    aliases: async () => ({ 'com.acme.tool': 'Acme' }),
    flush: async () => {},
    notify: () => {},
  });
  const c = await exporter.combined('2026-03-02');
  const view = overviewView(c, 'mac-1', { aliases: { 'com.acme.tool': 'Acme' } });
  const acme = view.apps.find((a) => a.name === 'Acme');
  assert.ok(acme, 'alias shown in the combined list');
  assert.equal(/** @type {any} */ (acme).renamable, true);
  const other = view.devices[0]?.topApps.find((a) => a.identifier === 'com.other.thing');
  assert.equal(other?.unnamed, true, 'only a bundle id: offer "Name this app"');
  assert.deepEqual(
    view.devices[0]?.topSites.map((s) => s.name),
    ['com.acme.tool'],
  );
  assert.match(
    exportFiles(c, defaultDesktopSettings('m', 'M').export, 'x')[0]?.content ?? '',
    /Acme 30m/,
  );
});

await test('categories: all devices and per device, in the overview and exports', async () => {
  const day = /** @type {{date:string,start:string,end:string}} */ (localDays('2026-03-02', 1)[0]);
  const base = Date.parse(day.start);
  const mac = /** @type {const} */ ({
    id: 'mac-1',
    name: 'Mac',
    platform: 'macos',
    kind: 'computer',
  });
  const s = (/** @type {string} */ id, /** @type {number} */ h, /** @type {number} */ m) => ({
    identifier: id,
    name: id,
    startMs: base + h * H,
    endMs: base + h * H + m * M,
    durationMs: m * M,
    endReason: 'switch',
    granularity: 'foreground-session',
  });
  const { sessionRecords } = await import('../shared/core/sync.js');
  const records = sessionRecords(
    [s('com.tinyspeck.slackmacgap', 9, 40), s('com.microsoft.VSCode', 10, 60)],
    { type: 'sessions', source: 'desktop-app', deviceName: 'Mac' },
  );
  const parsed = JSON.parse(
    serializeDeviceDay(mac, '2026-03-02', 'UTC', records, { partial: false, now: new Date() }),
  );
  const exporter = new Exporter({
    settings: () => defaultDesktopSettings('mac-1', 'Mac'),
    update: async () => defaultDesktopSettings('mac-1', 'Mac'),
    read: async () => ({ days: [parsed], pending: [] }),
    flush: async () => {},
    notify: () => {},
  });
  const c = await exporter.combined('2026-03-02');
  const view = overviewView(c, 'mac-1');
  assert.deepEqual(
    view.categories.map((x) => [x.name, x.time, x.bar]),
    [
      ['Productivity & Finance', '1h 00m', 1],
      ['Social', '40m', 0.667],
    ],
  );
  assert.deepEqual(
    view.devices[0]?.categories.map((x) => x.name),
    ['Productivity & Finance', 'Social'],
  );
  const ex = {
    ...defaultDesktopSettings('m', 'M').export,
    formats: { md: true, json: true, csv: false },
  };
  const out = exportFiles(c, ex, 'x');
  assert.match(
    out[0]?.content ?? '',
    /## Categories, all devices\n- Productivity & Finance 1h 00m · Social 40m/,
  );
  assert.deepEqual(
    JSON.parse(out[1]?.content ?? '{}').categories.map((/** @type {any} */ x) => x.name),
    ['Productivity & Finance', 'Social'],
  );
});

await test('weekly summary is due once a week, Monday 9:00 or the next launch after', () => {
  const at = (/** @type {string} */ t) => new Date(t).getTime();
  assert.equal(weekOf(at('2026-11-27T12:00:00')), '2026-11-23', 'Friday → that Monday');
  assert.equal(weekOf(at('2026-11-23T00:30:00')), '2026-11-23');
  assert.equal(
    weekOf(at('2026-11-22T23:59:00')),
    '2026-11-16',
    'Sunday belongs to the week before',
  );
  assert.equal(weeklyDue(at('2026-11-23T08:59:00'), '2026-11-16'), null, 'not before 9:00');
  assert.equal(weeklyDue(at('2026-11-23T09:00:00'), '2026-11-16'), '2026-11-23');
  assert.equal(
    weeklyDue(at('2026-11-25T18:00:00'), '2026-11-16'),
    '2026-11-23',
    'Mac was off Monday',
  );
  assert.equal(weeklyDue(at('2026-11-25T18:00:00'), '2026-11-23'), null, 'sent once');
  const dates = summaryDates('2026-11-23');
  assert.deepEqual([dates.week[0], dates.week[6]], ['2026-11-16', '2026-11-22']);
  assert.deepEqual([dates.previous[0], dates.previous[6]], ['2026-11-09', '2026-11-15']);
  // Turning it on mid-week starts with the next Monday; on Monday morning, with today's.
  const s = defaultDesktopSettings('m', 'M');
  settingsChange({ type: 'weeklySummary', on: true })(s);
  assert.equal(s.nudges.weekly, true);
  assert.equal(
    weeklyDue(Date.now(), s.nudges.weeklySent),
    null,
    'nothing due right after turning it on',
  );
});

await test('goal alerts fire once per day and the sent keys persist', async () => {
  const s = defaultDesktopSettings('m', 'M');
  settingsChange({ type: 'goalDaily', minutes: 120 })(s);
  settingsChange({ type: 'goalCategory', name: 'Social', minutes: 30 })(s);
  assert.throws(() => settingsChange({ type: 'goalCategory', name: 'Nope', minutes: 30 }));
  assert.throws(() => settingsChange({ type: 'goalDaily', minutes: 2 }));
  /** @param {string} date @param {number} total @param {number} social */
  const day = (date, total, social) =>
    /** @type {import('../shared/core/combined.js').CombinedDay} */ ({
      date,
      devices: [],
      combinedMinutes: total,
      apps: [],
      sites: [],
      running: [],
      duplicates: [],
      partial: true,
      categories: [{ name: 'Social', identifier: '', minutes: social, perDevice: [] }],
    });
  const store = new SettingsStore(join(tmp, 'goals'), s);
  await store.update(() => {});
  let r = goalAlerts(
    day('2026-03-02', 100, 10),
    store.value.nudges.goals,
    store.value.nudges.goalSent,
  );
  assert.deepEqual(
    r.alerts.map((a) => a.key),
    ['2026-03-02:total:near'],
  );
  await store.update((x) => void (x.nudges.goalSent = r.sent));
  // After a restart the stored keys stop a repeat.
  const reloaded = new SettingsStore(join(tmp, 'goals'), defaultDesktopSettings('m', 'M'));
  await reloaded.load();
  assert.deepEqual(reloaded.value.nudges.goalSent, ['2026-03-02:total:near']);
  r = goalAlerts(
    day('2026-03-02', 110, 10),
    reloaded.value.nudges.goals,
    reloaded.value.nudges.goalSent,
  );
  assert.deepEqual(r.alerts, []);
  r = goalAlerts(day('2026-03-02', 130, 35), reloaded.value.nudges.goals, r.sent);
  assert.deepEqual(
    r.alerts.map((a) => a.key),
    ['2026-03-02:total:over', '2026-03-02:cat:Social:over'],
  );
  assert.match(r.alerts[0]?.body ?? '', /2h 10m of 2h 00m today on all devices/);
  // A new day starts fresh and drops yesterday's keys.
  r = goalAlerts(day('2026-03-03', 100, 0), reloaded.value.nudges.goals, r.sent);
  assert.deepEqual(r.sent, ['2026-03-03:total:near']);
  settingsChange({ type: 'goalCategory', name: 'Social', minutes: null })(s);
  assert.deepEqual(s.nudges.goals.categories, {});
});

await test('hour slots stay local', () => {
  assert.equal(localHourSlots(localDays('2026-03-02', 1)).length, 24);
});

await test('week view: tiles, trend, heatmap and change; sessions view: aliases and switches', () => {
  const days = localDays('2026-11-25', 2);
  const start = Date.parse(/** @type {string} */ (days[0]?.start));
  const device = /** @type {any} */ ({
    id: 'mac',
    name: 'Mac',
    kind: 'computer',
    platform: 'macos',
  });
  /** @param {string} date @param {number} minutes */
  const day = (date, minutes) =>
    /** @type {any} */ ({
      date,
      devices: minutes
        ? [
            {
              key: 'mac',
              label: 'Mac',
              device,
              duplicate: false,
              minutes,
              granularity: 'foreground-session',
              apps: { apps: [{ identifier: 'a', name: 'Code', minutes }], hours: [] },
              sessions: [{ startMs: start + 9 * H, endMs: start + 9 * H + minutes * M }],
            },
          ]
        : [],
    });
  const v = periodView(
    [day(days[0]?.date ?? '', 30), day(days[1]?.date ?? '', 0)],
    [day('2026-11-22', 20), day('2026-11-23', 0)],
    localHourSlots(days),
    'all',
  );
  assert.equal(v.total, '30m');
  assert.equal(v.average, '30m');
  assert.equal(v.change, 50);
  assert.equal(v.peakHour, '9a–10a');
  assert.equal(v.topApp?.name, 'Code');
  assert.equal(v.apps[0]?.identifier, 'a');
  assert.deepEqual(
    v.trend.map((t) => [t.known, t.bar]),
    [
      [true, 1],
      [false, 0],
    ],
  );
  const w = new Date(start).getDay();
  assert.equal(v.heatmap[w]?.[9]?.level, 1);
  assert.equal(v.heatmap[(w + 1) % 7]?.[9], null);
  assert.deepEqual(v.weekdays[w], { weekday: w, time: '30m', bar: 1 });
  assert.equal(v.weekdays[(w + 1) % 7]?.time, null);

  /** @param {string} id @param {number} s @param {number} e */
  const fs = (id, s, e, endReason = 'focus') => ({
    identifier: id,
    name: id,
    startMs: start + s * M,
    endMs: start + e * M,
    durationMs: (e - s) * M,
    endReason,
    granularity: 'foreground-session',
  });
  const x = sessionsView([fs('com.a', 60, 90), fs('com.b', 90, 91), fs('com.a', 91, 95, 'open')], {
    'com.a': 'Editor',
  });
  assert.equal(x.count, 3);
  assert.equal(x.switches, 2);
  assert.equal(x.longest?.name, 'Editor');
  assert.equal(x.sessions[0]?.end, 'now', 'newest first; the open one ends now');
  assert.deepEqual(
    x.appFilters.map((a) => a.name),
    ['Editor', 'com.b'],
  );
  assert.deepEqual(x.byApp[0], {
    identifier: 'com.a',
    name: 'Editor',
    time: '34m',
    count: 2,
    longest: '30m',
    share: 97,
    bar: 1,
  });
  assert.deepEqual(
    x.lengths.map((b) => b.count),
    [0, 2, 0, 0, 1, 0],
  );
  assert.deepEqual(x.transitions, [
    { from: 'com.b', to: 'Editor', fromId: 'com.b', toId: 'com.a', count: 1 },
    { from: 'Editor', to: 'com.b', fromId: 'com.a', toId: 'com.b', count: 1 },
  ]);
});

await test('app icons: looked up once, unknown apps remembered, bad ids never reach the helper', async () => {
  /** @type {string[][]} */
  const calls = [];
  const icons = new Icons({
    helper: '',
    run: async (args) => {
      calls.push(args);
      return args
        .slice(1)
        .map((id) =>
          JSON.stringify(
            id === 'com.a'
              ? { kind: 'icon', identifier: id, png: 'AAA' }
              : { kind: 'icon', identifier: id },
          ),
        )
        .concat(['not json']);
    },
  });
  const [one, two] = await Promise.all([
    icons.get(['com.a', 'com.missing', '../etc', '-flag', 7]),
    icons.get(['com.a']),
  ]);
  assert.deepEqual(one, { 'com.a': 'data:image/png;base64,AAA', 'com.missing': null });
  assert.deepEqual(two, { 'com.a': 'data:image/png;base64,AAA' });
  assert.deepEqual(calls, [['--icons', 'com.a', 'com.missing']], 'one lookup, shared, no bad ids');
  assert.deepEqual(await icons.get(['com.missing']), { 'com.missing': null });
  assert.equal(calls.length, 1, 'unknown apps are not looked up again');
  const failing = new Icons({ helper: '', run: () => Promise.reject(new Error('no helper')) });
  assert.deepEqual(await failing.get(['com.a']), { 'com.a': null });
  assert.deepEqual(await icons.get('nope'), {});
});

await rm(tmp, { recursive: true, force: true });
await test('day dashboard: hourly trend, change by the same hour, shares, breakdown', () => {
  const days = localDays('2026-11-25', 2);
  const [y, d] = [days[0], days[1]];
  const ys = Date.parse(/** @type {string} */ (y?.start));
  const ds = Date.parse(/** @type {string} */ (d?.start));
  const device = /** @type {any} */ ({
    id: 'mac',
    name: 'Mac',
    kind: 'computer',
    platform: 'macos',
  });
  /** @param {string} date @param {number} startMs @param {[string,number,number][]} sessions name, start hour, minutes */
  const day = (date, startMs, sessions) => {
    const total = sessions.reduce((a, s) => a + s[2], 0);
    /** @type {Map<string,number>} */
    const apps = new Map();
    for (const [n, , m] of sessions) apps.set(n, (apps.get(n) ?? 0) + m);
    const list = [...apps].map(([name, minutes]) => ({ identifier: name, name, minutes }));
    list.sort((a, b) => b.minutes - a.minutes);
    return /** @type {any} */ ({
      date,
      combinedMinutes: total,
      apps: list.map((a) => ({ ...a, perDevice: [] })),
      sites: [],
      running: [],
      categories: [],
      duplicates: [],
      partial: false,
      devices: [
        {
          key: 'mac',
          label: 'Mac',
          device,
          duplicate: false,
          minutes: total,
          granularity: 'foreground-session',
          apps: { apps: list, hours: [], categories: [] },
          sites: null,
          running: null,
          siteSessions: [],
          via: null,
          updatedAt: '',
          partial: false,
          sessions: sessions.map(([, h, m]) => ({
            startMs: startMs + h * H,
            endMs: startMs + h * H + m * M,
          })),
        },
      ],
    });
  };
  const yesterday = day(y?.date ?? '', ys, [
    ['Code', 9, 30],
    ['Mail', 20, 60],
  ]);
  const c = day(d?.date ?? '', ds, [
    ['Code', 9, 45],
    ['Mail', 10, 15],
  ]);
  // 11:30 on the day: hours before 11 are compared (60 vs 30), not yesterday's whole 90.
  const v = dashboardView(
    c,
    'all',
    {
      previous: yesterday,
      slots: localHourSlots([/** @type {any} */ (d)]),
      previousSlots: localHourSlots([/** @type {any} */ (y)]),
      earlier: [yesterday],
      now: ds + 11.5 * H,
    },
    'mac',
  );
  assert.equal(v.change, 100);
  assert.equal(v.changeLabel, 'vs yesterday by 11a');
  assert.equal(v.hours[9]?.time, '45m');
  assert.equal(v.hours[10]?.level, 0.333);
  assert.equal(v.peak?.label, '9a–10a');
  assert.equal(v.weekAverage, '1h 30m');
  assert.deepEqual(
    v.slices.map((s) => [s.name, s.slot, s.pct]),
    [
      ['Code', 0, '75%'],
      ['Mail', 1, '25%'],
    ],
  );
  assert.deepEqual(
    v.breakdown.map((r) => [r.rank, r.name, r.pct, r.sessions]),
    [
      ['01', 'Code', '75.0%', null],
      ['02', 'Mail', '25.0%', null],
    ],
    'session counts only for this Mac alone',
  );
  assert.ok(
    v.insights.every((i) => i.key !== 'change'),
    'an unfinished day is not compared with a whole one in the insights',
  );
  // A finished day compares whole days.
  const past = dashboardView(
    c,
    'mac',
    {
      previous: yesterday,
      slots: localHourSlots([/** @type {any} */ (d)]),
      previousSlots: localHourSlots([/** @type {any} */ (y)]),
      now: ds + 30 * H,
    },
    'mac',
  );
  assert.equal(past.change, -33);
  assert.equal(past.changeLabel, 'vs the day before');
  assert.equal(past.breakdown[0]?.sessions, 0, 'no tracker sessions passed in');
  assert.ok(past.insights.some((i) => i.key === 'change' && i.tone === 'positive'));
  // The overview carries one dashboard per filter.
  const o = overviewView(c, 'mac', { slots: localHourSlots([/** @type {any} */ (d)]) });
  assert.deepEqual(Object.keys(o.dashboards), ['all', 'mac']);
});

await test('app view: one app across days and devices, its hours, sessions and neighbours', () => {
  const days = localDays('2026-11-25', 3);
  const slots = localHourSlots(days);
  const start = (/** @type {number} */ i) => Date.parse(/** @type {string} */ (days[i]?.start));
  /** @param {string} id @param {string} kind @param {string} platform */
  const dev = (id, kind, platform) => ({ id, name: id, kind, platform });
  /** One device's day: apps as [name, identifier, minutes, hour]. @param {string} key
   * @param {string} kind @param {[string,string,number,number][]} apps */
  const view = (key, kind, apps) => ({
    key,
    label: key,
    device: dev(key, kind, kind === 'phone' ? 'ios' : 'macos'),
    via: null,
    duplicate: false,
    minutes: apps.reduce((a, x) => a + x[2], 0),
    granularity: 'hourly-aggregate',
    apps: {
      apps: apps.map(([name, identifier, minutes]) => ({
        name,
        identifier,
        minutes,
        category: 'Social',
      })),
      categories: [],
      hours: Array.from({ length: 24 }, (_, hour) => {
        const here = apps.filter((x) => x[3] === hour);
        return {
          hour,
          minutes: here.length ? here.reduce((a, x) => a + x[2], 0) : 0,
          apps: here.map(([name, identifier, minutes]) => ({
            name,
            identifier,
            minutes,
            category: 'Social',
          })),
        };
      }),
    },
    sites: null,
    sessions: [],
    siteSessions: [],
    updatedAt: '',
    partial: false,
  });
  /** @param {number} i @param {any[]} devices */
  const day = (i, devices) =>
    /** @type {any} */ ({
      date: days[i]?.date,
      devices,
      combinedMinutes: 0,
      apps: [],
      sites: [],
      categories: [],
      duplicates: [],
      partial: false,
    });
  const c = [
    day(0, [view('mac', 'computer', [['Chat', 'com.chat.mac', 30, 9]])]),
    day(1, []),
    day(2, [
      view('mac', 'computer', [
        ['Chat', 'com.chat.mac', 20, 10],
        ['Code', 'com.code', 60, 11],
      ]),
      view('phone', 'phone', [['chat', 'com.chat.ios', 40, 21]]),
    ]),
  ];
  /** @param {string} id @param {number} s @param {number} e */
  const fs = (id, s, e) => ({
    identifier: id,
    name: id === 'com.chat.mac' ? 'Chat' : 'Code',
    startMs: start(2) + s * M,
    endMs: start(2) + e * M,
    durationMs: (e - s) * M,
    endReason: 'focus',
    granularity: 'foreground-session',
  });
  const v = appView({
    days: c,
    previous: [day(0, [view('mac', 'computer', [['Chat', 'com.chat.mac', 45, 9]])]), day(1, [])],
    slots,
    app: { name: 'Chat', identifier: 'com.chat.mac' },
    filter: 'all',
    sessions: [
      fs('com.code', 600, 610),
      fs('com.chat.mac', 610, 620),
      fs('com.code', 620, 640),
      fs('com.chat.mac', 700, 702),
    ],
    aliases: {},
    ownId: 'mac',
    now: start(2) + 23 * H,
  });
  assert.equal(v.name, 'chat', 'named as the newest device reports it');
  assert.deepEqual(v.identifiers, ['com.chat.mac', 'com.chat.ios'], 'same name, both devices');
  assert.equal(v.category, 'Social');
  assert.equal(v.today, true);
  assert.equal(v.day.time, '1h 00m');
  assert.equal(v.day.share, '50%');
  assert.equal(v.day.rank, 1, 'Chat (60m on two devices) ties Code: both rank first');
  assert.equal(v.total, '1h 30m');
  assert.equal(v.average, '45m', 'the day without files is left out');
  assert.equal(v.knownDays, 2);
  assert.equal(v.usedDays, 2);
  assert.equal(v.change, 100);
  assert.equal(v.streak, 1, 'the unknown day breaks the streak');
  assert.deepEqual(
    v.trend.map((t) => [t.known, t.time]),
    [
      [true, '30m'],
      [false, 'No data'],
      [true, '1h 00m'],
    ],
  );
  assert.deepEqual(
    v.devices.map((d) => [d.label, d.time, d.pct, d.days]),
    [
      ['mac', '50m', '56%', 2],
      ['phone', '40m', '44%', 1],
    ],
  );
  assert.equal(v.hours[10]?.time, '20m');
  assert.equal(v.hours[21]?.level, 1);
  assert.equal(v.hours[11]?.time, '0m', "another app's hour is known, not this app's time");
  assert.equal(v.sessions?.count, 2);
  assert.equal(v.sessions?.longest?.time, '10m');
  assert.deepEqual(
    v.sessions?.from.map((n) => [n.name, n.count]),
    [['Code', 1]],
  );
  assert.deepEqual(
    v.sessions?.to.map((n) => [n.name, n.count]),
    [['Code', 1]],
    'the break before 11:40 is not a switch',
  );
  assert.ok(v.insights.some((i) => i.key === 'device'));
  // Another device's filter has no exact sessions and only that device's time.
  const phone = appView({
    days: c,
    previous: [],
    slots,
    app: { name: 'Chat', identifier: 'com.chat.mac' },
    filter: 'phone',
    sessions: [],
    aliases: {},
    ownId: 'mac',
  });
  assert.equal(phone.sessions, null);
  assert.equal(phone.total, '40m');
  assert.equal(phone.change, null);
});

/** A stand-in for myself.md's app API (docs/cloud/app-api.md): sign-in with PKCE, connect,
 * known, ingest, status and disconnect, enough to drive main/myselfmd.js end to end. */
async function fakeMyself() {
  const st = {
    /** @type {string|null} */ challenge: null,
    /** @type {string|null} */ credential: null,
    /** @type {Map<string,string>} */ stored: new Map(),
    /** @type {{date:string,kind:string,partial:boolean}[]} */ uploads: [],
    /** @type {Record<string,unknown>|null} */ connectBody: null,
    known: 0,
    deleted: 0,
    /** @type {number|'history'|null} */ failIngest: null,
  };
  const server = createServer((req, res) => {
    const chunks = /** @type {Buffer[]} */ ([]);
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url ?? '/', 'http://x');
      /** @param {number} status @param {unknown} json */
      const send = (status, json) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      const auth = req.headers.authorization ?? '';
      if (url.pathname.endsWith('/protocol/openid-connect/token')) {
        const form = new URLSearchParams(body.toString());
        const verifier = form.get('code_verifier') ?? '';
        const ok =
          form.get('code') === 'code-1' &&
          createHash('sha256').update(verifier).digest('base64url') === st.challenge;
        return ok ? send(200, { access_token: 'at-1' }) : send(400, { error: 'invalid_grant' });
      }
      if (url.pathname === '/v1/connections' && auth === 'Bearer at-1') {
        st.connectBody = JSON.parse(body.toString());
        st.credential = `mup_${'a'.repeat(43)}`;
        return send(201, {
          upload_credential: st.credential,
          status: { account: { email: 'sample@myself.invalid' }, storage: { used_bytes: 2048 } },
        });
      }
      if (!st.credential || auth !== `Bearer ${st.credential}`)
        return send(401, { error: 'unauthorized', reason: 'signed_out' });
      if (url.pathname === '/v1/connection' && req.method === 'DELETE') {
        st.deleted++;
        st.credential = null;
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === '/v1/connection')
        return send(200, {
          account: { email: 'sample@myself.invalid' },
          storage: { used_bytes: 4096 },
          open_url: 'https://myself.invalid/cloud/apps',
        });
      if (url.pathname === '/v1/ingest/known') {
        st.known++;
        const items = JSON.parse(body.toString()).items;
        return send(200, {
          known: items.map((/** @type {any} */ i) => st.stored.get(i.owner_date) === i.sha256),
        });
      }
      if (url.pathname === '/v1/ingest') {
        if (st.failIngest === 'history')
          return send(403, {
            error: 'history_limit',
            reason: 'history_limit',
            fix_url: '/cloud/apps',
          });
        if (st.failIngest) return send(st.failIngest, { error: 'quota_exceeded' });
        const nl = body.indexOf(10);
        const manifest = JSON.parse(body.subarray(0, nl).toString());
        const bytes = body.subarray(nl + 1);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
        assert.equal(manifest.platform, 'macos');
        st.stored.set(manifest.owner_date, manifest.sha256);
        st.uploads.push({
          date: manifest.owner_date,
          kind: String(req.headers['myselfmd-upload']),
          partial: manifest.completeness.type === 'partial',
        });
        return send(200, { outcome: 'accepted' });
      }
      send(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const address = server.address();
  const origin = `http://127.0.0.1:${address && typeof address === 'object' ? address.port : 0}`;
  return { st, origin, close: () => server.close() };
}

/** A fictional Mac day file. @param {string} date @param {boolean} partial @param {number} n */
const macDay = (date, partial, n) =>
  serializeDeviceDay(
    { id: 'mac-sample', name: 'Sample Mac', platform: 'macos', kind: 'computer' },
    date,
    'UTC',
    Array.from({ length: n }, (_, i) => ({
      type: /** @type {const} */ ('applications'),
      source: /** @type {const} */ ('native-usage'),
      start: `${date}T0${i}:00:00.000Z`,
      end: `${date}T0${i + 1}:00:00.000Z`,
      native: {
        identifier: 'Notes',
        displayName: 'Notes',
        durationMs: 30 * M,
        granularity: /** @type {const} */ ('hourly-aggregate'),
        deviceName: 'Sample Mac',
      },
    })),
    { partial, now: new Date(`${date}T12:00:00Z`) },
  );

await test('myself.md: browser sign-in on 127.0.0.1, connect, dedupe, stop when signed out, disconnect', async () => {
  const fake = await fakeMyself();
  const dir = join(tmp, 'myself');
  /** @type {Record<string,string|null>} */
  const days = {};
  /** @type {string[]} */
  const opened = [];
  const myself = new MyselfDesktop({
    dir,
    origin: fake.origin,
    safe: null,
    device: () => ({ id: 'mac-sample', name: 'Sample Mac' }),
    proof: () => ({ store: 'dev' }),
    retryMs: 1,
    // The "browser": check the request, then come back to the app's listener with a code.
    open: async (url) => {
      opened.push(url);
      const u = new URL(url);
      const q = u.searchParams;
      assert.equal(q.get('client_id'), 'screentime-desktop');
      assert.equal(q.get('code_challenge_method'), 'S256');
      assert.equal(q.get('kc_idp_hint'), 'apple');
      assert.match(q.get('redirect_uri') ?? '', /^http:\/\/127\.0\.0\.1:\d+\/oauth$/);
      fake.st.challenge = q.get('code_challenge');
      const back = new URL(q.get('redirect_uri') ?? '');
      back.searchParams.set('code', 'code-1');
      back.searchParams.set('state', q.get('state') ?? '');
      const page = await fetch(back);
      assert.match(await page.text(), /Connected to myself\.md/);
    },
    ownDay: async (date) => days[date] ?? null,
  });
  assert.equal(await myself.isConnected('auto-1'), false);
  const notConnected = await myself.send(
    'auto-1',
    [{ date: '2026-03-01', partial: false }],
    'scheduled',
  );
  assert.equal(notConnected[0]?.outcome, 'failed');
  const summary = await myself.connect(
    { id: 'auto-1', name: 'Daily to myself.md', schedule: 'Every day' },
    'apple',
  );
  assert.equal(summary.email, 'sample@myself.invalid');
  assert.equal(opened.length, 1);
  assert.deepEqual(/** @type {any} */ (fake.st.connectBody)?.device, {
    id: 'mac-sample',
    name: 'Sample Mac',
    platform: 'macos',
  });
  assert.equal(/** @type {any} */ (fake.st.connectBody)?.purchase?.store, 'test');
  assert.ok(await myself.isConnected('auto-1'));
  assert.ok(
    !(await readFile(join(dir, 'myselfmd.json'), 'utf8')).includes('at-1'),
    'no token kept',
  );

  days['2026-03-01'] = macDay('2026-03-01', false, 2);
  days['2026-03-02'] = macDay('2026-03-02', true, 1);
  days['2026-02-28'] = null; // never recorded
  const first = await myself.send(
    'auto-1',
    [
      { date: '2026-02-28', partial: false },
      { date: '2026-03-01', partial: false },
      { date: '2026-03-02', partial: true },
    ],
    'scheduled',
  );
  assert.deepEqual(
    first.map((r) => [r.date, r.outcome]),
    [
      ['2026-02-28', 'empty'],
      ['2026-03-02', 'sent'],
      ['2026-03-01', 'sent'],
    ],
  );
  assert.deepEqual(
    fake.st.uploads.map((u) => [u.date, u.partial]),
    [
      ['2026-03-02', true],
      ['2026-03-01', false],
    ],
  );
  // Refresh today: unchanged bytes are a `known` answer, not an upload; changed ones go up.
  const again = await myself.send('auto-1', [{ date: '2026-03-02', partial: true }], 'refresh');
  assert.equal(again[0]?.outcome, 'unchanged');
  days['2026-03-02'] = macDay('2026-03-02', true, 2);
  const changed = await myself.send('auto-1', [{ date: '2026-03-02', partial: true }], 'refresh');
  assert.equal(changed[0]?.outcome, 'sent');
  assert.equal(fake.st.uploads.length, 3);
  assert.equal(fake.st.uploads[2]?.kind, 'scheduled');
  // Storage full stops the run: every remaining day fails with the same message and fix.
  fake.st.failIngest = 403;
  days['2026-02-27'] = macDay('2026-02-27', false, 1);
  days['2026-02-26'] = macDay('2026-02-26', false, 1);
  const full = await myself.send(
    'auto-1',
    [
      { date: '2026-02-26', partial: false },
      { date: '2026-02-27', partial: false },
    ],
    'backfill',
  );
  assert.ok(full.every((r) => r.outcome === 'failed' && r.failure.fix.kind === 'storage'));
  // Older than the plan's history: a 403 history_limit fails the run, with myself.md to open.
  fake.st.failIngest = 'history';
  const old = await myself.send('auto-1', [{ date: '2026-02-27', partial: false }], 'backfill');
  assert.equal(old[0]?.outcome === 'failed' && old[0].failure.fix.kind, 'plan');
  fake.st.failIngest = null;
  assert.equal((await myself.status('auto-1')).usedBytes, 4096);
  await myself.disconnect('auto-1');
  assert.equal(fake.st.deleted, 1);
  assert.equal(await myself.isConnected('auto-1'), false);
  const out = await myself.send('auto-1', [{ date: '2026-03-01', partial: false }], 'manual');
  assert.equal(out[0]?.outcome === 'failed' && out[0].failure.fix.kind, 'signin');
  // A second sign-in replaces one still waiting for its browser.
  const stuck = new MyselfDesktop({
    dir,
    origin: fake.origin,
    safe: null,
    device: () => ({ id: 'mac-sample', name: 'Sample Mac' }),
    proof: () => ({ store: 'dev' }),
    open: () => {},
    ownDay: async () => null,
  });
  const waiting = stuck.connect({ id: 'auto-2', name: 'x', schedule: 'y' });
  await new Promise((r) => setTimeout(r, 20));
  stuck.cancelSignIn();
  await assert.rejects(waiting, /cancelled/);
  fake.close();
});

await test('myself.md automations: refresh today, history once, any device sends its own days', async () => {
  const data = join(tmp, 'myself-auto');
  const store = new SettingsStore(data, defaultDesktopSettings('m', 'Mac'));
  await store.load();
  const start = Date.parse('2026-03-02T08:00:00');
  await store.update((s) => {
    s.entitlement.pro = true;
    s.export.runsHere = false; // the phone writes the notes; this Mac still sends its own days
  });
  await store.update(settingsChange({ type: 'automationNew' }));
  const id = store.value.export.automations[0]?.id ?? '';
  assert.throws(() => settingsChange({ type: 'automationDestination', id, kind: 'elsewhere' }));
  await store.update(settingsChange({ type: 'automationDestination', id, kind: 'myselfmd' }));
  await store.update((s) => {
    const a = s.export.automations[0];
    if (!a) throw new Error('no automation');
    assert.equal(a.destination, 'myselfmd');
    assert.ok(a.historyFrom, 'history is on the first time');
    a.historyFrom = '2026-02-27';
    a.account = 'sample@myself.invalid';
    a.state.enabledAt = start - 24 * H;
    a.state.handledThrough = start - 20 * H;
    a.schedule.refreshToday = true;
    a.schedule.refreshMinutes = 60;
  });
  /** @type {{days:string[],kind:string}[]} */
  const sent = [];
  let failHistory = true;
  const exporter = new Exporter({
    settings: () => store.value,
    update: (c) => store.update(c),
    read: async () => ({ days: [], pending: [] }),
    flush: async () => {},
    notify: () => {},
    myself: {
      send: async (_id, days, kind) => {
        sent.push({ days: days.map((d) => d.date), kind });
        return days.map((d) =>
          kind === 'backfill' && failHistory
            ? {
                date: d.date,
                partial: d.partial,
                outcome: /** @type {const} */ ('failed'),
                failure: {
                  error: '401',
                  reason: 'signed_out',
                  message: 'Not sent: signed out of myself.md.',
                  fix: { kind: /** @type {const} */ ('signin'), url: null },
                  retry: false,
                },
              }
            : { date: d.date, partial: d.partial, outcome: /** @type {const} */ ('sent') },
        );
      },
    },
  });
  assert.deepEqual(exporter.blocked(true, store.value.export.automations[0]), []);
  await exporter.tick(start + 2 * H); // 10:00
  assert.deepEqual(sent[0], { days: ['2026-02-27', '2026-02-28', '2026-03-01'], kind: 'backfill' });
  assert.ok(store.value.export.automations[0]?.historyFrom, 'kept after a failure');
  assert.deepEqual(store.value.export.automations[0]?.state.failed, {}, 'history retries itself');
  const failedRun = store.value.export.history.find((r) => !r.ok);
  assert.equal(failedRun?.fix?.kind, 'signin');
  assert.equal(failedRun?.reason, 'backfill');
  // Then the 9:00 run (yesterday) and today's refresh, both to myself.md.
  assert.ok(
    sent.some((x) => x.days.includes('2026-03-02') && x.kind !== 'backfill'),
    'refresh today',
  );
  const count = sent.length;
  await exporter.tick(start + 2 * H + 30 * M);
  assert.equal(sent.length, count, 'history waits an hour; refresh waits its interval');
  failHistory = false;
  await exporter.tick(start + 3 * H + 5 * M);
  assert.equal(store.value.export.automations[0]?.historyFrom, null, 'history sent once');
  assert.ok(sent.slice(count).some((x) => x.kind === 'backfill'));
  assert.ok(
    sent.slice(count).some((x) => x.days.includes('2026-03-02')),
    'refreshed again',
  );
  // Leaving myself.md clears its account and history.
  await store.update(settingsChange({ type: 'automationDestination', id, kind: 'folder' }));
  assert.equal(store.value.export.automations[0]?.account, '');
  await store.update((s) => void (s.entitlement.pro = false));
  assert.throws(() =>
    settingsChange({ type: 'automationDestination', id, kind: 'myselfmd' })(store.value),
  );
});

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log('desktop: ok');
