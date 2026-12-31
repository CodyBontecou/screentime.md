import assert from 'node:assert/strict';
import { usageSessions } from '../core/usage-sessions.js';
import { record } from '../core/record.js';
import { usageRecordGroups } from '../core/usage-groups.js';
import { attentionHours } from '../core/attention.js';
import { localDays, localHourSlots } from '../core/days.js';
import { screenTimeAppName } from '../core/screen-time-app-name.js';
import { daySummary, formatMinutes } from '../core/summary.js';
import { csv, dateTitle, exportFile, json, markdown } from '../core/format.js';
import {
  cadenceLabel,
  dueWork,
  emptyScheduleState,
  lookbackDays,
  nextOccurrence,
  occurrenceDays,
  windowLabel,
} from '../core/schedule.js';
import {
  defaultSchedule,
  defaultSettings,
  legacyAutomationId,
  maxAutomations,
  parseSchedule,
  parseSettings,
  safeSubfolder,
  validEndpoint,
} from '../core/settings.js';
import {
  daysToRead,
  dueAutomations,
  failedCount,
  firstSchedule,
  migrateStates,
  nextRun,
  startedState,
} from '../core/automations.js';
import {
  freeEntitlement,
  graceMs,
  lapseReason,
  phoneProRequired,
  planFor,
  proActive,
  proRequired,
  productIds,
  trialFromPeriod,
  trialLength,
  trialLengthDays,
  trialSpan,
  weeklyPrice,
  yearlySaving,
} from '../core/plans.js';
import { sampleRecords } from '../core/sample.js';
import {
  applyDeviceAction,
  keepsDay,
  managedDevices,
  mergeDeviceChoices,
  nicknames,
  parseDeviceAction,
  parseDeviceChoices,
  visibleDays,
} from '../core/device-list.js';
import { filterRecords, parseDeviceSettings, serializeDeviceSettings } from '../core/sync.js';
import {
  defaultPlaceSettings,
  exportAgeDays,
  fileDate,
  fileKind,
  folderReport,
  mergeVisits,
  parsePlaceSettings,
  parseWhereday,
  placeHours,
  placeIntervals,
  placeTotals,
  sumPlaceTotals,
} from '../core/places.js';

// Session reconstruction from Android activity events.
/** @param {import('../core/usage-sessions.js').UsageEvent['kind']} kind @param {number} timeMs @param {string} [identifier] @param {string} [activity] */
function event(kind, timeMs, identifier = 'reader', activity = '1') {
  return { kind, timeMs, identifier, activity };
}
const events = [
  event('resume', 5),
  event('resume', 6),
  event('pause', 25),
  event('resume', 30),
  event('resume', 35, 'reader', '2'),
  event('pause', 40),
  event('resume', 42, 'chat'),
  event('pause', 50, 'reader', '2'),
  event('screen-off', 60),
  event('pause', 65, 'unknown'),
  event('resume', 70),
  event('shutdown', 80),
  event('resume', 85),
  event('startup', 90),
  event('resume', 95),
];
const sessions = usageSessions(events, 10, 100);
assert.deepEqual(
  sessions.map((row) => [row.identifier, row.startMs, row.endMs, row.endReason]),
  [
    ['reader', 10, 25, 'pause'],
    ['reader', 30, 50, 'pause'],
    ['chat', 42, 60, 'screen-off'],
    ['reader', 70, 80, 'shutdown'],
    ['reader', 95, 100, 'query-boundary'],
  ],
);
assert.equal(sessions[0]?.startClipped, true);
assert.equal(sessions[0]?.observedStartMs, 5);
assert.equal(sessions[1]?.durationMs, 20, 'Multiple activities do not inflate time');
assert.deepEqual(usageSessions([event('pause', 20)], 10, 30), [], 'Unknown starts are omitted');
assert.deepEqual(usageSessions([event('resume', 10), event('pause', 10)], 10, 30), []);
assert.deepEqual(usageSessions(events, 100, 100), []);
assert.deepEqual(
  usageSessions([...events].reverse(), 10, 100),
  sessions,
  'Input order is irrelevant',
);
assert.equal(sessions[0]?.pickups, undefined, 'No unlock events: pickups are unknown');
const picked = usageSessions(
  [
    event('unlock', 5, 'android'),
    event('resume', 6, 'early'),
    event('pause', 8, 'early'),
    event('unlock', 12, 'android'),
    event('resume', 13, 'reader'),
    event('resume', 15, 'chat'),
    event('pause', 16, 'chat'),
    event('screen-off', 20),
    event('unlock', 30, 'android'),
    event('screen-off', 31),
    event('resume', 32, 'chat'),
  ],
  10,
  40,
);
assert.deepEqual(
  picked.map((row) => [row.identifier, row.startMs, row.pickups]),
  [
    ['reader', 13, 1],
    ['chat', 15, 0],
    ['chat', 32, 0],
  ],
  'A pickup counts once, on the first app after an unlock inside the query',
);

// Record envelope.
const r = record('applications', 'native-usage', { startMs: 0, endMs: 3600000, durationMs: 1 });
assert.equal(r.start, '1970-01-01T00:00:00.000Z');
assert.equal(r.end, '1970-01-01T01:00:00.000Z');
assert.equal(record('applications', 'x', {}).start, null);

// App names: OS label wins, fallback table only for bare identifiers, websites never guessed.
assert.equal(screenTimeAppName('com.burbn.instagram', 'Instagram!', 'applications'), 'Instagram!');
assert.equal(screenTimeAppName('com.burbn.instagram', '', 'applications'), 'Instagram');
assert.equal(screenTimeAppName('com.burbn.instagram', '', 'websites'), 'com.burbn.instagram');

// Grouping and hourly attention.
const days = localDays('2026-03-02', 1);
const slots = localHourSlots(days);
assert.equal(slots.length, 24);
const day = days[0];
assert.ok(day);
const base = Date.parse(day.start);
const hour = 3600000;
/** @param {string} id @param {number} h @param {number} minutes @param {Record<string,unknown>} [extra] */
const usage = (id, h, minutes, extra = {}) =>
  record('applications', 'native-usage', {
    identifier: id,
    displayName: id,
    startMs: base + h * hour,
    endMs: base + (h + 1) * hour,
    durationMs: minutes * 60000,
    granularity: 'hourly-aggregate',
    deviceName: 'Phone',
    ...extra,
  });
const rows = [
  usage('a', 9, 30),
  usage('b', 9, 10),
  usage('a', 9, 30), // duplicate
  usage('c', 10, 5),
  usage('c', 10, 7), // conflicting snapshot of the same interval
  record('applications', 'native-usage', {
    identifier: 'd',
    startMs: base + 9.5 * hour,
    endMs: base + 10.5 * hour,
    durationMs: 60000,
    granularity: 'hourly-aggregate',
    deviceName: 'Phone',
  }), // crosses an hour
  usage('e', 9, 120), // duration longer than interval: invalid
  usage('f', 11, 4, { deviceName: 'iPad' }), // separate series
];
const { counts, groups } = usageRecordGroups(days, rows);
assert.equal(counts.duplicates, 1);
assert.equal(counts.invalid, 1);
assert.equal(groups.size, 2);
const attention = attentionHours(days, rows, slots);
assert.equal(attention.series?.device, 'Phone', 'The largest series is chosen, never summed');
assert.equal(attention.otherSeries, 1);
assert.equal(attention.unallocated, 1, 'Hour-crossing records are not prorated');
assert.deepEqual(attention.cell(day.date, 9), {
  minutes: 40,
  apps: [
    { name: 'a', minutes: 30 },
    { name: 'b', minutes: 10 },
  ],
});
assert.deepEqual(attention.cell(day.date, 10), { minutes: null, apps: [] }, 'Conflicts dropped');
assert.deepEqual(attention.cell(day.date, 11), { minutes: null, apps: [] }, 'Missing is unknown');

// Day summaries: one series kept, hour-crossing records counted in total only.
const summary = daySummary(day, slots, rows, 'main');
const s0 = summary.series[0];
assert.ok(s0);
assert.equal(s0.device, 'Phone');
assert.equal(summary.otherSeries, 1, 'The iPad series is left out, not added');
assert.equal(s0.minutes, 41, 'a 30 + b 10 + d 1; duplicates, conflicts and invalid rows dropped');
assert.equal(s0.unallocated, 1);
assert.equal(s0.hours.find((h) => h.hour === 9)?.minutes, 40);
assert.equal(s0.hours.find((h) => h.hour === 3)?.minutes, null, 'No records means unknown');
assert.equal(s0.unknownHours.length, 23);
assert.equal(daySummary(day, slots, rows, 'each').series.length, 2);
assert.equal(daySummary(day, slots, [], 'main').series.length, 0);
assert.equal(formatMinutes(252), '4h 12m');
assert.equal(formatMinutes(38), '38m');
assert.equal(formatMinutes(null), '—');

// Pickups add up per app and per day; missing stays null.
const withPickups = [
  usage('a', 9, 10, { pickups: 2, notifications: 1 }),
  usage('a', 10, 5, { pickups: 3 }),
];
const ps = daySummary(day, slots, withPickups, 'main').series[0];
assert.equal(ps?.pickups, 5);
assert.equal(ps?.notifications, 1);
assert.equal(daySummary(day, slots, [usage('z', 9, 5)], 'main').series[0]?.pickups, null);

// Formats.
assert.equal(dateTitle('2026-11-26'), 'Thursday, Nov 26');
const note = {
  date: day.date,
  apps: summary,
  websites: null,
  include: { apps: true, websites: false, pickups: true, categories: false },
  partial: false,
  generatedAt: '2026-03-03T06:00:00.000Z',
  platform: 'ios',
};
const md = markdown(note);
assert.match(md, /^---\ndate: 2026-03-02\nscreen_time_minutes: 41\n/);
assert.match(md, /unknown_hours: \[0, 1, 2/);
assert.match(md, /\| 9a \| 40 \| a 30, b 10 \|/);
assert.match(md, /1 other device\(s\)/);
assert.doesNotMatch(md, /partial: true/);
const parsed = JSON.parse(json(note));
assert.equal(parsed.schema, 'screentime.md/day.v1');
assert.equal(parsed.apps[0].hours.find((/** @type {any} */ h) => h.hour === 3).minutes, null);
assert.equal(parsed.websites, undefined);
const table = csv(note).trim().split('\n');
assert.equal(table[0], 'date,kind,device,hour,identifier,name,category,minutes');
assert.equal(table.length, 3, 'header + a@9 + b@9; the hour-crossing record has no hour row');
assert.equal(exportFile(note, 'md').name, '2026-03-02.md');
assert.match(markdown({ ...note, apps: null }), /No screen-time records/);
assert.match(
  csv({ ...note, apps: daySummary(day, slots, [usage('x,"y', 9, 5)], 'main') }),
  /"x,""y"/,
);

// Schedule: yesterday at the set time, no backfill before enabling, catch-up, retry, refresh.
const sched = { ...defaultSchedule(), enabled: true };
const at = (/** @type {number} */ d, /** @type {number} */ h, m = 0) =>
  new Date(2026, 2, d, h, m).getTime();
const st = { ...emptyScheduleState(), enabledAt: at(2, 12), handledThrough: at(2, 12) };
assert.deepEqual(dueWork(sched, st, at(3, 5)).days, [], 'Before 6:00 nothing is due');
assert.deepEqual(
  dueWork(sched, st, at(3, 6, 1)).days.map((d) => d.date),
  ['2026-03-02'],
);
assert.deepEqual(dueWork(sched, { ...st, handledThrough: at(3, 6) }, at(3, 23)).days, []);
assert.deepEqual(
  dueWork(sched, st, at(6, 7)).days.map((d) => d.date),
  ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'],
  'Missed runs catch up',
);
assert.equal(dueWork(sched, st, at(6, 7)).through, at(6, 6));
assert.deepEqual(dueWork({ ...sched, enabled: false }, st, at(6, 7)).days, []);
const retry = dueWork(
  sched,
  { ...st, handledThrough: at(3, 6), failed: { '2026-02-27': 'x' } },
  at(3, 9),
);
assert.deepEqual(retry.days, [{ date: '2026-02-27', partial: false, reason: 'retry' }]);
const refresh = dueWork(
  { ...sched, refreshToday: true },
  { ...st, handledThrough: at(3, 6), lastRefreshAt: at(3, 8) },
  at(3, 10, 30),
);
assert.deepEqual(refresh.days, [{ date: '2026-03-03', partial: true, reason: 'refresh' }]);
assert.deepEqual(
  dueWork(
    { ...sched, refreshToday: true },
    { ...st, handledThrough: at(3, 6), lastRefreshAt: at(3, 9) },
    at(3, 10),
  ).days,
  [],
);
const weekly = { ...sched, repeat: /** @type {'weekly'} */ ('weekly'), weekday: 1 };
assert.deepEqual(occurrenceDays(weekly, at(9, 6)), [
  '2026-03-02',
  '2026-03-03',
  '2026-03-04',
  '2026-03-05',
  '2026-03-06',
  '2026-03-07',
  '2026-03-08',
]);
assert.equal(dueWork(weekly, st, at(8, 23)).days.length, 0, 'Weekly waits for Monday');
assert.equal(dueWork(weekly, st, at(9, 6)).days.length, 7);
assert.equal(nextOccurrence(sched, at(3, 7)), at(4, 6));
assert.equal(nextOccurrence(weekly, at(3, 7)), at(9, 6));
assert.equal(nextOccurrence({ ...sched, enabled: false }, at(3, 7)), null);

// Custom cadence (every N days/weeks/months from a start day), days per run, include today and
// the refresh interval, as in Health.md.
const custom = (/** @type {Partial<typeof sched>} */ c) =>
  /** @type {typeof sched} */ ({ ...sched, repeat: 'custom', anchor: '2026-03-02', ...c });
const every3 = custom({ every: 3, unit: 'day' });
assert.equal(nextOccurrence(every3, at(1, 7)), at(2, 6), 'Nothing before the start day');
assert.equal(nextOccurrence(every3, at(2, 7)), at(5, 6));
assert.deepEqual(occurrenceDays(every3, at(5, 6)), ['2026-03-02', '2026-03-03', '2026-03-04']);
assert.deepEqual(dueWork(every3, st, at(4, 23)).days, [], 'Not due between runs');
assert.equal(dueWork(every3, st, at(5, 6)).days.length, 3);
assert.equal(cadenceLabel(every3), 'Every 3 days');
const fortnight = custom({ every: 2, unit: 'week' });
assert.equal(nextOccurrence(fortnight, at(2, 7)), at(16, 6));
assert.equal(lookbackDays(fortnight), 14);
assert.equal(windowLabel(fortnight), 'The previous 14 days');
const monthly = custom({ every: 1, unit: 'month', anchor: '2026-01-31' });
assert.equal(nextOccurrence(monthly, at(1, 7)), at(31, 6), 'Short months clamp to their last day');
assert.equal(
  nextOccurrence(monthly, new Date(2026, 1, 1).getTime()),
  new Date(2026, 1, 28, 6).getTime(),
);
assert.equal(lookbackDays(monthly, at(31, 6)), 31, 'A monthly run covers the month since the last');
assert.equal(windowLabel(monthly), 'Every day since the last run');
const twoDays = { ...sched, lookbackDays: 2 };
assert.deepEqual(occurrenceDays(twoDays, at(3, 6)), ['2026-03-01', '2026-03-02']);
assert.equal(windowLabel(twoDays), 'The previous 2 days');
const withToday = { ...sched, includeToday: true };
assert.deepEqual(occurrenceDays(withToday, at(3, 6)), ['2026-03-02', '2026-03-03']);
assert.deepEqual(dueWork(withToday, st, at(3, 6, 1)).days, [
  { date: '2026-03-02', partial: false, reason: 'scheduled' },
  { date: '2026-03-03', partial: true, reason: 'scheduled' },
]);
assert.deepEqual(
  dueWork(withToday, st, at(5, 7)).days.map((d) => [d.date, d.partial]),
  [
    ['2026-03-02', false],
    ['2026-03-03', false],
    ['2026-03-04', false],
    ['2026-03-05', true],
  ],
  "A caught-up run's own day is complete by now; only today is partial",
);
const halfHourly = { ...sched, refreshToday: true, refreshMinutes: 30 };
const refreshed = { ...st, handledThrough: at(3, 6), lastRefreshAt: at(3, 9) };
assert.equal(dueWork(halfHourly, refreshed, at(3, 9, 29)).days.length, 0);
assert.equal(dueWork(halfHourly, refreshed, at(3, 9, 30)).days.length, 1);

// Settings parsing and validation.
assert.deepEqual(parseSettings(null), defaultSettings());
assert.equal(parseSettings({ devices: 'every', conflict: 'merge' }).devices, 'main');
assert.equal(parseSchedule({ minuteOfDay: 9999 }).minuteOfDay, 360);
{
  // Settings saved before custom schedules keep working; bad values fall back.
  const old = parseSchedule({ enabled: true, repeat: 'weekly', weekday: 3 });
  assert.equal(old.lookbackDays, null);
  assert.equal(old.refreshMinutes, 120);
  assert.equal(old.includeToday, false);
  const bad = parseSchedule({
    repeat: 'hourly',
    every: 0,
    unit: 'year',
    anchor: 'soon',
    lookbackDays: 99,
    refreshMinutes: 7,
  });
  assert.equal(bad.repeat, 'daily');
  assert.equal(bad.every, 2);
  assert.equal(bad.unit, 'day');
  assert.equal(bad.anchor, null);
  assert.equal(bad.lookbackDays, null);
  assert.equal(bad.refreshMinutes, 120);
  const good = parseSchedule({
    repeat: 'custom',
    every: 4,
    unit: 'week',
    anchor: '2026-03-02',
    lookbackDays: 10,
    refreshMinutes: 30,
  });
  assert.deepEqual(
    [good.repeat, good.every, good.unit, good.anchor, good.lookbackDays, good.refreshMinutes],
    ['custom', 4, 'week', '2026-03-02', 10, 30],
  );
}
assert.equal(
  parseSettings({ destination: { subfolder: '../../etc' } }).destination.subfolder,
  'etc',
);
assert.equal(safeSubfolder('Screen Time'), 'Screen Time');
assert.ok(validEndpoint('https://example.com/ingest'));
assert.ok(validEndpoint('http://192.168.1.4:8080/x'));
assert.ok(!validEndpoint('http://192.168.1.4:8080/x', false));
assert.ok(validEndpoint('https://example.com/x', false));
assert.ok(!validEndpoint('http://example.com/x'));
assert.ok(!validEndpoint('ftp://example.com'));

// Plans: free tier gets one Markdown export to a folder.
const free = freeEntitlement();
assert.deepEqual(proRequired(free, 0, { formats: ['md'], destination: 'documents' }), []);
assert.deepEqual(proRequired(free, 1, { formats: ['md'], destination: 'documents' }), [
  'More than one export',
]);
assert.deepEqual(
  proRequired(free, 0, { scheduled: true, formats: ['json'], destination: 'endpoint' }),
  ['Scheduled exports', 'JSON and CSV', 'Your own endpoint'],
);
assert.deepEqual(
  proRequired({ ...free, pro: true }, 9, {
    scheduled: true,
    formats: ['csv'],
    destination: 'endpoint',
  }),
  [],
);
// Phone: a hard paywall. Without Pro only the onboarding's first Markdown note is allowed.
assert.deepEqual(
  phoneProRequired(free, { first: true, formats: ['md'], destination: 'documents' }),
  [],
);
assert.deepEqual(phoneProRequired(free, { formats: ['md'], destination: 'documents' }), [
  'Exports',
]);
assert.deepEqual(
  phoneProRequired(free, { first: true, formats: ['md'], destination: 'endpoint' }),
  ['Exports'],
);
assert.deepEqual(
  phoneProRequired(free, { scheduled: true, formats: ['md'], destination: 'vault' }),
  ['Scheduled exports'],
);
assert.deepEqual(
  phoneProRequired({ ...free, pro: true }, { formats: ['csv'], destination: 'endpoint' }),
  [],
);
assert.ok(!proActive(free, 0));
assert.ok(proActive({ ...free, pro: true, expiresAt: 1000 }, 1000 + graceMs));
assert.ok(!proActive({ ...free, pro: true, expiresAt: 1000 }, 1001 + graceMs));
assert.ok(proActive({ ...free, pro: true, plan: 'lifetime' }, Date.now()));
assert.equal(lapseReason(null), 'none');
assert.equal(lapseReason({ ...free, pro: true, trialEndsAt: 5 }), 'trial');
assert.equal(lapseReason({ ...free, pro: true, plan: 'yearly' }), 'subscription');
assert.equal(planFor(productIds.yearly), 'yearly');
assert.equal(planFor('other'), null);
// Trial lengths come from the store: App Store intro periods and Play's ISO billing periods.
assert.deepEqual(trialLength('week', '1'), { count: 7, unit: 'day' });
assert.deepEqual(trialLength('day', 3), { count: 3, unit: 'day' });
assert.deepEqual(trialLength('month', 1), { count: 1, unit: 'month' });
assert.equal(trialLength('empty', 1), null);
assert.equal(trialLength('day', 0), null);
assert.equal(trialLength('day', undefined), null);
assert.deepEqual(trialFromPeriod('P7D'), { count: 7, unit: 'day' });
assert.deepEqual(trialFromPeriod('P1W'), { count: 7, unit: 'day' });
assert.deepEqual(trialFromPeriod('P1M', 2), { count: 2, unit: 'month' });
assert.equal(trialFromPeriod('P1W2D'), null);
assert.equal(trialFromPeriod(null), null);
// The yearly price per week, in the store's own format; nothing when the text can't be read.
for (const [price, amount, week] of /** @type {[string,number|null,string][]} */ ([
  ['$29.99', 29.99, '$0.58'],
  ['29,99\u00a0€', 29.99, '0,58\u00a0€'],
  ['¥4,500', 4500, '¥87'],
  ['₹2,499.00', 2499, '₹48.06'],
  ['Rp 479.000', 479000, 'Rp 9.212'],
  ['$29.99', 39.99, ''],
  ['Sample price', null, ''],
  ['KWD 9.990', 9.99, ''],
  ['', 29.99, ''],
]))
  assert.equal(weeklyPrice(price, amount), week, price);
const usd = (/** @type {number|null} */ amount) => ({ amount, currency: 'USD' });
assert.equal(yearlySaving(usd(29.99), usd(2.99)), 80);
assert.equal(yearlySaving(usd(29.99), { amount: 2.99, currency: 'EUR' }), 0);
assert.equal(yearlySaving(usd(150), usd(2.99)), 0, 'too small to mention');
assert.equal(yearlySaving(usd(200), usd(2.99)), 0, 'yearly costs more');
assert.equal(yearlySaving(usd(null), usd(2.99)), 0);
assert.equal(trialSpan({ count: 7, unit: 'day' }), '7 days');
assert.equal(trialSpan({ count: 1, unit: 'month' }), '1 month');
assert.equal(trialLengthDays({ count: 14, unit: 'day' }), 14);
assert.equal(trialLengthDays({ count: 1, unit: 'month' }), 30);

// Sample data is fictional, hourly and never in the future.
const sample = sampleRecords('applications', base, base + 24 * hour, base + 12 * hour);
assert.ok(sample.length > 0);
assert.ok(sample.every((r) => /** @type {any} */ (r.native).fictional === true));
assert.ok(sample.every((r) => Date.parse(r.start ?? '') < base + 13 * hour));
assert.equal(daySummary(day, slots, sample, 'main').series[0]?.device, 'Sample iPhone');

// Found on a real iPhone: sub-minute apps, overlapping apps in one hour, unnamed bundle IDs.
const tiny = daySummary(
  day,
  slots,
  [usage('a', 9, 0.2), usage('b', 9, 61 / 2), usage('c', 9, 61 / 2)],
  'main',
);
const tinyNote = markdown({ ...note, apps: tiny });
assert.match(tinyNote, /\| a \| <1 \|/, 'Sub-minute time reads <1, not 0');
assert.match(tinyNote, /more than 60 minutes/, 'An hour over 60 minutes is explained');
assert.doesNotMatch(md, /more than 60 minutes/);
assert.equal(screenTimeAppName('com.apple.iBooks', '', 'applications'), 'Books');
assert.equal(
  screenTimeAppName('tech.isolated.screentime', undefined, 'applications'),
  'screentime.md',
);

console.log('core: ok');

// Shared names, categories and insights (phone and computer).
{
  const { siteName, isAdDomain, displayName, unnamed, parseAliases } =
    await import('../core/names.js');
  const { categoryFor } = await import('../core/categories.js');
  const { syncHealth, weekSummary, weekText, parseGoals, goalStatus, dueGoalAlerts } =
    await import('../core/insights.js');
  assert.equal(siteName('WWW.Example.com.'), 'example.com');
  assert.equal(siteName('m.youtube.com'), 'youtube.com');
  assert.equal(siteName('news.ycombinator.com'), 'news.ycombinator.com');
  assert.equal(siteName('www.co'), 'www.co');
  assert.ok(isAdDomain('googleads.g.doubleclick.net'));
  assert.ok(isAdDomain('imasdk.googleapis.com'));
  assert.ok(!isAdDomain('googleapis.com'));
  assert.ok(!isAdDomain('github.com'));
  assert.equal(
    displayName('com.thumble.ios', 'com.thumble.ios', { 'com.thumble.ios': ' Thumble ' }),
    'Thumble',
  );
  assert.equal(displayName('a.b.c', 'Name', {}), 'Name');
  assert.ok(unnamed('com.thumble.ios', 'com.thumble.ios'));
  assert.ok(!unnamed('com.thumble.ios', 'Thumble'));
  assert.ok(!unnamed('Safari', 'Safari'));
  assert.deepEqual(parseAliases({ a: ' x ', b: '', c: 3 }), { a: 'x' });
  assert.equal(
    categoryFor({ identifier: 'x', name: 'x', category: 'social', type: 'applications' }),
    'Social',
  );
  assert.equal(
    categoryFor({ identifier: 'com.apple.dt.Xcode', name: 'Xcode', type: 'sessions' }),
    'Productivity & Finance',
  );
  assert.equal(
    categoryFor({ identifier: 'unknown.id', name: 'Slack', type: 'sessions' }),
    'Social',
  );
  assert.equal(
    categoryFor({ identifier: 'old.reddit.com', name: 'old.reddit.com', type: 'websites' }),
    'Social',
  );
  assert.equal(
    categoryFor({ identifier: 'nowhere.example', name: 'x', type: 'websites' }),
    'Other',
  );
  assert.equal(
    categoryFor({ identifier: 'x', name: 'x', category: 'Réseaux sociaux', type: 'applications' }),
    'Réseaux sociaux',
  );
  const now = Date.parse('2026-11-27T12:00:00Z');
  assert.equal(syncHealth('2026-11-27T11:55:00Z', now).label, 'synced 5 min ago');
  assert.equal(syncHealth('2026-11-26T06:00:00Z', now).state, 'stale');
  assert.equal(syncHealth('2026-11-23T12:00:00Z', now).label, 'last synced 4 days ago');
  assert.equal(syncHealth(null, now).state, 'never');
  const day = (/** @type {string} */ date, /** @type {number} */ minutes) => ({
    date,
    minutes,
    categories: [
      { name: 'Social', minutes: minutes / 2 },
      { name: 'Other', minutes: minutes / 2 + 1 },
    ],
    apps: [{ name: 'Slack', minutes: minutes / 2 }],
  });
  const w = weekSummary([day('a', 120), day('b', 0), day('c', 240)], [day('p', 120)]);
  assert.deepEqual(
    [w.days, w.totalMinutes, w.dailyAverage, w.changePct, w.topCategory?.name, w.busiest?.date],
    [2, 360, 180, 50, 'Social', 'c'],
  );
  assert.match(
    weekText(w, 'all devices').body,
    /^3h 00m a day on all devices, 50% more than last week\./,
  );
  assert.match(weekText(weekSummary([], []), 'this iPhone').body, /No screen time/);
  const goals = parseGoals({ dailyMinutes: 180, categories: { Social: 60, Bad: 2 } });
  assert.deepEqual(goals, { dailyMinutes: 180, categories: { Social: 60 } });
  assert.deepEqual(goalStatus(150, 180), { pct: 83, state: 'near' });
  const alerts = dueGoalAlerts({
    date: '2026-11-27',
    minutes: 150,
    categories: [{ name: 'Social', minutes: 70 }],
    goals,
    sent: [],
    scope: 'all devices',
  });
  assert.deepEqual(
    alerts.map((a) => a.key),
    ['2026-11-27:total:near', '2026-11-27:cat:Social:over'],
  );
  assert.equal(
    dueGoalAlerts({
      date: '2026-11-27',
      minutes: 150,
      categories: [],
      goals,
      sent: alerts.map((a) => a.key),
      scope: 'x',
    }).length,
    0,
  );
}

// Website rows: one name per site, ad hosts dropped, categories filled for every device.
{
  const { usageRecordGroups } = await import('../core/usage-groups.js');
  const r = (/** @type {string} */ id, /** @type {string} */ type) =>
    record(/** @type {any} */ (type), 'test', {
      identifier: id,
      startMs: Date.parse('2026-11-27T10:00:00Z'),
      endMs: Date.parse('2026-11-27T11:00:00Z'),
      durationMs: 60000,
      granularity: 'hourly-aggregate',
      deviceName: 'Phone',
    });
  const { groups, counts } = usageRecordGroups(undefined, [
    r('www.Reddit.com', 'websites'),
    r('adx.g.doubleclick.net', 'websites'),
    r('com.tinyspeck.slackmacgap', 'sessions'),
  ]);
  const rows = [...groups.values()].flatMap((g) => g.rows);
  assert.deepEqual(
    rows.map((x) => [x.identifier, x.category]),
    [
      ['reddit.com', 'Social'],
      ['com.tinyspeck.slackmacgap', 'Social'],
    ],
  );
  assert.equal(counts.ads, 1);
}
console.log('core: names, categories, insights ok');

{
  const s = await import('../core/sync.js');
  const a = s.parseDeviceSettings(
    s.serializeDeviceSettings('mac-1', { x: 'Old', y: 'Why' }, new Date('2026-11-26T00:00:00Z')),
  );
  const b = s.parseDeviceSettings(
    s.serializeDeviceSettings('phone-1', { x: 'New', y: '' }, new Date('2026-11-27T00:00:00Z')),
  );
  assert.ok(a && b);
  assert.deepEqual(s.mergeAliases([b, a]), { x: 'New' });
  assert.equal(s.parseDeviceSettings('{"format":"nope"}'), null);
  assert.equal(s.deviceSettingsPath('mac-1'), 'settings/mac-1.json');
  console.log('core: device settings ok');
}

// Phone multi-device views: names on records, one view shape, backfill and nudge timing.
{
  const m = await import('../core/multi-device.js');
  const { combineDay } = await import('../core/combined.js');
  const { sampleComputerDay } = await import('../core/sample.js');
  const [day] = localDays('2026-11-26', 1);
  assert.ok(day);
  const slots = localHourSlots([day]);
  const at = (/** @type {number} */ h) => new Date(2026, 10, 26, h).getTime();
  const phoneRec = (/** @type {string} */ id, /** @type {number} */ h, /** @type {number} */ min) =>
    record('applications', 'native-usage', {
      identifier: id,
      displayName: id,
      startMs: at(h),
      endMs: at(h + 1),
      durationMs: min * 60000,
      granularity: 'hourly-aggregate',
      deviceName: 'Phone',
      deviceModel: 'iphone',
    });
  const raw = [phoneRec('com.thing.app', 9, 30), phoneRec('com.apple.MobileSMS', 10, 20)];
  const named = m.aliasRecords(raw, { 'com.thing.app': 'Thing' });
  assert.equal(/** @type {any} */ (named[0]?.native).displayName, 'Thing');
  assert.equal(named[1], raw[1], 'Records without a name are untouched');
  assert.equal(m.aliasRecords(raw, {}), raw);
  const own = m.markOwn(raw, 'iphone');
  assert.ok(own.every((r) => /** @type {any} */ (r.native).ownDevice === true));
  assert.equal(/** @type {any} */ (m.markOwn(raw, 'ipad')[0]?.native).ownDevice, undefined);

  const phone = {
    format: /** @type {const} */ ('screentime.md.device-day.v1'),
    device: /** @type {const} */ ({ id: 'phone-1', name: 'Phone', platform: 'ios', kind: 'phone' }),
    date: day.date,
    timezone: '',
    updatedAt: '2026-11-26T23:00:00.000Z',
    partial: false,
    records: own,
  };
  const mac = sampleComputerDay(day, Date.parse(day.end) + 1);
  const c = combineDay(day, slots, [phone, mac], 'computer');
  const all = m.combinedView(c);
  assert.equal(all.minutes, c.combinedMinutes);
  assert.equal(all.devices.length, 2);
  const macMinutes = c.devices.find((d) => d.key === mac.device.id)?.minutes ?? 0;
  assert.ok(macMinutes > 200, 'The sample Mac has exact sessions');
  assert.equal(
    Math.round((all.hours.reduce((s, h) => s + (h.minutes ?? 0), 0) / 10) * 10),
    Math.round((all.minutes ?? 0) / 10) * 10,
    'Hours add up to the combined total',
  );
  assert.equal(all.hours.find((h) => h.hour === 3)?.minutes, null, 'Unknown hours stay unknown');
  const one = m.deviceView(c, mac.device.id);
  assert.equal(one.minutes, macMinutes);
  assert.ok(one.categories.length > 0);
  assert.equal(m.seriesView(null, null).minutes, null);
  const week = m.weekItems([all, all], 'categories');
  assert.equal(week[0]?.minutes, Math.round((all.categories[0]?.minutes ?? 0) * 20) / 10);
  const total = m.dayTotal(day.date, all);
  assert.equal(total.minutes, all.minutes);

  const seen = m.seenDevices(
    [mac, { ...mac, date: '2026-11-25', updatedAt: '2026-11-25T10:00:00Z' }, phone],
    'phone-1',
  );
  assert.deepEqual(
    seen.map((x) => [x.device.id, x.days, x.latestDate]),
    [[mac.device.id, 2, day.date]],
  );

  assert.deepEqual(m.backfillDates('2026-03-02', 3), ['2026-03-02', '2026-03-01', '2026-02-28']);
  assert.equal(m.backfillDone([3, 0, 0], 3), false);
  assert.equal(m.backfillDone([3, 5, 0, 0, 0], 3), true);
  assert.equal(m.backfillDone([0, 0], 3), false);

  // Wed 2026-11-25 → the week's key is Monday 2026-11-23; before 9:00 on Monday it is not due.
  assert.equal(m.weeklyDue(new Date(2026, 10, 25, 12), ''), '2026-11-23');
  assert.equal(m.weeklyDue(new Date(2026, 10, 25, 12), '2026-11-23'), null);
  assert.equal(m.weeklyDue(new Date(2026, 10, 23, 8), '2026-11-16'), null);
  assert.equal(m.weeklyDue(new Date(2026, 10, 23, 9), '2026-11-16'), '2026-11-23');
  assert.deepEqual(m.pruneSent(['2026-11-20:total:near', '2026-11-26:total:over'], '2026-11-27'), [
    '2026-11-26:total:over',
  ]);
  assert.deepEqual(
    m.widgetProps({
      minutes: 125,
      categories: [
        { name: 'Other', minutes: 90 },
        { name: 'Social', minutes: 35 },
      ],
      scope: 'all devices',
      now: new Date(2026, 10, 27, 8, 5),
    }),
    { total: '2h 05m', topCategory: 'Social 35m', scope: 'all devices', updated: '08:05' },
  );
  console.log('core: multi-device views ok');
}

{
  const s = await import('../core/sync.js');
  // An older device writing later doesn't bring back a name changed elsewhere.
  const mac = s.parseDeviceSettings(
    s.serializeDeviceSettings('mac-1', { x: 'Old', z: 'Zed' }, new Date('2026-11-28T00:00:00Z'), {
      x: '2026-11-25T00:00:00Z',
      z: '2026-11-25T00:00:00Z',
    }),
  );
  const phone = s.parseDeviceSettings(
    s.serializeDeviceSettings('phone-1', { x: 'New', z: '' }, new Date('2026-11-26T00:00:00Z'), {
      x: '2026-11-26T00:00:00Z',
      z: '2026-11-26T00:00:00Z',
    }),
  );
  assert.ok(mac && phone);
  assert.deepEqual(s.mergeAliases([mac, phone]), { x: 'New' });
  console.log('core: per-name alias times ok');
}

{
  const { weekItems } = await import('../core/multi-device.js');
  const v = (/** @type {number} */ a, /** @type {number} */ b) =>
    /** @type {any} */ ({
      apps: [
        {
          key: 'Voxboard',
          identifier: 'x',
          name: 'Voxboard',
          minutes: a + b,
          detail: '',
          perDevice: [
            { label: 'iPhone', minutes: a },
            { label: 'Mac', minutes: b },
          ],
        },
      ],
    });
  const [w] = weekItems([v(60, 0), v(30, 45)], 'apps');
  assert.equal(w?.minutes, 135);
  assert.equal(w?.detail, 'iPhone 1h 30m · Mac 45m');
  console.log('core: week per-device chips ok');
}

{
  const { sampleRecords } = await import('../core/sample.js');
  const { resolveOwn, markOwn } = await import('../core/multi-device.js');
  const day = Date.parse('2026-11-27T00:00:00');
  const one = sampleRecords('applications', day, day + 86400000, day + 86400000);
  const two = sampleRecords('applications', day, day + 86400000, day + 86400000, {
    twoPhones: true,
  });
  assert.equal(
    markOwn(one, 'iphone').every((r) => /** @type {any} */ (r.native).ownDevice),
    true,
    'single fictional phone is always this phone',
  );
  const who = resolveOwn(two, 'iphone', '');
  assert.deepEqual(who.candidates, ['Sample iPhone', 'Sample iPhone mini']);
  assert.equal(who.ambiguous, true);
  const picked = markOwn(two, 'iphone', 'Sample iPhone mini').map((r) => {
    const n = /** @type {Record<string,unknown>} */ (r.native);
    return [n.deviceName, n.ownDevice === true];
  });
  assert.ok(picked.every(([name, own]) => own === (name === 'Sample iPhone mini')));
  console.log('core: sample two iPhones ok');
}

// Week/Month summaries and session insights.
{
  const { periodChange, periodSummary, sessionInsights } = await import('../core/period.js');
  const days = localDays('2026-11-25', 3);
  const slots = localHourSlots(days);
  const start = Date.parse(/** @type {string} */ (days[0]?.start));
  const H = 3600000;
  /** @param {string} key @param {string} kind @param {Partial<import('../core/combined.js').DeviceView>} rest @returns {import('../core/combined.js').DeviceView} */
  const dev = (key, kind, rest) => ({
    key,
    label: key,
    device: /** @type {any} */ ({ id: key, name: key, kind, platform: 'macos', model: '' }),
    via: null,
    duplicate: false,
    minutes: 0,
    granularity: 'foreground-session',
    apps: null,
    sites: null,
    running: null,
    sessions: [],
    siteSessions: [],
    updatedAt: '',
    partial: false,
    ...rest,
  });
  /** @param {string} date @param {import('../core/combined.js').DeviceView[]} devices @returns {import('../core/combined.js').CombinedDay} */
  const cday = (date, devices) => ({
    date,
    devices,
    combinedMinutes: devices.reduce((a, d) => a + d.minutes, 0),
    apps: [],
    running: [],
    sites: [],
    categories: [],
    duplicates: [],
    partial: false,
  });
  /** @param {number} minutes @param {{hour:number,minutes:number|null}[]} hours */
  const series = (minutes, hours, name = 'Mail') =>
    /** @type {any} */ ({
      minutes,
      apps: [{ identifier: name, name, category: '', minutes }],
      hours: hours.map((h) => ({ ...h, apps: [] })),
    });
  // Day 1: a Mac session 9:30–10:30 (split 30/30) and a phone hour; day 2: no files; day 3: phone only.
  const mac = dev('mac', 'computer', {
    minutes: 60,
    sessions: [{ startMs: start + 9.5 * H, endMs: start + 10.5 * H }],
    apps: series(60, []),
  });
  const phone = dev('phone', 'phone', {
    minutes: 20,
    granularity: 'hourly-aggregate',
    apps: series(
      20,
      [
        { hour: 9, minutes: 20 },
        { hour: 10, minutes: null },
      ],
      'mail',
    ),
  });
  const phone3 = dev('phone', 'phone', {
    minutes: 40,
    granularity: 'hourly-aggregate',
    apps: series(40, [{ hour: 9, minutes: 40 }], 'Chat'),
  });
  const list = [
    cday(days[0]?.date ?? '', [mac, phone]),
    cday(days[1]?.date ?? '', []),
    cday(days[2]?.date ?? '', [phone3]),
  ];
  const p = periodSummary(list, slots, 'all');
  assert.deepEqual(
    p.days.map((d) => [d.minutes, d.known]),
    [
      [80, true],
      [0, false],
      [40, true],
    ],
  );
  assert.equal(p.totalMinutes, 120);
  assert.equal(p.averageMinutes, 60, 'unknown days are left out of the average');
  assert.equal(p.peakHour, 9);
  assert.equal(p.peakHourMinutes, 30 + 20 + 40);
  assert.deepEqual(
    p.apps.map((a) => [a.name, a.minutes]),
    [
      ['Mail', 80],
      ['Chat', 40],
    ],
    'apps merge by name across devices',
  );
  const w0 = new Date(start).getDay(),
    w1 = new Date(start + 36 * H).getDay();
  assert.equal(p.heatmap[w0]?.[9], 50);
  assert.equal(p.heatmap[w0]?.[10], 30, "the phone's unknown hour adds nothing");
  assert.equal(p.heatmap[w0]?.[11], 0, 'a Mac hour with no session is zero');
  assert.equal(p.heatmap[w1]?.[9], null, 'a day without files is unknown');
  const onlyPhone = periodSummary(list, slots, 'phone');
  assert.equal(onlyPhone.totalMinutes, 60);
  assert.equal(onlyPhone.heatmap[w0]?.[11], null, "the phone's missing hours stay unknown");
  assert.equal(p.weekdays[w0], 80);
  assert.equal(p.weekdays[w1], null, 'a weekday with no known day is unknown');
  assert.equal(periodChange(120, 80), 0.5);
  assert.equal(periodChange(120, 0), null);

  const M = 60000;
  /** @param {string} id @param {number} s @param {number} e */
  const fs = (id, s, e, reason = 'focus') => ({
    identifier: id,
    name: id.toUpperCase(),
    startMs: start + s * M,
    endMs: start + e * M,
    durationMs: (e - s) * M,
    endReason: reason,
    granularity: 'foreground-session',
  });
  const i = sessionInsights([
    fs('code', 600, 630),
    fs('chat', 630, 632),
    fs('code', 632, 660, 'idle'),
    fs('code', 670, 680), // same app after a break: neither a switch nor a transition
    fs('chat', 690, 691), // after a 10 min gap: a break, not a switch
    { ...fs('excluded', 691, 700), name: '' },
  ]);
  assert.equal(i.count, 5, 'excluded sessions are left out');
  assert.equal(i.switches, 2);
  assert.deepEqual(i.transitions, [
    { from: 'CHAT', to: 'CODE', fromId: 'chat', toId: 'code', count: 1 },
    { from: 'CODE', to: 'CHAT', fromId: 'code', toId: 'chat', count: 1 },
  ]);
  assert.equal(i.longest?.identifier, 'code');
  assert.equal(i.longest?.durationMs, 30 * M);
  assert.equal(i.peakSwitchHour, 10);
  assert.equal(i.apps, 2);
  assert.deepEqual(
    i.byApp.map((a) => [a.identifier, a.count, a.totalMs / M, a.longestMs / M]),
    [
      ['code', 3, 68, 30],
      ['chat', 2, 3, 2],
    ],
  );
  assert.deepEqual(
    i.lengths.map((b) => b.count),
    [0, 2, 1, 1, 1, 0],
    '1 and 2 min → 1–5; 10 → 5–15; 28 → 15–30; 30 starts 30–60',
  );
  console.log('core: period summary and session insights ok');
}

// Overview: app-share slices, donut arcs and the insights strip.
{
  const { shareSlices, donutArcs, overviewInsights, peakHour, changePct, sharePct } =
    await import('../core/overview.js');
  const apps = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name, i) => ({
    name,
    minutes: 80 - i * 10,
  }));
  const slices = shareSlices([...apps, { name: 'tiny', minutes: 0.2 }]);
  assert.deepEqual(
    slices.map((s) => [s.name, s.slot]),
    [
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
      ['e', 4],
      ['f', 5],
      ['Other', 'other'],
    ],
    'top six by rank, the rest (not the sub-minute app) folded into Other',
  );
  assert.equal(slices.at(-1)?.minutes, 30, 'Other = g + h');
  assert.ok(Math.abs(slices.reduce((a, s) => a + s.share, 0) - 1) < 1e-9, 'shares add to 1');
  assert.deepEqual(shareSlices([]), []);
  assert.deepEqual(shareSlices([{ name: 'x', minutes: 0.1 }]), [], 'nothing over half a minute');
  const arcs = donutArcs([{ share: 0.5 }, { share: 0.5 }]);
  assert.ok(arcs[0] && arcs[1] && arcs[0].end < arcs[1].start, 'gap between neighbours');
  assert.equal(donutArcs([{ share: 1 }])[0]?.end, Math.PI * 2, 'one slice is a full ring');

  assert.deepEqual(
    peakHour([
      { hour: 1, minutes: null },
      { hour: 2, minutes: 5 },
      { hour: 3, minutes: 9 },
    ]),
    {
      hour: 3,
      minutes: 9,
    },
  );
  assert.equal(peakHour([{ hour: 1, minutes: null }]), null, 'unknown hours are never a peak');
  assert.equal(peakHour([{ hour: 7, minutes: 0.2 }]), null, 'a "0m" hour is not a peak');
  assert.equal(sharePct(0.58), '58%');
  assert.equal(sharePct(0.004), '<1%', 'a small share is not shown as 0%');
  assert.equal(sharePct(0), '0%');
  assert.equal(changePct(150, 100), 50);
  assert.equal(changePct(150, 0), null);
  assert.equal(changePct(null, 100), null);

  assert.deepEqual(
    overviewInsights({ scope: 'day', minutes: null }),
    [],
    'unknown day: no insights',
  );
  const today = overviewInsights({
    scope: 'day',
    today: true,
    minutes: 200,
    previousMinutes: 100,
    apps: [{ name: 'Mail', minutes: 50 }],
    categories: [
      { name: 'Other', minutes: 120 },
      { name: 'Productivity', minutes: 50 },
    ],
    peakHour: 9,
    peakHourMinutes: 40,
  });
  assert.deepEqual(
    today.map((i) => i.key),
    ['total', 'top-app', 'top-category', 'peak', 'apps'],
    'today is not compared with a finished day; Other is never the top category',
  );
  assert.equal(today[0]?.text, '3h 20m of screen time so far today');
  assert.equal(today[1]?.text, 'Mail is 25% of your screen time');
  assert.equal(today[3]?.text, 'Busiest hour: 9a–10a (40m)');
  const week = overviewInsights({
    scope: 'period',
    minutes: 600,
    days: 5,
    averageMinutes: 420,
    previousMinutes: 800,
    longest: { name: 'Xcode', minutes: 150 },
    lengths: [
      { label: 'Under 1 min', count: 40 },
      { label: '1–5 min', count: 12 },
    ],
    weekdays: [60, null, 300, 0, null, null, 120],
  });
  assert.deepEqual(
    week.map((i) => [i.key, i.tone]),
    [
      ['total', 'neutral'],
      ['change', 'positive'],
      ['average', 'negative'],
      ['longest', 'negative'],
      ['lengths', 'neutral'],
      ['busiest-weekday', 'neutral'],
      ['lightest-weekday', 'positive'],
    ],
  );
  assert.equal(week[1]?.text, '25% less than the period before');
  assert.equal(week[4]?.text, 'Most sessions are under 1 min long (40 sessions)');
  assert.equal(week[5]?.text, 'Tuesdays are your busiest: 5h 00m on average');
  assert.equal(
    week[6]?.text,
    'Sundays are your lightest: 1h 00m on average',
    'zero days are skipped',
  );
  console.log('core: overview slices and insights ok');
}

// Managing the device list: nicknames, archive and deleted files, merged across devices.
{
  /** @type {import('../core/sync.js').DeviceInfo} */
  const mac = { id: 'mac-1', name: 'MacBook Pro', platform: 'macos', kind: 'computer' };
  /** @type {import('../core/sync.js').DeviceInfo} */
  const ipad = { id: 'ipad-2', name: 'iPad', platform: 'ios', kind: 'phone' };
  const t = (/** @type {number} */ m) => new Date(Date.UTC(2026, 11, 2, 10, m));
  const renamed = applyDeviceAction(undefined, mac, { type: 'rename', nickname: 'Work' }, t(0));
  assert.equal(renamed.nickname, 'Work');
  const cleared = applyDeviceAction(
    renamed,
    mac,
    parseDeviceAction({ type: 'deleteFiles', today: '2026-12-31' }),
    t(1),
  );
  assert.equal(cleared.clearedBefore, '2027-01-01', 'Files go through the end of today');
  assert.equal(cleared.nickname, 'Work', 'Other choices stay');
  assert.throws(() => parseDeviceAction({ type: 'rename', nickname: 'x'.repeat(61) }));
  assert.throws(() => parseDeviceAction({ type: 'drop' }));

  // Settings files carry the choices; the newest entry per device wins, whichever file.
  const text = serializeDeviceSettings('phone-3', {}, t(2), {}, null, { 'mac-1': cleared });
  const fromPhone = parseDeviceSettings(text)?.devices ?? {};
  assert.deepEqual(fromPhone['mac-1'], cleared);
  const fromIpad = parseDeviceChoices({
    'mac-1': { nickname: 'Old', archived: true, clearedBefore: '', at: t(0).toISOString() },
    'ipad-2': { nickname: '', archived: true, clearedBefore: 'bad', at: t(3).toISOString() },
    'Bad Id': { at: t(3).toISOString() },
  });
  assert.equal(fromIpad['ipad-2']?.clearedBefore, '', 'Invalid dates are dropped');
  assert.ok(!('Bad Id' in fromIpad));
  const merged = mergeDeviceChoices([fromPhone, fromIpad]);
  assert.equal(merged['mac-1']?.nickname, 'Work');
  assert.equal(merged['mac-1']?.archived, false, 'The newer entry wins as a whole');
  assert.deepEqual(merged['mac-1']?.info, mac);
  assert.deepEqual(nicknames(merged), { 'mac-1': 'Work' });

  // Readers skip deleted days and archived devices, never this device's own.
  assert.equal(keepsDay(merged, 'mac-1', '2026-12-31'), false);
  assert.equal(keepsDay(merged, 'mac-1', '2027-01-01'), true);
  const day = (
    /** @type {import('../core/sync.js').DeviceInfo} */ device,
    /** @type {string} */ date,
  ) => ({ device, date });
  assert.deepEqual(
    visibleDays(
      [day(mac, '2026-12-30'), day(mac, '2027-01-02'), day(ipad, '2027-01-02')],
      merged,
      'phone-3',
    ).map((d) => `${d.device.id} ${d.date}`),
    ['mac-1 2027-01-02'],
  );
  assert.equal(visibleDays([day(ipad, '2027-01-02')], merged, 'ipad-2').length, 1);

  // The list: a device whose files are gone stays while not archived; an archived one stays in
  // the archive while it has files, and is gone once they are deleted too.
  const list = managedDevices([{ info: ipad, files: true }], merged, 'phone-3');
  assert.deepEqual(
    list.active.map((d) => [d.label, d.files]),
    [['Work', false]],
  );
  assert.deepEqual(
    list.archived.map((d) => d.id),
    ['ipad-2'],
  );
  const gone = mergeDeviceChoices([
    merged,
    {
      'ipad-2': applyDeviceAction(
        merged['ipad-2'],
        ipad,
        { type: 'delete', today: '2026-12-02' },
        t(4),
      ),
    },
  ]);
  const after = managedDevices([{ info: ipad, files: false }], gone, 'phone-3');
  assert.deepEqual(after.archived, []);
  assert.deepEqual(
    after.active.map((d) => d.id),
    ['mac-1'],
  );
  console.log('core: device list ok');
}

// Places from Whereday (core/places.js).
{
  const daySlots = slots.filter((x) => x.date === day.date);
  const at = (/** @type {number} */ h, m = 0) =>
    /** @type {number} */ (daySlots.find((x) => x.hour === h)?.start) + m * 60000;
  const iso = (/** @type {number} */ t) => new Date(t).toISOString();
  const file = JSON.stringify({
    exportDate: iso(at(21)),
    totalPoints: 3,
    points: [],
    visits: [
      // Arrived before midnight (yesterday's file has it too), left at 8:10.
      {
        arrivedAt: iso(at(0) - 3600000),
        departedAt: iso(at(8, 10)),
        locationName: 'Home',
        latitude: 1,
      },
      { arrivedAt: iso(at(8, 50)), departedAt: iso(at(14, 40)), locationName: 'Office' },
      { arrivedAt: iso(at(14, 52)), departedAt: iso(at(15, 5)), address: '1 Cafe St' },
      // Still there when Whereday exported at 9 PM.
      { arrivedAt: iso(at(18)), locationName: 'Home' },
      { arrivedAt: 'not a date', locationName: 'Broken' },
    ],
  });
  const parsedFile = parseWhereday(file);
  assert.ok(parsedFile.ok);
  if (!parsedFile.ok) throw new Error('unreachable');
  assert.equal(parsedFile.visits.length, 4, 'the visit without a valid arrival is dropped');
  assert.equal(parsedFile.visits[2]?.name, '1 Cafe St', 'address stands in for a missing name');
  assert.equal(parsedFile.visits[3]?.end, null);
  assert.ok(!('latitude' in /** @type {object} */ (parsedFile.visits[0])), 'no coordinates kept');
  assert.deepEqual(parseWhereday('{"exportDate":"x","points":[]}'), {
    ok: false,
    reason: 'no-visits',
  });
  assert.deepEqual(parseWhereday('a,b,c'), { ok: false, reason: 'json' });

  // The same visit from yesterday's file, still open there: the closed copy wins.
  const yesterday = [{ start: at(0) - 3600000, end: null, name: 'Home' }];
  const visits = mergeVisits([yesterday, parsedFile.visits]);
  assert.equal(visits.length, 4);
  assert.equal(visits[0]?.end, at(8, 10));

  // The open visit runs to the export (9 PM), not to midnight.
  const intervals = placeIntervals(visits, at(21));
  assert.equal(intervals.at(-1)?.end, at(21));
  // ...and never more than 12 hours.
  assert.equal(
    placeIntervals([{ start: at(1), end: null, name: 'X' }], at(23, 59))[0]?.end,
    at(13),
  );

  const hours = placeHours(daySlots, intervals);
  const label = (/** @type {number} */ h) => {
    const x = hours.find((p) => p.hour === h);
    return x ? `${x.kind}:${x.name}` : '';
  };
  assert.equal(label(3), 'place:Home');
  // 8:00-8:10 Home, 8:10-8:50 moving (40 min gap), 8:50-9:00 Office: moving wins the hour.
  assert.equal(label(8), 'moving:Moving');
  assert.equal(label(9), 'place:Office');
  // 2 PM: Office 40 min, moving 12, cafe 8: Office.
  assert.equal(label(14), 'place:Office');
  assert.deepEqual(
    hours.find((p) => p.hour === 14)?.parts.map((p) => [p.kind, (p.end - p.start) / 60000]),
    [
      ['place', 40],
      ['moving', 12],
      ['place', 8],
    ],
  );
  // 3:05 PM to 6 PM is a gap of almost 3 hours: unknown, not moving.
  assert.equal(label(16), 'unknown:Unknown');
  assert.equal(label(20), 'place:Home');
  // After the export nothing is known.
  assert.equal(label(22), 'unknown:Unknown');
  // A stricter rule: 40 minutes of Office no longer labels 2 PM.
  assert.equal(
    placeHours(daySlots, intervals, { minMinutes: 45, gapHours: 2 }).find((p) => p.hour === 14)
      ?.kind,
    'unknown',
  );

  // Screen time per place: hours without records count nowhere.
  const screen = [
    { hour: 9, minutes: 14, apps: [{ identifier: 's', name: 'Slack', category: '', minutes: 14 }] },
    {
      hour: 14,
      minutes: 16,
      apps: [{ identifier: 's', name: 'Slack', category: '', minutes: 16 }],
    },
    {
      hour: 20,
      minutes: 22,
      apps: [{ identifier: 'y', name: 'YouTube', category: '', minutes: 22 }],
    },
    { hour: 8, minutes: 6, apps: [] },
    { hour: 16, minutes: 5, apps: [] },
    { hour: 3, minutes: null, apps: [] },
  ];
  const totals = placeTotals(screen, hours);
  assert.deepEqual(
    totals.map((t) => [t.name, t.minutes]),
    [
      ['Office', 30],
      ['Home', 22],
      ['Moving', 6],
      ['Unknown', 5],
    ],
  );
  assert.deepEqual(totals[0]?.apps, [{ identifier: 's', name: 'Slack', minutes: 30 }]);
  const week = sumPlaceTotals([totals, totals]);
  assert.equal(week[0]?.minutes, 60);
  assert.equal(week[0]?.apps[0]?.minutes, 60);

  // Notes: a Place column in Markdown, JSON and CSV, only for formats that ask for it.
  const placeNote = {
    ...note,
    places: { hours, totals, formats: { md: true, json: true, csv: false } },
  };
  const placeMd = markdown(placeNote);
  assert.match(placeMd, /\| Hour \| Place \| Minutes \| Top apps \|/);
  assert.match(placeMd, /\| 9a \| Office \| 40 \|/);
  assert.match(placeMd, /places: \["Office", "Home"\]/);
  assert.match(placeMd, /### Places/);
  const placeJson = JSON.parse(json(placeNote));
  assert.equal(
    placeJson.apps[0].hours.find((/** @type {any} */ h) => h.hour === 9).place,
    'Office',
  );
  assert.equal(
    placeJson.apps[0].hours.find((/** @type {any} */ h) => h.hour === 8).placeKind,
    'moving',
  );
  assert.equal(placeJson.places.source, 'Whereday');
  assert.equal(csv(placeNote), csv(note), 'CSV left as is when its toggle is off');
  const placeCsv = csv({
    ...placeNote,
    places: { ...placeNote.places, formats: { md: false, json: false, csv: true } },
  })
    .trim()
    .split('\n');
  assert.equal(placeCsv[0], 'date,kind,device,hour,identifier,name,category,minutes,place');
  assert.match(placeCsv[1] ?? '', /,Office$/);
  assert.doesNotMatch(markdown(note), /Place/);
  assert.equal(JSON.parse(json(note)).places, undefined);

  // Settings and the folder scan.
  assert.deepEqual(parsePlaceSettings(null), defaultPlaceSettings());
  assert.equal(parsePlaceSettings({ rules: { minMinutes: 90, gapHours: 3 } }).rules.minMinutes, 20);
  assert.equal(parsePlaceSettings({ rules: { minMinutes: 90, gapHours: 3 } }).rules.gapHours, 3);
  assert.equal(fileDate('Whereday - Wednesday 2026-12-02 - visits.json'), '2026-12-02');
  assert.equal(fileKind('Whereday - Wednesday 2026-12-02 - visits.csv'), 'other-format');
  assert.equal(fileKind('notes.csv'), 'unrelated');
  /** @param {string} name @param {import('../core/places.js').ScannedFile['status']} status @param {number|null} [exportDate] */
  const f = (name, status, exportDate = null) => ({
    name,
    date: fileDate(name),
    status,
    visits: 1,
    exportDate,
  });
  assert.equal(folderReport([]).state, 'empty');
  assert.equal(folderReport([f('a.txt', 'unrelated')]).state, 'empty');
  assert.equal(folderReport([f('Whereday 2026-12-01.csv', 'other-format')]).state, 'wrong-format');
  assert.deepEqual(folderReport([f('Whereday 2026-12-01.csv', 'other-format')]).formats, ['CSV']);
  assert.equal(folderReport([f('W 2026-12-01.json', 'no-visits')]).state, 'no-visits');
  assert.equal(folderReport([f('W 2026-12-01.json', 'pending')]).state, 'pending');
  const report = folderReport([
    f('W 2026-11-30.json', 'ok', 1),
    f('W 2026-12-01.json', 'ok', 2),
    f('W 2026-12-01 (1).json', 'ok', 3),
    f('W 2026-11-29.json', 'bad'),
    f('W 2026-12-02.json', 'pending'),
  ]);
  assert.equal(report.state, 'ready');
  assert.deepEqual(report.days, ['2026-11-30', '2026-12-01']);
  assert.equal(report.pending, 1);
  assert.equal(report.newestExport, 3);
  assert.deepEqual(
    report.skipped.map((x) => x.name),
    ['W 2026-12-01.json', 'W 2026-11-29.json'],
  );
  assert.equal(exportAgeDays(null, 5), null);
  assert.equal(exportAgeDays(0, 3 * 86400000 + 5), 3);
  console.log('core: places ok');
}

// One app across days: phone days, pickups and notifications, insights.
{
  const { appHistory, appInsights, phoneDays } = await import('../core/app-detail.js');
  const days = localDays('2026-11-25', 3);
  /** @param {number} minutes @param {number|null} pickups */
  const series = (minutes, pickups) =>
    /** @type {any} */ ({
      device: 'Phone',
      minutes,
      granularity: 'hourly-aggregate',
      apps: [
        {
          identifier: 'com.chat',
          name: 'Chat',
          category: 'Social',
          minutes,
          pickups,
          notifications: 2,
        },
        {
          identifier: 'com.read',
          name: 'Reader',
          category: 'Books',
          minutes: 10,
          pickups: null,
          notifications: null,
        },
      ],
      hours: [
        {
          hour: 9,
          minutes: minutes + 10,
          apps: [{ identifier: 'com.chat', name: 'Chat', category: 'Social', minutes }],
        },
      ],
      categories: [],
    });
  const c = phoneDays(
    [
      { date: days[0]?.date ?? '', series: [series(20, 3)] },
      { date: days[1]?.date ?? '', series: [] },
      { date: days[2]?.date ?? '', series: [series(40, null)] },
    ],
    { key: 'phone', label: 'This iPhone', platform: 'ios' },
  );
  assert.equal(c[1]?.devices.length, 0, 'a day without a series is unknown');
  const h = appHistory(c, localHourSlots(days), { name: 'chat', identifier: null }, 'all');
  assert.equal(h.totalMinutes, 60);
  assert.equal(h.knownDays, 2);
  assert.equal(h.pickups, 3, 'unknown pickups are left out, not zero');
  assert.equal(h.notifications, 4);
  assert.equal(h.days[2]?.pickups, null);
  assert.equal(h.days[0]?.rank, 1);
  assert.equal(h.days[2]?.hours[9], 40);
  assert.equal(h.streak, 1);
  const none = appHistory([], [], { name: 'Chat' }, 'all');
  const before = appHistory(c.slice(0, 1), [], { name: 'Chat' }, 'all');
  const ins = appInsights(h, before, 3);
  assert.deepEqual(
    ins.map((i) => i.key),
    ['days', 'peak', 'change'],
  );
  assert.equal(ins.find((i) => i.key === 'change')?.text, '200% more than the 3 days before');
  assert.deepEqual(appInsights(none, none, 7), []);
  console.log('core: app detail ok');
}

// Running time: apps open while the device is in use, focused or not. Never focus time.
{
  const { runningSessions, runningIntervals } = await import('../core/running-sessions.js');
  const { focusSessions } = await import('../core/focus-sessions.js');
  const M = 60000;
  const app = (/** @type {string} */ id) => ({ identifier: id, name: id });
  /** @type {import('../core/focus-sessions.js').FocusEvent[]} */
  const events = [
    { kind: 'resume', reason: 'start', timeMs: 0 },
    { kind: 'running', apps: [app('Code'), app('Music')], timeMs: 0 },
    { kind: 'focus', identifier: 'Code', name: 'Code', timeMs: 0 },
    { kind: 'pause', reason: 'idle', timeMs: 30 * M },
    { kind: 'running', apps: [app('Code'), app('Music')], timeMs: 35 * M },
    { kind: 'resume', reason: 'active', timeMs: 40 * M },
    { kind: 'running', apps: [app('Code')], timeMs: 50 * M },
    { kind: 'pause', reason: 'quit', timeMs: 60 * M },
    // Restarted: the old list of open apps is stale until the helper reports again.
    { kind: 'resume', reason: 'start', timeMs: 70 * M },
    { kind: 'running', apps: [app('Notes')], timeMs: 75 * M },
  ];
  const run = runningSessions(events, 0, 90 * M);
  const total = (/** @type {string} */ id) =>
    run.filter((s) => s.identifier === id).reduce((a, s) => a + s.durationMs, 0) / M;
  assert.equal(total('Code'), 50, 'Code runs while in use, not while idle');
  assert.equal(total('Music'), 40, 'Music runs unfocused until it quits');
  assert.equal(total('Notes'), 15);
  assert.ok(run.every((s) => s.granularity === 'running-session'));
  assert.equal(runningSessions(events, 0, 90 * M, { excluded: new Set(['Music']) }).length, 3);
  // A running event never resumes focus (the one at 35 falls inside the idle pause). After the
  // restart focus reopens the last app in front, as it always has.
  const focus = focusSessions(events, 0, 90 * M, { granularity: 'foreground-session' });
  assert.equal(focus.reduce((a, s) => a + s.durationMs, 0) / M, 70);

  /** @param {any} kind @param {number} t @param {string} [id] @param {string} [activity] */
  const ev = (kind, t, id = 'music', activity = 'A') => ({
    kind,
    timeMs: t * M,
    identifier: id,
    activity,
  });
  const android = runningIntervals(
    [
      ev('resume', 0),
      ev('service-start', 1, 'music', 'Player'),
      ev('pause', 5),
      ev('stop', 6),
      ev('resume', 6, 'chat'),
      ev('screen-off', 20, ''),
      ev('screen-on', 30, ''),
      ev('service-stop', 40, 'music', 'Player'),
    ],
    0,
    60 * M,
  );
  const sum = (/** @type {string} */ id) =>
    android.filter((s) => s.identifier === id).reduce((a, s) => a + s.durationMs, 0) / M;
  assert.equal(
    sum('music'),
    30,
    'Foreground service keeps an app running, not with the screen off',
  );
  assert.equal(sum('chat'), 14, 'Screen-off closes visible apps');

  // combineDay keeps running time out of focus totals.
  const { combineDay } = await import('../core/combined.js');
  const day = /** @type {import('../core/days.js').Day} */ (localDays('2026-11-25', 1)[0]);
  const at = Date.parse(day.start) + 9 * 3600000;
  const rec = (/** @type {any} */ type, /** @type {string} */ id, /** @type {number} */ mins) =>
    record(type, 'desktop-app', {
      identifier: id,
      displayName: id,
      startMs: at,
      endMs: at + mins * M,
      durationMs: mins * M,
      granularity: type === 'running' ? 'running-session' : 'foreground-session',
    });
  const mac = /** @type {import('../core/sync.js').DeviceDay} */ ({
    format: 'screentime.md.device-day.v1',
    device: { id: 'mac-1', name: 'Mac', platform: 'macos', kind: 'computer' },
    date: day.date,
    timezone: 'UTC',
    updatedAt: '',
    partial: false,
    records: [
      rec('sessions', 'Code', 30),
      rec('running', 'Code', 45),
      rec('running', 'Music', 120),
    ],
  });
  const c = combineDay(day, localHourSlots([day]), [mac], 'computer');
  assert.equal(c.combinedMinutes, 30);
  assert.deepEqual(
    c.apps.map((a) => a.name),
    ['Code'],
  );
  assert.deepEqual(
    c.running.map((a) => [a.name, a.minutes]),
    [
      ['Music', 120],
      ['Code', 45],
    ],
  );
  // A device with running time but no focus time this day is still listed, with 0 focus minutes.
  const quiet = combineDay(
    day,
    localHourSlots([day]),
    [{ ...mac, records: [rec('running', 'Music', 20)] }],
    'computer',
  );
  assert.equal(quiet.devices.length, 1);
  assert.equal(quiet.combinedMinutes, 0);
  assert.equal(quiet.running[0]?.minutes, 20);
  console.log('core: running time ok');
}

// All-devices exports honour the Include choices (core/combined.js applyInclude).
{
  const { combineDay, combinedJson, combinedMarkdown, combinedCsv } =
    await import('../core/combined.js');
  const { filterRecords } = await import('../core/sync.js');
  const day = /** @type {import('../core/days.js').Day} */ (localDays('2026-11-25', 1)[0]);
  const at = Date.parse(day.start) + 9 * 3600000;
  const M = 60000;
  const mk = (/** @type {any} */ type, /** @type {string} */ id, /** @type {any} */ extra) =>
    record(type, 'desktop-app', {
      identifier: id,
      displayName: id,
      startMs: at,
      endMs: at + 30 * M,
      durationMs: 30 * M,
      granularity: type === 'running' ? 'running-session' : 'foreground-session',
      ...extra,
    });
  const device = (/** @type {string} */ id, /** @type {'macos'|'ios'} */ platform) => ({
    format: /** @type {'screentime.md.device-day.v1'} */ ('screentime.md.device-day.v1'),
    device: {
      id,
      name: id,
      platform,
      kind: /** @type {'computer'|'phone'} */ (platform === 'ios' ? 'phone' : 'computer'),
    },
    date: day.date,
    timezone: 'UTC',
    updatedAt: '',
    partial: false,
    records: [
      mk('sessions', `AppOf${id}`, { category: 'Zebracat', pickups: 7, notifications: 9 }),
      mk('websites', `secret-${id}.example`, {}),
      mk('running', `RunOf${id}`, {}),
    ],
  });
  const off = { apps: true, websites: false, pickups: false, categories: false };
  const files = [device('mac-1', 'macos'), device('phone-1', 'ios')].map((f) => ({
    ...f,
    records: filterRecords(f.records, off),
  }));
  const c = combineDay(day, localHourSlots([day]), files, 'both');
  const outputs = [
    combinedJson(c, 'now', off),
    combinedMarkdown(c, 'now', off),
    combinedCsv(c, off),
  ];
  for (const out of outputs) {
    assert.ok(!/secret-|example/.test(out), 'no website domains');
    assert.ok(!/Zebracat/i.test(out), 'no category');
    assert.ok(!/pickups/i.test(out), 'no pickups');
    assert.ok(!/notifications/i.test(out), 'no notifications');
    assert.ok(/AppOfmac-1/.test(out), 'apps stay');
  }
  assert.ok(!/categor/i.test(outputs[0] ?? ''), 'no categories section');
  // The serializers alone strip even unfiltered records.
  const raw = combineDay(day, localHourSlots([day]), [device('mac-1', 'macos')], 'both');
  for (const out of [
    combinedJson(raw, 'now', off),
    combinedMarkdown(raw, 'now', off),
    combinedCsv(raw, off),
  ])
    assert.ok(!/secret-|Zebracat|pickups/i.test(out));
  assert.ok(/secret-/.test(combinedJson(raw, 'now')), 'no include means unchanged');
  console.log('core: combined export include ok');
}

// Automations: several exports, each with its own schedule and state (core/automations.js).
{
  const at = (/** @type {number} */ d, /** @type {number} */ h, m = 0) =>
    new Date(2026, 2, d, h, m).getTime();
  // Settings from before automations: an enabled schedule becomes automation 1 with the export
  // settings it ran with; its state carries over, so the next run is exactly what it was.
  const legacy = {
    onboarded: true,
    formats: { md: true, json: true, csv: false },
    destination: { kind: 'vault', folderId: 'f1', folderName: 'Vault', subfolder: 'ST' },
    conflict: 'skip',
    devices: 'each',
    schedule: { enabled: true, repeat: 'weekly', weekday: 1, minuteOfDay: 420 },
  };
  const migrated = parseSettings(legacy, { scope: 'all' });
  assert.equal(migrated.automations.length, 1);
  const a1 = /** @type {import('../core/settings.js').Automation} */ (migrated.automations[0]);
  assert.equal(a1.id, legacyAutomationId);
  assert.deepEqual(
    [a1.scope, a1.devices, a1.conflict, a1.formats, a1.destination.folderId, a1.destination.kind],
    ['all', 'each', 'skip', legacy.formats, 'f1', 'vault'],
  );
  assert.deepEqual(a1.schedule, parseSchedule(legacy.schedule));
  // Export once keeps the same settings.
  assert.deepEqual(migrated.formats, legacy.formats);
  // Saved again, the migration doesn't repeat; a schedule that was off makes no automation.
  assert.deepEqual(parseSettings(migrated), migrated);
  assert.deepEqual(parseSettings({ ...legacy, automations: [] }).automations, []);
  assert.deepEqual(
    parseSettings({ ...legacy, schedule: { ...legacy.schedule, enabled: false } }).automations,
    [],
  );
  assert.deepEqual(parseSettings({}).automations, []);
  const oldState = {
    enabledAt: at(1, 12),
    handledThrough: at(2, 7),
    failed: { '2026-02-20': 'x' },
  };
  const states = migrateStates(null, oldState);
  assert.deepEqual(Object.keys(states), [legacyAutomationId]);
  const before = dueWork(
    parseSchedule(legacy.schedule),
    { ...emptyScheduleState(), ...oldState },
    at(9, 8),
  );
  assert.deepEqual(dueAutomations(migrated.automations, states, at(9, 8))[0]?.days, before.days);
  assert.equal(before.days.length, 8, 'the week since 2 March plus the failed day: no re-export');
  assert.deepEqual(
    dueAutomations(
      migrated.automations,
      migrateStates(null, { ...oldState, failed: {} }),
      at(8, 8),
    ),
    [],
    'nothing already handled runs again',
  );
  assert.equal(migrateStates({ x: emptyScheduleState() }, oldState).x?.enabledAt, null);
  assert.deepEqual(migrateStates(null, null), {});

  // Parsing drops bad and duplicate ids, caps the list and validates each part.
  const many = Array.from({ length: 14 }, (_, i) => ({ id: `a-${i}` }));
  const parsed = parseSettings({
    automations: [{ id: 'Bad Id' }, { id: 'a-0', name: 'First' }, ...many],
  }).automations;
  assert.equal(parsed.length, maxAutomations);
  assert.equal(parsed[0]?.name, 'First', 'first of each id wins');
  const odd = parseSettings({
    automations: [
      {
        id: 'x',
        name: 7,
        scope: 'everyone',
        destination: { kind: 'ftp', subfolder: '../up' },
        conflict: 'merge',
        schedule: { minuteOfDay: -1 },
      },
    ],
  }).automations[0];
  assert.deepEqual(
    [odd?.name, odd?.scope, odd?.destination.kind, odd?.destination.subfolder, odd?.conflict],
    ['', 'phone', 'documents', 'up', 'replace'],
  );
  assert.equal(odd?.schedule.minuteOfDay, defaultSchedule().minuteOfDay);

  // Two automations run side by side, each on its own schedule and state.
  const daily = {
    id: 'daily',
    schedule: { ...defaultSchedule(), enabled: true, minuteOfDay: 360 },
  };
  const weekly = {
    id: 'weekly',
    schedule: {
      ...defaultSchedule(),
      enabled: true,
      repeat: /** @type {const} */ ('weekly'),
      weekday: 1,
    },
  };
  const off = { id: 'off', schedule: defaultSchedule() };
  const both = { daily: startedState(at(1, 12)), weekly: startedState(at(1, 12)) };
  const due = dueAutomations([daily, weekly, off], both, at(3, 7));
  assert.deepEqual(
    due.map((d) => [d.automation.id, d.days.map((x) => x.date)]),
    [
      ['daily', ['2026-03-01', '2026-03-02']],
      [
        'weekly',
        [
          '2026-02-23',
          '2026-02-24',
          '2026-02-25',
          '2026-02-26',
          '2026-02-27',
          '2026-02-28',
          '2026-03-01',
        ],
      ],
    ],
  );
  // One read covers every due automation's days.
  assert.deepEqual(daysToRead(due), [
    '2026-02-23',
    '2026-02-24',
    '2026-02-25',
    '2026-02-26',
    '2026-02-27',
    '2026-02-28',
    '2026-03-01',
    '2026-03-02',
  ]);
  // A failure in one doesn't move the other; retry-only runs just one automation's failed days.
  const failing = { ...both, weekly: { ...both.weekly, failed: { '2026-02-27': 'x' } } };
  assert.deepEqual(
    dueAutomations([daily, weekly], failing, at(3, 7), { retryOnly: true }).map((d) => [
      d.automation.id,
      d.days.map((x) => x.date),
    ]),
    [['weekly', ['2026-02-27']]],
  );
  assert.deepEqual(
    dueAutomations([daily, weekly], failing, at(3, 7), { retryOnly: true, only: 'daily' }),
    [],
  );
  assert.equal(failedCount([daily, weekly], failing), 1);
  assert.equal(failedCount([daily], failing), 0, "a removed automation's failures no longer count");
  // Next run: the soonest of those that are on.
  assert.equal(nextRun([weekly, daily, off], at(3, 7)), at(4, 6));
  assert.equal(nextRun([off], at(3, 7)), null);
  assert.equal(firstSchedule({ automations: [] }).enabled, false);
  assert.equal(firstSchedule({ automations: [weekly] }).repeat, 'weekly');
  console.log('core: automations ok');
}

// myself.md destination (core/myselfmd.js): sign-in, connect, manifests and run outcomes.
{
  const m = await import('../core/myselfmd.js');
  const staging = m.myselfServer('https://staging.example.dev/');
  assert.deepEqual(staging, {
    origin: 'https://staging.example.dev',
    issuer: 'https://staging.example.dev/auth/realms/myselfmd',
    resource: 'https://staging.example.dev/v1',
  });
  // "Also send history" starts four weeks back, through yesterday, on the local calendar.
  assert.equal(m.historyStart(new Date(2026, 2, 29, 10)), '2026-03-01');
  const prod = m.myselfServer();
  const q = m.authorizeQuery(prod, {
    client: m.oauthClients.phone.id,
    redirect: m.oauthClients.phone.redirect,
    challenge: 'c',
    state: 's',
  });
  assert.equal(q.scope, 'myselfmd.connect');
  assert.equal(q.code_challenge_method, 'S256');
  assert.equal(q.resource, 'https://myself.md/v1');
  assert.equal(q.kc_idp_hint, undefined);
  assert.equal(m.codeFromRedirect({ code: 'x', state: 's' }, 's'), 'x');
  assert.throws(() => m.codeFromRedirect({ code: 'x', state: 'other' }, 's'), /Try again/);
  assert.throws(() => m.codeFromRedirect({ error: 'access_denied', state: 's' }, 's'), /cancelled/);
  // Purchases: the store's proof; test purchases only off production.
  assert.deepEqual(m.myselfPurchase({ store: 'apple', transactionId: '7' }, prod, 'p'), {
    store: 'app_store',
    transaction_id: '7',
  });
  assert.equal(m.myselfPurchase({ store: 'dev' }, prod, 'p'), null);
  assert.equal(m.myselfPurchase({ store: 'dev' }, staging, 'p')?.store, 'test');
  assert.equal(m.myselfPurchase(null, staging, 'p'), null);
  const body = m.connectionBody({
    device: { id: 'iphone-ab12cd34', name: ' Sample iPhone ', platform: 'apple' },
    profile: { id: 'a1b2', name: 'x'.repeat(100), schedule: 'Every day at 07:00' },
    purchase: { store: 'app_store', transaction_id: '7' },
  });
  assert.equal(body.app, 'screentime_md');
  assert.equal(body.device.name, 'Sample iPhone');
  assert.equal(body.profile.name.length, 80);
  assert.throws(() =>
    m.connectionBody({
      ...body,
      device: { ...body.device, id: 'bad id' },
      purchase: body.purchase,
    }),
  );
  assert.equal(
    m.credentialOf({ upload_credential: `mup_${'a'.repeat(43)}` }),
    `mup_${'a'.repeat(43)}`,
  );
  assert.equal(m.credentialOf({ upload_credential: 'nope' }), null);
  // Manifest: complete for past days, partial (finalized, its own day) for today.
  const sha = 'ab'.repeat(32);
  const past = m.ingestManifest({
    date: '2001-03-04',
    platform: 'apple',
    byteCount: 10,
    sha256: sha,
    partial: false,
    recordCount: 3,
  });
  assert.deepEqual(past.completeness, { type: 'complete' });
  assert.equal(past.artifact_kind, 'screentime_device_day');
  assert.equal(past.artifact_schema, 'screentime.md.device-day');
  assert.equal(past.record_count, 3);
  const today = m.ingestManifest({
    ...{ date: '2001-03-05', platform: 'macos', byteCount: 1, sha256: sha },
    partial: true,
    recordCount: 0,
  });
  assert.deepEqual(today.completeness, {
    type: 'partial',
    finalized: true,
    covered_owner_dates: ['2001-03-05'],
  });
  assert.equal('record_count' in today, false, 'record_count is at least 1 when sent');
  assert.throws(() =>
    m.ingestManifest({
      ...{ date: '2001-03-05', platform: 'apple', byteCount: 1, sha256: 'x' },
      partial: false,
      recordCount: 0,
    }),
  );
  assert.deepEqual(
    ['backfill', 'manual', 'first', 'scheduled', 'retry', 'refresh'].map(m.uploadKind),
    ['backfill', 'manual', 'manual', 'scheduled', 'scheduled', 'scheduled'],
  );
  assert.deepEqual(m.knownAnswer({ known: [true, false] }, 2), [true, false]);
  assert.deepEqual(m.knownAnswer({ known: [true] }, 2), [false, false], 'a short answer sends all');
  // Failures: the run's text and fix, and whether it stops the run.
  const signedOut = m.myselfFailure(401, { error: 'unauthorized', reason: 'signed_out' });
  assert.equal(signedOut.message, 'Not sent: signed out of myself.md.');
  assert.equal(signedOut.fix.kind, 'signin');
  assert.equal(m.stopsRun(signedOut), true);
  const full = m.myselfFailure(403, {
    error: 'quota_exceeded',
    reason: 'storage_full',
    fix_url: 'https://myself.md/cloud/apps',
  });
  assert.equal(full.message, 'Not sent: myself.md storage is full.');
  assert.deepEqual(full.fix, { kind: 'storage', url: 'https://myself.md/cloud/apps' });
  const consent = m.myselfFailure(403, {
    error: 'consent_required',
    reason: 'guardian_consent_required',
    fix_url: 'https://myself.md/cloud/family',
  });
  assert.equal(consent.message, 'Not sent: a parent or guardian needs to approve myself.md.');
  assert.equal(consent.fix.kind, 'consent');
  assert.equal(m.myselfFailure(403, { fix_url: 'javascript:alert(1)' }).fix.url, null);
  assert.equal(m.myselfFailure(401, { reason: 'disconnected' }).fix.kind, 'signin');
  assert.equal(m.myselfFailure(403, { reason: 'app_plan_inactive' }).fix.kind, 'restore');
  for (const status of [0, 429, 503]) {
    assert.equal(m.myselfFailure(status, null).retry, true);
    assert.equal(m.stopsRun(m.myselfFailure(status, null)), false);
  }
  assert.deepEqual(m.receiptResult({ outcome: 'accepted' }), { ok: true });
  const transient = m.receiptResult({ outcome: 'rejected', rejection: { code: 'transient' } });
  assert.equal(transient.ok === false && transient.failure.retry, true);
  const broken = m.receiptResult({ outcome: 'rejected', rejection: { code: 'checksum_invalid' } });
  assert.equal(broken.ok === false && broken.failure.retry, false);
  // Older than the plan's history: a failed run with myself.md to open, never retried, and it
  // stops the run (the days after it are older still).
  const old = m.myselfFailure(403, {
    error: 'history_limit',
    reason: 'history_limit',
    fix_url: '/cloud/apps',
  });
  assert.equal(old.message, 'Not sent: older than the history your myself.md plan keeps.');
  assert.deepEqual(old.fix, { kind: 'plan', url: 'https://myself.md/cloud/apps' });
  assert.equal(m.stopsRun(old), true);
  assert.equal(m.retriesLater(old), false);
  assert.equal(
    m.myselfFailure(403, {
      error: 'history_limit',
      fix_url: 'https://staging.example.dev/cloud/apps',
    }).fix.url,
    'https://staging.example.dev/cloud/apps',
  );
  assert.equal(m.retriesLater(m.myselfFailure(401, null)), true);
  const summary = m.connectionSummary({
    status: {
      account: { email: 'a•••@example.com' },
      storage: { used_bytes: 1.2e9, quota_bytes: 5e9 },
      backfill: { earliest_date: null },
    },
  });
  assert.equal(summary.email, 'a•••@example.com');
  assert.equal(m.usedLabel(summary.usedBytes), '1.2 GB used');
  assert.equal(summary.openUrl, 'https://myself.md/cloud/apps');
  console.log('core: myself.md ok');
}

// Late phone use (core/late-use.js): the reference for myself.md's screentime.late_phone_minutes,
// checked against the shared vectors ingest also runs (docs/late-phone-minutes-vectors.json).
{
  const { lateUse, lateUseId, zonedMs } = await import('../core/late-use.js');
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const path = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'docs',
    'late-phone-minutes-vectors.json',
  );
  const file = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(file.measure, lateUseId);
  assert.ok(file.vectors.length >= 10);
  for (const v of file.vectors) assert.deepEqual(lateUse(v.evening, v.next), v.want, v.name);
  /** @param {string} d @param {number} h @param {string} z */
  const at = (d, h, z) => new Date(zonedMs(d, h, z)).toISOString();
  assert.equal(at('2026-06-01', 23, 'Europe/Berlin'), '2026-06-01T21:00:00.000Z');
  assert.equal(
    at('2026-03-08', 2, 'America/New_York'),
    '2026-03-08T07:00:00.000Z',
    'after the gap',
  );
  assert.equal(at('2026-11-01', 1, 'America/New_York'), '2026-11-01T05:00:00.000Z', 'first of two');
  assert.throws(() =>
    lateUse(file.vectors[0].evening, { ...file.vectors[0].next, date: '2026-03-12' }),
  );
  console.log('core: late phone use ok');
}

{
  const app = record('applications', 't', {
    identifier: 'a.b',
    category: 'Social',
    pickups: 3,
    notifications: 2,
    durationMs: 60000,
  });
  const web = record('websites', 't', { identifier: 'example.com', category: 'News' });
  const run = record('running', 't', { identifier: 'a.b' });
  const all = { apps: true, websites: true, pickups: true, categories: true };
  assert.equal(filterRecords([app, web, run], all).length, 3);
  const noWeb = filterRecords([app, web, run], { ...all, websites: false });
  assert.ok(noWeb.every((r) => r.type !== 'websites'));
  assert.ok(noWeb.every((r) => /** @type {any} */ (r.native).identifier !== 'example.com'));
  assert.equal(noWeb.length, 2);
  const noApps = filterRecords([app, web, run], { ...all, apps: false });
  assert.deepEqual(
    noApps.map((r) => r.type),
    ['websites'],
  );
  const bare = filterRecords([app], { ...all, pickups: false, categories: false })[0];
  assert.deepEqual(bare?.native, { identifier: 'a.b', durationMs: 60000 });
  assert.equal(/** @type {any} */ (app.native).pickups, 3);
  console.log('core: sync include filter ok');
}
