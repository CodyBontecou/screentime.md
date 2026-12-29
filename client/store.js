import { getJSON, setJSON } from './db.js';
import { legacyAutomationId, parseSettings } from '../core/settings.js';
import { migrateStates, stateOf } from '../core/automations.js';
import { freeEntitlement } from '../core/plans.js';
import { devPro, skipOnboarding } from './env.js';

/** @typedef {import('../core/settings.js').Settings} Settings */
/** @typedef {import('../core/settings.js').Automation} Automation */
/** @typedef {import('../core/schedule.js').ScheduleState} ScheduleState */
/** `automationId` is the automation that ran (null: Export once or onboarding's first note);
 * `automation` its name at the time, for History once it is renamed or removed.
 * @typedef {{id:string,at:number,kind:'manual'|'scheduled'|'retry'|'refresh'|'first'|'backfill',dates:string[],formats:string[],destination:string,status:'done'|'failed'|'partial'|'skipped',files:number,message:string,automationId?:string|null,automation?:string,fix?:{kind:'signin'|'storage'|'restore'|'consent'|'update'|'plan',url:string|null}}} HistoryEntry */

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

/* Settings from before automations turn their single schedule into automation 1 (core/settings.js),
 * which takes over that schedule's run state (core/automations.js). Both are saved at once, so
 * the migration happens exactly once. */
const stored = getJSON('settings', /** @type {Record<string,unknown>|null} */ (null));
let settingsCache = parseSettings(stored, {
  scope: getJSON('prefs', /** @type {{exportScope?:'phone'|'all'}} */ ({})).exportScope,
});
if (stored && !Array.isArray(stored.automations)) {
  setJSON(
    'automation-states',
    migrateStates(getJSON('automation-states', null), getJSON('schedule-state', null)),
  );
  setJSON('settings', settingsCache);
}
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

/** @param {string} id */
export function automation(id) {
  return settingsCache.automations.find((a) => a.id === id) ?? null;
}
/** Change one automation; nothing happens when it no longer exists.
 * @param {string} id @param {(a:Automation)=>Automation} change */
export function updateAutomation(id, change) {
  return updateSettings((s) => ({
    ...s,
    automations: s.automations.map((a) => (a.id === id ? { ...change(a), id } : a)),
  }));
}
/** Add an automation (at most `maxAutomations`, core/settings.js). @param {Automation} value */
export function addAutomation(value) {
  updateSettings((s) => ({ ...s, automations: [...s.automations, value] }));
  return automation(value.id);
}
/** Remove an automation and its run state. Its History entries stay. @param {string} id */
export function removeAutomation(id) {
  const { [id]: _gone, ...rest } = automationStates();
  setJSON('automation-states', rest);
  updateSettings((s) => ({ ...s, automations: s.automations.filter((a) => a.id !== id) }));
}
/** A new automation id. */
export function newAutomationId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Every automation's run state, by id. @returns {import('../core/automations.js').ScheduleStates} */
export function automationStates() {
  return getJSON('automation-states', {});
}
/** @param {string} id @returns {ScheduleState} */
export function scheduleState(id) {
  return stateOf(automationStates(), id);
}
/** @param {string} id @param {ScheduleState} state */
export function saveScheduleState(id, state) {
  setJSON('automation-states', { ...automationStates(), [id]: state });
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
/** The automation behind a History entry, or null for Export once and the first note. Scheduled
 * entries from before automations belong to automation 1, which their schedule became.
 * @param {HistoryEntry} entry */
export function historyAutomationId(entry) {
  if (entry.automationId !== undefined) return entry.automationId;
  return entry.kind === 'manual' || entry.kind === 'first' ? null : legacyAutomationId;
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
