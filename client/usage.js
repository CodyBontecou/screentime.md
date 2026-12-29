import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { record } from '../core/record.js';
import { usageSessions } from '../core/usage-sessions.js';
import { runningIntervals } from '../core/running-sessions.js';
import { sampleRecords } from '../core/sample.js';
import { sampleMode, sampleTwoPhones, storeShots } from './env.js';

/** @typedef {{status:()=>Promise<string>,authorize:()=>Promise<string>,readEvents?:(start:number,end:number)=>Promise<{events:import('../core/usage-sessions.js').UsageEvent[],observedEndMs:number,names?:Record<string,string>}>,setWidget?:(props:Record<string,string>)=>Promise<boolean>,read:(start:number,end:number,type:string,offset:number,limit:number)=>Promise<{records:unknown[],nextOffset:number|null,warnings:string[]}>}} ScreenTimeModule */
const native = /** @type {ScreenTimeModule|null} */ (
  requireOptionalNativeModule(/** @type {string} */ ('ScreenTime'))
);

/** Record types this platform can read. iOS: hourly aggregates for apps and websites.
 * Android: daily app aggregates plus sessions rebuilt from activity events, and running time
 * (visible or with a foreground service) from the same events.
 * @returns {import('../core/record.js').UsageType[]} */
export function supportedTypes() {
  if (sampleMode) return ['applications', 'websites'];
  if (!native) return [];
  return Platform.OS === 'ios'
    ? ['applications', 'websites']
    : ['applications', 'sessions', 'running'];
}

/** True when the OS never gives this phone's data to apps (iOS outside the EU), as opposed to
 * access that was skipped or refused and can still be turned on. @param {string} status */
export function cannotShare(status) {
  return status === 'limited' || status === 'unavailable';
}

/** Why this phone can't read its own usage, in the platform's words. @param {string} status */
export function noAccessMessage(status) {
  if (Platform.OS !== 'ios')
    return 'Turn on Usage Access for screentime.md in Settings to read this phone.';
  return cannotShare(status)
    ? `This ${Platform.isPad ? 'iPad' : 'iPhone'} can't share its Screen Time data with apps. iOS allows that only in the EU.`
    : 'Screen Time access is off for screentime.md.';
}

/** Usage couldn't be read because access is missing; `access` is the OS status, so a screen can
 * offer to turn it on or explain that this phone can't share. */
export class NoAccessError extends Error {
  /** @param {string} access */
  constructor(access) {
    super(noAccessMessage(access));
    this.access = access;
  }
}

/** True when this phone's own usage can be read now (sample mode included). Never throws. */
export async function canReadOwn() {
  if (sampleMode) return true;
  if (!native) return false;
  try {
    return (await settledStatus(native)) === 'authorized';
  } catch {
    return false;
  }
}

export async function usageStatus() {
  if (sampleMode) return 'authorized';
  return (await native?.status()) ?? 'unavailable';
}
export async function authorizeUsage() {
  if (sampleMode) return 'authorized';
  return (await native?.authorize()) ?? 'unavailable';
}

/** iOS publishes Screen Time authorization asynchronously after launch, so an early read can
 * see a stale status. Re-check briefly before treating access as unavailable.
 * @param {ScreenTimeModule} module */
async function settledStatus(module) {
  let status = await module.status();
  for (let attempt = 0; status !== 'authorized' && status !== 'denied' && attempt < 6; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    status = await module.status();
  }
  return status;
}

/** Read one page of usage directly from the OS. Nothing leaves the device.
 * @param {import('../core/record.js').UsageQuery} query @param {string} token
 * @returns {Promise<import('../core/record.js').UsagePage>} */
export async function usagePage(query, token) {
  const module = native;
  if (!module) throw new NoAccessError('unavailable');
  const access = await settledStatus(module);
  if (access !== 'authorized') throw new NoAccessError(access);
  const offset = Number(token || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid usage cursor.');
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50)
    throw new Error('Invalid usage page size.');
  const start = Date.parse(query.start),
    end = Date.parse(query.end);
  if (query.type === 'sessions') {
    if (!module.readEvents)
      throw new Error('Session timelines are Android only. iOS exposes aggregates.');
    const result = await module.readEvents(start, end);
    const sessions = usageSessions(result.events, start, Math.min(end, result.observedEndMs));
    return {
      records: sessions.slice(offset, offset + query.limit).map((session) => {
        const displayName = result.names?.[session.identifier];
        return record(
          'sessions',
          'native-usage',
          displayName ? { ...session, displayName } : session,
        );
      }),
      nextCursor: offset + query.limit < sessions.length ? String(offset + query.limit) : null,
      capture: 'native-usage-sessions',
      warnings: [
        'Sessions are reconstructed from retained Android activity events, not browser visits. Missing events are not proof of zero usage. A one-day lookback recovers known starts; sessions without a known start are omitted.',
        'Intervals are clipped to the query and observation time. endReason=query-boundary means no closing event was observed. Screen-off and shutdown close intervals; startup discards unresolved intervals with unknown endings. Multi-window apps can overlap; do not add them into elapsed device time.',
        'Pagination re-reads OS events. Use completed historical intervals; event retention or live changes can shift pages.',
      ],
    };
  }
  if (query.type === 'running') {
    if (!module.readEvents) throw new Error('Running time is Android only.');
    const result = await module.readEvents(start, end);
    const intervals = runningIntervals(result.events, start, Math.min(end, result.observedEndMs));
    return {
      records: intervals.slice(offset, offset + query.limit).map((interval) => {
        const displayName = result.names?.[interval.identifier];
        return record(
          'running',
          'native-usage',
          displayName ? { ...interval, displayName } : interval,
        );
      }),
      nextCursor: offset + query.limit < intervals.length ? String(offset + query.limit) : null,
      capture: 'native-usage-running',
      warnings: [
        'Running time: an app counts while the screen is on and it is visible or runs a foreground service (music, navigation, calls). It is never added to screen time.',
      ],
    };
  }
  const result = await module.read(start, end, query.type, offset, query.limit);
  return {
    records: result.records.map((r) => record(query.type, 'native-usage', r)),
    nextCursor: result.nextOffset === null ? null : String(result.nextOffset),
    capture: 'native-usage-aggregates',
    warnings: result.warnings,
  };
}

/** Read every page of one type. Native readers cannot serve overlapping queries reliably,
 * so pages are read one after another.
 * @param {import('../core/record.js').UsageType} type @param {string} start @param {string} end */
export async function readAll(type, start, end, maxRecords = 100000) {
  /** @type {import('../core/record.js').UsageRecord[]} */
  const records = [];
  /** @type {Set<string>} */
  const warnings = new Set();
  if (sampleMode)
    return {
      records: sampleRecords(type, Date.parse(start), Date.parse(end), Date.now(), {
        twoPhones: sampleTwoPhones,
        store: storeShots,
        android: Platform.OS === 'android',
        tablet: Platform.OS === 'ios' && Platform.isPad,
      }),
      warnings: ['Sample data: these records are fictional.'],
    };
  let token = '';
  for (;;) {
    const page = await usagePage({ type, start, end, limit: 50 }, token);
    records.push(...page.records);
    for (const w of page.warnings) warnings.add(w);
    if (page.nextCursor === null || records.length >= maxRecords) break;
    token = page.nextCursor;
  }
  return { records, warnings: [...warnings] };
}

/** This phone's name in store screenshots (EXPO_PUBLIC_STORE_SHOTS). */
export const storePhoneName =
  Platform.OS === 'android' ? 'Pixel' : Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';

/** The record type that carries per-app time with hourly detail on this platform. */
export function appsType() {
  return supportedTypes().includes('sessions') ? 'sessions' : 'applications';
}

/** @type {Promise<unknown>} */
let tail = Promise.resolve();

/** Read app (and, where available, website) records for a range. Reads from anywhere in the app
 * (views, sync, backfill, exports) are queued: Screen Time serves one query at a time.
 * @param {string} start @param {string} end @param {boolean} websites */
export function readRange(start, end, websites) {
  const run = tail.then(
    () => readRangeNow(start, end, websites),
    () => readRangeNow(start, end, websites),
  );
  tail = run.catch(() => {});
  return run;
}

/** @param {string} start @param {string} end @param {boolean} websites */
async function readRangeNow(start, end, websites) {
  const apps = await readAll(appsType(), start, end);
  const web =
    websites && supportedTypes().includes('websites')
      ? await readAll('websites', start, end)
      : { records: [], warnings: [] };
  // Running time must never stop a read of screen time: without it the phone shows focus only.
  const running = supportedTypes().includes('running')
    ? await readAll('running', start, end).catch(() => ({ records: [], warnings: [] }))
    : { records: [], warnings: [] };
  return {
    apps: apps.records,
    websites: web.records,
    running: running.records,
    warnings: [...new Set([...apps.warnings, ...web.warnings])],
  };
}
