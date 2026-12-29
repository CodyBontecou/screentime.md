import { dueWork, emptyScheduleState, failedDays, nextOccurrence } from './schedule.js';
import { defaultSchedule, legacyAutomationId } from './settings.js';

/** Anything with an id and a schedule: a phone automation (core/settings.js) or a desktop one
 * (desktop/main/automations.js). @typedef {{id:string,schedule:import('./settings.js').Schedule}} Scheduled */
/** @typedef {import('./schedule.js').ScheduleState} ScheduleState */
/** @typedef {import('./schedule.js').DueDay} DueDay */
/** @typedef {Record<string,ScheduleState>} ScheduleStates */

/** Each automation's work due now, in list order, leaving out those with nothing due. Each runs
 * on its own schedule and state: one's failures or catch-up never move another's.
 * `retryOnly` gives just the failed days (tapping a failure notification), optionally only for
 * one automation. @template {Scheduled} A
 * @param {A[]} automations @param {ScheduleStates} states @param {number} now
 * @param {{retryOnly?:boolean,only?:string|null}} [options]
 * @returns {{automation:A,state:ScheduleState,days:DueDay[],through:number|null}[]} */
export function dueAutomations(automations, states, now, options = {}) {
  /** @type {{automation:A,state:ScheduleState,days:DueDay[],through:number|null}[]} */
  const out = [];
  for (const automation of automations) {
    if (options.only && automation.id !== options.only) continue;
    const state = stateOf(states, automation.id);
    const work = options.retryOnly
      ? {
          days: failedDays(state).map((date) => ({
            date,
            partial: false,
            reason: /** @type {const} */ ('retry'),
          })),
          through: null,
        }
      : dueWork(automation.schedule, state, now);
    if (work.days.length) out.push({ automation, state, ...work });
  }
  return out;
}

/** @param {ScheduleStates} states @param {string} id @returns {ScheduleState} */
export function stateOf(states, id) {
  return { ...emptyScheduleState(), ...states[id] };
}

/** The days a set of runs needs, ascending, so the data for all of them is read once (one
 * Screen Time read covers every automation due at the same time). @param {{days:DueDay[]}[]} due */
export function daysToRead(due) {
  return [...new Set(due.flatMap((d) => d.days.map((x) => x.date)))].sort();
}

/** The soonest next run of any automation that is on, or null. @param {Scheduled[]} automations
 * @param {number} now */
export function nextRun(automations, now) {
  let next = /** @type {number|null} */ (null);
  for (const a of automations) {
    const t = nextOccurrence(a.schedule, now);
    if (t !== null && (next === null || t < next)) next = t;
  }
  return next;
}

/** Failed days waiting for a retry, across automations. @param {Scheduled[]} automations
 * @param {ScheduleStates} states */
export function failedCount(automations, states) {
  return automations.reduce((n, a) => n + Object.keys(stateOf(states, a.id).failed).length, 0);
}

/** Run state for a schedule turned on now: it starts from now and never backfills.
 * @param {number} now @returns {ScheduleState} */
export function startedState(now) {
  return { ...emptyScheduleState(), enabledAt: now, handledThrough: now };
}

/** Run states on first launch after automations arrived: automation 1, made from the single
 * schedule of earlier versions (core/settings.js parseSettings), keeps that schedule's state,
 * so nothing it already exported runs again and nothing before it backfills. Later launches
 * return the stored states unchanged. @param {unknown} stored states saved by this version, or
 * null before the first save @param {unknown} legacy the earlier version's schedule state
 * @returns {ScheduleStates} */
export function migrateStates(stored, legacy) {
  if (stored && typeof stored === 'object') return /** @type {ScheduleStates} */ (stored);
  if (!legacy || typeof legacy !== 'object') return {};
  return { [legacyAutomationId]: { ...emptyScheduleState(), ...legacy } };
}

/** The first automation's schedule, or the default (off) one. Screens that showed the single
 * schedule show this until they list automations. @param {{automations:Scheduled[]}} settings
 * @returns {import('./settings.js').Schedule} */
export function firstSchedule(settings) {
  return settings.automations[0]?.schedule ?? defaultSchedule();
}
