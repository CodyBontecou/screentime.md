import { localDays, localHourSlots } from '../core/days.js';
import { daySummary } from '../core/summary.js';
import { demoRecords } from '../core/demo.js';
import { sampleMode } from './env.js';
import { settings, touch } from './store.js';
import { canReadOwn } from './usage.js';

/** Demo mode (docs/demo-mode.md): fictional usage on screen for a phone that can't read its own
 * Screen Time (App Review outside the EU, Android without Usage Access).
 *
 * The flag lives in memory only, never in the database, and the demo records are generated on
 * demand for the views (`loadDemoDays`). Nothing else reads them: exports, sync, Cloud, goals,
 * notifications and the widget go through `readRange`/`loadDays`, which only ever see the OS.
 * Purchases and the entitlement are not touched. */

let on = false;

/** True while demo data is showing. Never true in sample builds, which have their own data. */
export function demoOn() {
  return on && !sampleMode;
}

/** @param {boolean} value */
export function setDemo(value) {
  if (on === value) return;
  on = value;
  touch();
}

/** True when this phone can't provide data, so demo may be offered. Never offered while real
 * data is available, or in sample builds. */
export async function canDemo() {
  return !sampleMode && !(await canReadOwn());
}

/** Turn demo on if this phone really can't provide data. @returns {Promise<boolean>} */
export async function startDemo() {
  if (!(await canDemo())) return false;
  setDemo(true);
  return true;
}

/** Turn demo off by itself once real data is available (e.g. Usage Access was granted). */
export async function endDemoIfData() {
  if (on && (await canReadOwn())) setDemo(false);
}

/** Fictional summaries for `count` days ending on `last` (core/sample.js names: "Sample iPhone",
 * Messages, Safari…), in the shape `loadDays` returns.
 * @param {string} last @param {number} count
 * @returns {import('./data.js').Loaded} */
export function loadDemoDays(last, count) {
  const s = settings();
  const days = localDays(last, count);
  const slots = localHourSlots(days);
  const own = 'Sample iPhone';
  const first = days[0];
  const final = days.at(-1);
  const now = Date.now();
  /** @param {import('../core/record.js').UsageType} type */
  const records = (type) =>
    first && final ? demoRecords(type, Date.parse(first.start), Date.parse(final.end), now) : [];
  const apps = records('applications');
  const websites = records('websites');
  return {
    days,
    apps: days.map((d) => daySummary(d, slots, apps, s.devices, own)),
    websites: days.map((d) => daySummary(d, slots, websites, s.devices, own)),
    running: days.map((d) => daySummary(d, slots, [], 'main', own)),
    warnings: ['Demo data: these records are fictional.'],
    own: { name: own, ambiguous: false, candidates: [] },
  };
}
