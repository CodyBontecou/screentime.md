import { getJSON, setJSON } from './db.js';
import { touch } from './store.js';
import { parseGoals } from '../core/insights.js';

/** Phone-only preferences for the multi-device views and nudges. Kept apart from
 * `core/settings.js`, which the desktop app shares.
 * @typedef {{duplicates:import('../core/combined.js').DuplicateMode,view:string,exportScope:'phone'|'all',weekly:boolean,lastWeekly:string,goals:import('../core/insights.js').Goals,sentGoals:string[],ownDeviceName:string,cloudChosen:boolean}} Prefs */

const key = 'prefs';

/** @returns {Prefs} */
export function prefs() {
  /** @type {Record<string,unknown>} */
  const v = getJSON(key, {});
  return {
    duplicates: v.duplicates === 'phone' || v.duplicates === 'both' ? v.duplicates : 'computer',
    view: typeof v.view === 'string' && v.view.length <= 140 ? v.view : 'all',
    exportScope: v.exportScope === 'all' ? 'all' : 'phone',
    weekly: v.weekly === true,
    lastWeekly: typeof v.lastWeekly === 'string' ? v.lastWeekly : '',
    goals: parseGoals(v.goals),
    sentGoals: Array.isArray(v.sentGoals)
      ? v.sentGoals.filter((k) => typeof k === 'string').slice(-200)
      : [],
    // Which Screen Time device this phone is, when several share its model ('' = not chosen).
    ownDeviceName:
      typeof v.ownDeviceName === 'string' && v.ownDeviceName.length <= 200 ? v.ownDeviceName : '',
    // Onboarding chose screentime.md Cloud; it is Pro, so its setup follows the purchase.
    cloudChosen: v.cloudChosen === true,
  };
}

/** @param {Partial<Prefs>} patch */
export function updatePrefs(patch) {
  setJSON(key, { ...prefs(), ...patch });
  touch();
}

/** True when any nudge needs the app to look at usage on its own. */
export function nudgesOn() {
  const p = prefs();
  return p.weekly || p.goals.dailyMinutes !== null || Object.keys(p.goals.categories).length > 0;
}
