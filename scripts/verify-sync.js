import assert from 'node:assert/strict';
import { focusSessions } from '../core/focus-sessions.js';
import {
  deviceDayPath,
  deviceId,
  parseDeviceDay,
  parseDeviceSettings,
  serializeDeviceDay,
  serializeDeviceSettings,
  sessionRecords,
} from '../core/sync.js';
import { viewOnlyDevices } from '../core/multi-device.js';
import {
  combineDay,
  combinedCsv,
  combinedJson,
  combinedMarkdown,
  splitExact,
} from '../core/combined.js';
import { localDays, localHourSlots } from '../core/days.js';

const S = 1000,
  M = 60 * S,
  H = 60 * M;

// focusSessions: switching, pause/resume, exclusion, clipping, minimum length.
/** @param {number} t @param {string} id */
const focus = (t, id) => ({
  kind: /** @type {const} */ ('focus'),
  timeMs: t,
  identifier: id,
  name: id,
});
/** @param {number} t @param {string} reason */
const pause = (t, reason) => ({ kind: /** @type {const} */ ('pause'), timeMs: t, reason });
/** @param {number} t */
const resume = (t) => ({ kind: /** @type {const} */ ('resume'), timeMs: t, reason: 'active' });
const ev = [
  focus(0, 'code'),
  focus(10 * M, 'chrome'),
  focus(10 * M + 500, 'chrome'),
  pause(20 * M, 'idle'),
  focus(25 * M, 'slack'), // focus while paused only changes what resumes
  resume(30 * M),
  focus(40 * M, 'bank'),
  focus(45 * M, 'code'), // only 0.4 s in front: dropped
  focus(45 * M + 400, 'mail'),
  focus(50 * M, 'code'),
];
const sessions = focusSessions(ev, 5 * M, 60 * M, {
  granularity: 'foreground-session',
  excluded: new Set(['bank']),
});
assert.deepEqual(
  sessions.map((s) => [
    s.identifier,
    Math.round(s.startMs / S),
    Math.round(s.endMs / S),
    s.endReason,
  ]),
  [
    ['code', 300, 600, 'switch'],
    ['chrome', 600, 1200, 'idle'],
    ['slack', 1800, 2400, 'switch'],
    ['excluded', 2400, 2700, 'switch'],
    ['mail', 2700, 3000, 'switch'],
    ['code', 3000, 3600, 'open'],
  ],
  'A 0.4 s focus on code is dropped; mail then runs to the next switch',
);
assert.equal(sessions[3]?.name, 'Excluded');
assert.ok(
  sessions.every((s, i) => i === 0 || (sessions[i - 1]?.endMs ?? 0) <= s.startMs),
  'Sessions never overlap',
);
assert.deepEqual(focusSessions(ev, 10, 10, { granularity: 'x' }), []);
assert.deepEqual(
  focusSessions([...ev].reverse(), 5 * M, 60 * M, {
    granularity: 'foreground-session',
    excluded: new Set(['bank']),
  }),
  sessions,
);

// Device ids and paths.
assert.equal(deviceId("Cody's MacBook Pro", 'AB12-cd34'), 'cody-s-macbook-pro-ab12cd34');
assert.equal(deviceDayPath('mac-1', '2026-11-26'), 'devices/mac-1/2026-11-26.json');
assert.throws(() => deviceDayPath('../x', '2026-11-26'));
assert.throws(() => deviceDayPath('mac', '2026-11-26/../../x'));

// Round trip and validation.
const days = localDays('2026-03-02', 1);
const day = days[0];
assert.ok(day);
const slots = localHourSlots(days);
const base = Date.parse(day.start);
const mac = {
  id: 'macbook-pro-1',
  name: 'MacBook Pro',
  platform: /** @type {const} */ ('macos'),
  kind: /** @type {const} */ ('computer'),
};
const phone = {
  id: 'iphone-1',
  name: 'iPhone',
  platform: /** @type {const} */ ('ios'),
  kind: /** @type {const} */ ('phone'),
};
const macRecords = sessionRecords(
  focusSessions(
    [focus(base + 9 * H + 30 * M, 'code'), pause(base + 11 * H, 'idle')],
    base,
    base + 24 * H,
    {
      granularity: 'foreground-session',
    },
  ),
  { type: 'sessions', source: 'desktop-app', deviceName: 'MacBook Pro' },
);
const siteRecords = sessionRecords(
  focusSessions(
    [focus(base + 10 * H, 'github.com'), pause(base + 10 * H + 20 * M, 'blur')],
    base,
    base + 24 * H,
    {
      granularity: 'tab-session',
    },
  ),
  { type: 'websites', source: 'extension:chrome', deviceName: 'MacBook Pro', browser: 'chrome' },
);
const macText = serializeDeviceDay(mac, day.date, 'UTC', [...macRecords, ...siteRecords], {
  partial: false,
  now: new Date(base + 25 * H),
});
const parsed = parseDeviceDay(macText);
assert.ok(parsed);
assert.equal(parsed.dropped, 0);
assert.equal(parsed.day.records.length, 2);
assert.equal(parseDeviceDay('{"format":"other"}'), null);
assert.equal(parseDeviceDay('not json'), null);
const bad = JSON.parse(macText);
bad.records.push({ type: 'evil', source: 'x', start: 'a', end: 'b', native: {} });
assert.equal(parseDeviceDay(JSON.stringify(bad))?.dropped, 1);

// Exact sessions split at hour boundaries; aggregates do not.
const split = splitExact(macRecords, slots);
assert.deepEqual(
  split.map((r) => /** @type {{durationMs:number}} */ (r.native).durationMs / M),
  [30, 60],
);

// Phone hourly aggregates, including a copy of the Mac from Screen Time.
/** @param {string} id @param {number} h @param {number} minutes @param {string} deviceName */
const agg = (id, h, minutes, deviceName) => ({
  type: /** @type {const} */ ('applications'),
  source: 'native-usage',
  start: new Date(base + h * H).toISOString(),
  end: new Date(base + (h + 1) * H).toISOString(),
  native: {
    identifier: id,
    displayName: id,
    durationMs: minutes * M,
    granularity: 'hourly-aggregate',
    deviceName,
  },
});
const phoneDay = parseDeviceDay(
  serializeDeviceDay(
    phone,
    day.date,
    'UTC',
    [
      agg('Messages', 9, 20, "Cody's iPhone"),
      agg('Safari', 10, 10, "Cody's iPhone"),
      agg('Xcode', 9, 50, 'MacBook Pro'),
    ],
    { partial: true, now: new Date(base + 12 * H) },
  ),
)?.day;
assert.ok(phoneDay);

const combined = combineDay(day, slots, [phoneDay, parsed.day], 'computer');
assert.deepEqual(
  combined.devices.map((d) => [d.label, d.minutes]),
  [
    ['MacBook Pro', 90],
    ['iPhone', 30],
  ],
);
assert.equal(combined.combinedMinutes, 120, 'Adds devices; browser sites are not added again');
assert.deepEqual(combined.duplicates, [
  { phone: 'iPhone', computer: 'MacBook Pro', dropped: 'phone' },
]);
assert.equal(combined.devices[0]?.sites?.minutes, 20);
assert.equal(combined.sites[0]?.name, 'github.com');
assert.equal(combined.partial, true);
assert.deepEqual(
  combined.devices[0]?.apps?.hours
    .filter((h) => h.minutes !== null)
    .map((h) => [h.hour, h.minutes]),
  [
    [9, 30],
    [10, 60],
  ],
);

const phoneWins = combineDay(day, slots, [phoneDay, parsed.day], 'phone');
assert.deepEqual(
  phoneWins.devices.map((d) => [d.label, d.minutes]),
  [
    ['iPhone', 30],
    ['MacBook Pro (from iPhone)', 50],
  ],
  "phone mode drops the computer's own file and keeps the phone's copy of it",
);
const both = combineDay(day, slots, [phoneDay, parsed.day], 'both');
assert.deepEqual(
  both.devices.map((d) => [d.label, d.minutes]),
  [
    ['MacBook Pro', 90],
    ['iPhone', 30],
    ['MacBook Pro (from iPhone)', 50],
  ],
);

assert.equal(both.combinedMinutes, 120, "'both' shows the duplicate copy but never adds it");
// A day without the Mac's own file: the phone's copy of the Mac is listed, not dropped.
assert.deepEqual(
  combineDay(day, slots, [phoneDay], 'computer').devices.map((d) => [d.label, d.minutes]),
  [
    ['iPhone', 30],
    ['MacBook Pro (from iPhone)', 50],
  ],
  "with no Mac file, the phone's copy of the Mac is shown separately",
);
// An empty file from the computer doesn't count as the computer being present.
const emptyMac = { ...parsed.day, records: [] };
assert.deepEqual(
  combineDay(day, slots, [phoneDay, emptyMac], 'computer').devices.map((d) => [d.label, d.minutes]),
  [
    ['iPhone', 30],
    ['MacBook Pro (from iPhone)', 50],
  ],
);
// Other devices on the same Screen Time account (an iPad) are listed separately too.
const withIpad = parseDeviceDay(
  serializeDeviceDay(
    phone,
    day.date,
    'UTC',
    [agg('Messages', 9, 20, 'iPhone'), agg('Books', 9, 45, 'iPad')],
    { partial: false, now: new Date(base + 12 * H) },
  ),
)?.day;
assert.ok(withIpad);
assert.deepEqual(
  combineDay(day, slots, [withIpad], 'computer').devices.map((d) => [d.label, d.minutes]),
  [
    ['iPhone', 20],
    ['iPad (from iPhone)', 45],
  ],
  'the series named like the phone is the phone, even when another series is larger',
);

// Newest file per device wins; other days are ignored.
const older = { ...parsed.day, updatedAt: '2000-01-01T00:00:00.000Z', records: [] };
assert.equal(combineDay(day, slots, [older, parsed.day], 'computer').devices[0]?.minutes, 90);
assert.equal(
  combineDay(day, slots, [{ ...parsed.day, date: '1999-01-01' }], 'computer').devices.length,
  0,
);

const md = combinedMarkdown(combined, '2026-03-03T06:00:00.000Z');
assert.match(md, /combined_device_minutes: 120 # adds devices/);
assert.match(md, /## MacBook Pro · 1h 30m \(exact sessions\)/);
assert.match(md, /Websites \(inside MacBook Pro's time\): github.com 20m/);
assert.match(md, /No records for hours: .*\(unknown, not zero\)/);
assert.match(md, /iPhone also reported MacBook Pro; the phone's copy was left out/);
assert.equal(JSON.parse(combinedJson(combined, 'x')).devices.length, 2);
assert.match(combinedCsv(combined), /^date,device,kind,hour,identifier,name,minutes\n/);
assert.match(combinedCsv(combined), /MacBook Pro,website,10,github.com,github.com,20/);

console.log('sync: ok');

// Two iPhones on one Apple Account: each one's Screen Time also reports the other (same model),
// plus the Mac. Each phone marks only its own records (by its Screen Time name), syncs its own
// file, and the combined day counts every device once.
{
  const { markOwn, resolveOwn } = await import('../core/multi-device.js');
  /** @param {string} id @param {number} h @param {number} minutes @param {string} deviceName @param {string} model */
  const rec = (id, h, minutes, deviceName, model) => {
    const r = agg(id, h, minutes, deviceName);
    return { ...r, native: { ...r.native, deviceModel: model } };
  };
  // What Screen Time returns on either phone: both iPhones and the Mac.
  const report = [
    rec('Messages', 9, 20, 'Pro', 'iphone'),
    rec('Safari', 10, 10, 'Pro', 'iphone'),
    rec('Maps', 9, 40, 'Mini', 'iphone'),
    rec('Xcode', 9, 50, 'MacBook Pro', 'mac'),
  ];
  // Without a choice, two iPhone names are ambiguous and nothing is marked as this phone.
  const unsure = resolveOwn(report, 'iphone', '');
  assert.deepEqual(unsure, { name: null, ambiguous: true, candidates: ['Mini', 'Pro'] });
  assert.equal(
    markOwn(report, 'iphone').filter((r) => /** @type {any} */ (r.native).ownDevice).length,
    0,
  );
  // One iPhone name: no question needed.
  assert.equal(resolveOwn(report.slice(0, 2), 'iphone', '').name, 'Pro');
  // The user's choice wins, even before that device has time today.
  assert.equal(resolveOwn(report, 'iphone', 'Other').name, 'Other');
  /** @param {string} id @param {string} name */
  const phoneFile = (id, name) =>
    parseDeviceDay(
      serializeDeviceDay(
        { id, name, platform: 'ios', kind: 'phone' },
        day.date,
        'UTC',
        markOwn(report, 'iphone', name),
        { partial: true, now: new Date(base + 12 * H) },
      ),
    )?.day;
  const pro = phoneFile('pro-1', 'Pro');
  const mini = phoneFile('mini-1', 'Mini');
  assert.ok(pro && mini);
  const two = combineDay(day, slots, [pro, mini, parsed.day], 'computer');
  assert.deepEqual(
    two.devices.map((d) => [d.label, d.minutes, d.duplicate]),
    [
      ['MacBook Pro', 90, false],
      ['Mini', 40, false],
      ['Pro', 30, false],
    ],
    'Each iPhone once (its own file), the Mac once (its exact sessions)',
  );
  assert.equal(two.combinedMinutes, 160);
  assert.deepEqual(two.duplicates.map((d) => [d.phone, d.computer, d.dropped]).sort(), [
    ['Mini', 'MacBook Pro', 'phone'],
    ['Mini', 'Pro', 'phone'],
    ['Pro', 'MacBook Pro', 'phone'],
    ['Pro', 'Mini', 'phone'],
  ]);
  // Only one iPhone syncs: the other one stays visible through the syncing phone's copy.
  const alone = combineDay(day, slots, [pro, parsed.day], 'computer');
  assert.deepEqual(
    alone.devices.map((d) => [d.label, d.minutes, d.duplicate]),
    [
      ['MacBook Pro', 90, false],
      ['Pro', 30, false],
      ['Mini (from Pro)', 40, false],
    ],
  );
  assert.equal(alone.combinedMinutes, 160);
  console.log('sync: two iPhones on one account ok');
}

// A phone without Screen Time data access writes no days; its settings file says what it is.
{
  const now = new Date('2026-11-27T12:00:00Z');
  /** @param {string} id @param {string} at @param {boolean} [about] */
  const file = (id, at, about = true) =>
    parseDeviceSettings(
      serializeDeviceSettings(
        id,
        {},
        now,
        {},
        about
          ? {
              info: { id, name: 'iPhone 13 Pro Max', platform: 'ios', kind: 'phone' },
              model: 'iPhone 13 Pro Max',
              viewOnly: true,
              seenAt: new Date(at),
            }
          : null,
      ),
    );
  const fresh = file('iphone-new00001', '2026-11-27T11:00:00Z');
  assert.ok(fresh?.about);
  assert.equal(fresh.about.info.name, 'iPhone 13 Pro Max');
  assert.equal(fresh.about.viewOnly, true);
  // Older files (and other devices' files) without `about` still parse, with about null.
  assert.equal(file('iphone-legacy01', '', false)?.about, null);
  // An `about` naming another device is ignored.
  const forged = JSON.parse(serializeDeviceSettings('iphone-a', {}, now));
  forged.about = {
    info: { id: 'iphone-b', name: 'X', platform: 'ios', kind: 'phone' },
    model: '',
    viewOnly: true,
    seenAt: now.toISOString(),
  };
  assert.equal(parseDeviceSettings(JSON.stringify(forged))?.about, null);
  // Reinstall: same phone, new id, old file left behind. One entry, the most recently seen.
  const old = file('iphone-old00001', '2026-11-20T11:00:00Z');
  const legacy = file('iphone-legacy01', '', false);
  const withDays = file('iphone-days0001', '2026-11-27T11:00:00Z');
  const all = [old, fresh, legacy, withDays].filter((s) => s !== null);
  const listed = viewOnlyDevices(all, ['iphone-days0001'], { id: 'iphone-self0001', name: 'Pro' });
  assert.deepEqual(
    listed.map((a) => a.info.id),
    ['iphone-new00001'],
  );
  // This phone never lists itself, nor its own file from before a reinstall (same name).
  assert.deepEqual(
    viewOnlyDevices(all, ['iphone-days0001'], { id: 'iphone-new00001', name: 'iPhone 13 Pro Max' }),
    [],
  );
  console.log('sync: view-only phones from settings ok');
}
