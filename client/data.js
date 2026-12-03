import { dateKey, localDays, localHourSlots } from '../core/days.js';
import { daySummary } from '../core/summary.js';
import { readRange } from './usage.js';
import { settings } from './store.js';
import { aliases } from './names.js';
import { aliasRecords } from '../core/multi-device.js';
import { whoAmI } from './own.js';
import { prefs } from './prefs.js';
import { sampleRecords } from '../core/sample.js';

/** @typedef {{days:import('../core/days.js').Day[],apps:import('../core/summary.js').DaySummary[],websites:import('../core/summary.js').DaySummary[],running:import('../core/summary.js').DaySummary[],warnings:string[],own:{name:string|null,ambiguous:boolean,candidates:string[]}}} Loaded */

/** @type {Map<string,{at:number,value:Loaded}>} */
const cache = new Map();
const freshMs = 2 * 60000;

/** Summaries for `count` local days ending on `last`, read straight from the OS.
 * Native reads are serialized because Screen Time cannot serve overlapping queries.
 * @param {string} last @param {number} count @param {boolean} [force] @returns {Promise<Loaded>} */
export async function loadDays(last, count, force = false) {
  const s = settings();
  const names = aliases();
  const key = JSON.stringify([
    last,
    count,
    s.devices,
    s.include.websites,
    names,
    prefs().ownDeviceName,
  ]);
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < freshMs) return hit.value;
  const value = await queue(async () => {
    const days = localDays(last, count);
    const first = days[0];
    const final = days.at(-1);
    if (!first || !final)
      return {
        days,
        apps: [],
        websites: [],
        running: [],
        warnings: [],
        own: { name: null, ambiguous: false, candidates: [] },
      };
    const end = new Date(Math.min(Date.parse(final.end), Date.now())).toISOString();
    const raw = await readRange(first.start, end, true);
    const read = { ...raw, apps: aliasRecords(raw.apps, names) };
    const slots = localHourSlots(days);
    // "This iPhone" is this phone's own series, even when another device on the account has more.
    const own = whoAmI([...raw.apps, ...raw.websites]);
    return {
      days,
      apps: days.map((d) => daySummary(d, slots, read.apps, s.devices, own.name)),
      websites: days.map((d) => daySummary(d, slots, read.websites, s.devices, own.name)),
      running: days.map((d) =>
        daySummary(d, slots, aliasRecords(raw.running, names), 'main', own.name),
      ),
      warnings: read.warnings,
      own,
    };
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Fictional summaries for one day (core/sample.js), for onboarding's first-note preview when
 * this phone can't read its own usage. Always shown labelled "Sample"; never exported.
 * @param {string} date @returns {Loaded} */
export function sampleDay(date) {
  const s = settings();
  const days = localDays(date, 1);
  const slots = localHourSlots(days);
  const own = 'Sample iPhone';
  /** @param {import('../core/record.js').UsageType} type */
  const records = (type) =>
    days.flatMap((d) => sampleRecords(type, Date.parse(d.start), Date.parse(d.end), Date.now()));
  const apps = records('applications');
  const websites = s.include.websites ? records('websites') : [];
  return {
    days,
    apps: days.map((d) => daySummary(d, slots, apps, s.devices, own)),
    websites: days.map((d) => daySummary(d, slots, websites, s.devices, own)),
    running: [],
    warnings: ['Sample data: these records are fictional.'],
    own: { name: own, ambiguous: false, candidates: [] },
  };
}

export function today() {
  return dateKey(new Date());
}
/** @param {string} date @param {number} n */
export function addDays(date, n) {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + n));
}

/** @type {Promise<unknown>} */
let tail = Promise.resolve();
/** @template T @param {()=>Promise<T>} work @returns {Promise<T>} */
function queue(work) {
  const run = tail.then(work, work);
  tail = run.catch(() => {});
  return run;
}
