import { randomUUID } from 'node:crypto';
import {
  defaultSchedule,
  legacyAutomationId,
  maxAutomations,
  parseSchedule,
  safeSubfolder,
  validAutomationId,
} from '../shared/core/settings.js';
import { emptyScheduleState } from '../shared/core/schedule.js';

/** A desktop automation: like the phone's (core/settings.js Automation), with the Mac's own
 * data choices (one combined note or one per device, which devices) and a bookmarked folder.
 * Its run state lives with it in settings.json. `name` empty means "named after its cadence
 * and destination". `destination` 'myselfmd' sends this Mac's own days to myself.md instead
 * of writing notes (main/myselfmd.js): then `account` is the signed-in email shown, and
 * `historyFrom` the first day of the one-time history send still to do.
 * @typedef {{id:string,name:string,destination:'folder'|'myselfmd',account:string,historyFrom:string|null,folder:import('./store.js').Folder|null,subfolder:string,layout:'combined'|'split',devices:string[]|null,formats:{md:boolean,json:boolean,csv:boolean},conflict:'replace'|'keep'|'skip',schedule:import('../shared/core/settings.js').Schedule,state:import('../shared/core/schedule.js').ScheduleState}} DesktopAutomation */

/** @param {unknown} x @returns {Record<string,any>} */
const obj = (x) => (x && typeof x === 'object' ? /** @type {Record<string,any>} */ (x) : {});
/** @param {unknown} x @param {boolean} d */
const bool = (x, d) => (typeof x === 'boolean' ? x : d);

/** @param {unknown} value @returns {import('./store.js').Folder|null} */
function parseFolder(value) {
  const f = obj(value);
  if (typeof f.path !== 'string' || !f.path) return null;
  return {
    path: f.path,
    bookmark: typeof f.bookmark === 'string' ? f.bookmark : null,
    ...(f.internal === true ? { internal: true } : {}),
  };
}

/** @param {unknown} value @returns {import('../shared/core/schedule.js').ScheduleState} */
function parseState(value) {
  const s = obj(value);
  /** @param {unknown} x */
  const time = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  /** @type {Record<string,string>} */
  const failed = {};
  for (const [date, message] of Object.entries(obj(s.failed)))
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && typeof message === 'string')
      failed[date] = message.slice(0, 500);
  return {
    enabledAt: time(s.enabledAt),
    handledThrough: time(s.handledThrough),
    failed,
    lastRefreshAt: time(s.lastRefreshAt),
  };
}

/** One automation from settings.json, or null without a usable id.
 * @param {unknown} value @returns {DesktopAutomation|null} */
export function parseDesktopAutomation(value) {
  const a = obj(value);
  if (!validAutomationId(a.id)) return null;
  const fm = obj(a.formats);
  return {
    id: a.id,
    name: typeof a.name === 'string' ? a.name.slice(0, 60).trim() : '',
    destination: a.destination === 'myselfmd' ? 'myselfmd' : 'folder',
    account: typeof a.account === 'string' ? a.account.slice(0, 120) : '',
    historyFrom:
      typeof a.historyFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.historyFrom)
        ? a.historyFrom
        : null,
    folder: parseFolder(a.folder),
    subfolder: safeSubfolder(typeof a.subfolder === 'string' ? a.subfolder : '') || 'Screen Time',
    layout: a.layout === 'split' ? 'split' : 'combined',
    devices:
      Array.isArray(a.devices) && a.devices.every((d) => typeof d === 'string')
        ? a.devices.slice(0, 64)
        : null,
    formats: { md: bool(fm.md, true), json: bool(fm.json, false), csv: bool(fm.csv, false) },
    conflict: a.conflict === 'keep' || a.conflict === 'skip' ? a.conflict : 'replace',
    schedule: parseSchedule(a.schedule),
    state: parseState(a.state),
  };
}

/** Valid automations, first of each id, at most `maxAutomations`. @param {unknown} list
 * @returns {DesktopAutomation[]} */
export function parseDesktopAutomations(list) {
  if (!Array.isArray(list)) return [];
  /** @type {DesktopAutomation[]} */
  const out = [];
  for (const item of list) {
    const a = parseDesktopAutomation(item);
    if (a && !out.some((x) => x.id === a.id)) out.push(a);
    if (out.length >= maxAutomations) break;
  }
  return out;
}

/** Settings from before automations had one schedule under `export`. When it was on it becomes
 * automation 1, with the export settings it ran with and its run state, so nothing already
 * written runs again and nothing before it backfills. Returns the stored settings with
 * `export.automations` set; unchanged once it is. @param {unknown} stored */
export function migrateAutomations(stored) {
  const s = obj(stored);
  if (!stored || typeof stored !== 'object' || !s.export || typeof s.export !== 'object')
    return stored;
  const ex = obj(s.export);
  if (Array.isArray(ex.automations)) return stored;
  const schedule = parseSchedule(ex.schedule);
  const automations = schedule.enabled
    ? [
        parseDesktopAutomation({
          ...ex,
          id: legacyAutomationId,
          name: '',
          schedule,
          state: { ...emptyScheduleState(), ...obj(ex.state) },
        }),
      ]
    : [];
  return { ...s, export: { ...ex, automations } };
}

/** A new automation from Export once's settings (folder, data, formats, file rule), off.
 * @param {import('./store.js').DesktopSettings['export']} ex @returns {DesktopAutomation} */
export function automationFromExport(ex) {
  return {
    id: randomUUID().slice(0, 18),
    name: '',
    destination: 'folder',
    account: '',
    historyFrom: null,
    folder: ex.folder,
    subfolder: ex.subfolder,
    layout: ex.layout,
    devices: ex.devices,
    formats: { ...ex.formats },
    conflict: ex.conflict,
    schedule: { ...defaultSchedule(), minuteOfDay: 9 * 60 },
    state: emptyScheduleState(),
  };
}

/** The first automation's schedule and state, for the window's single Schedule section until it
 * lists automations. @param {DesktopAutomation[]} automations */
export function firstAutomationView(automations) {
  const first = automations[0];
  return {
    schedule: first?.schedule ?? { ...defaultSchedule(), minuteOfDay: 9 * 60 },
    state: first?.state ?? emptyScheduleState(),
  };
}
