import { getJSON, setJSON } from './db.js';
import { parseSettings } from '../core/settings.js';
import { emptyScheduleState } from '../core/schedule.js';
import { freeEntitlement } from '../core/plans.js';
import { devPro, skipOnboarding } from './env.js';

/** @typedef {import('../core/settings.js').Settings} Settings */
/** @typedef {{id:string,at:number,kind:'manual'|'scheduled'|'retry'|'refresh'|'first',dates:string[],formats:string[],destination:string,status:'done'|'failed'|'partial'|'skipped',files:number,message:string}} HistoryEntry */

/** @type {Set<()=>void>} */
const listeners = new Set();
/** @param {()=>void} listener */
export function subscribe(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function emit() {
  for (const l of listeners) l();
}
/** Tell subscribers that state kept outside this module changed (prefs, names, sync). */
export function touch() {
  emit();
}

let settingsCache = parseSettings(getJSON('settings', null));
if (skipOnboarding && !settingsCache.onboarded)
  settingsCache = { ...settingsCache, onboarded: true };
export function settings() {
  return settingsCache;
}
/** @param {(s:Settings)=>Settings} change */
export function updateSettings(change) {
  settingsCache = parseSettings(change(settingsCache));
  setJSON('settings', settingsCache);
  emit();
  return settingsCache;
}

/** @returns {import('../core/schedule.js').ScheduleState} */
export function scheduleState() {
  return { ...emptyScheduleState(), ...getJSON('schedule-state', {}) };
}
/** @param {import('../core/schedule.js').ScheduleState} state */
export function saveScheduleState(state) {
  setJSON('schedule-state', state);
  emit();
}

/** History keeps dates, formats and counts only — never usage values.
 * @returns {HistoryEntry[]} */
export function history() {
  return getJSON('history', /** @type {HistoryEntry[]} */ ([]));
}
/** @param {HistoryEntry} entry */
export function addHistory(entry) {
  setJSON('history', [entry, ...history()].slice(0, 200));
  emit();
}
export function clearHistory() {
  setJSON('history', []);
  emit();
}

/** @returns {import('../core/plans.js').Entitlement} */
export function entitlement() {
  if (devPro)
    return {
      pro: true,
      plan: /** @type {const} */ ('lifetime'),
      expiresAt: null,
      trialEndsAt: null,
      checkedAt: Date.now(),
    };
  return { ...freeEntitlement(), ...getJSON('entitlement', {}) };
}
/** @param {import('../core/plans.js').Entitlement} value */
export function saveEntitlement(value) {
  setJSON('entitlement', value);
  // Kept after Pro ends, so the lapsed paywall can say whether a trial or a subscription ended.
  if (value.pro) setJSON('last-pro', value);
  emit();
}

/** The last Pro entitlement this phone saw, or null if it never had Pro.
 * @returns {import('../core/plans.js').Entitlement|null} */
export function lastPro() {
  return getJSON('last-pro', null);
}
