import { categories } from '../shared/core/categories.js';
import { dateKey } from '../shared/core/days.js';
import { maxEvery, maxLookbackDays, refreshOptions } from '../shared/core/schedule.js';
import { startedState } from '../shared/core/automations.js';
import { maxAutomations, validAutomationId } from '../shared/core/settings.js';
import { historyStart } from '../shared/core/myselfmd.js';
import { automationFromExport } from './automations.js';
import { weekOf, weeklyDue } from './nudges.js';

/** @typedef {import('./store.js').DesktopSettings} DesktopSettings */

const idleChoices = [1, 2, 5, 10];
const domainPattern = /^[a-z0-9.-]{1,253}$/;

/** @param {unknown} v */
const bool = (v) => {
  if (typeof v !== 'boolean') throw new Error('Expected true or false.');
  return v;
};
/** @param {unknown} v @param {number} max */
const text = (v, max) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('Invalid text.');
  return v.trim();
};
/** @param {unknown} v @param {number} min @param {number} max */
const int = (v, min, max) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new Error('Invalid number.');
  return v;
};
/** @param {unknown} v @param {string[]} options */
const oneOf = (v, options) => {
  if (typeof v !== 'string' || !options.includes(v)) throw new Error('Invalid choice.');
  return v;
};

/** An automation id from the window, or null for Export once.
 * @param {unknown} v @returns {string|null} */
const automationId = (v) => {
  if (v === undefined || v === null) return null;
  if (!validAutomationId(v)) throw new Error('Unknown automation.');
  return /** @type {string} */ (v);
};

/** What an export setting changes: an automation's own settings, or Export once's.
 * @param {DesktopSettings} s @param {string|null} id */
export function exportTarget(s, id) {
  if (!id) return s.export;
  const a = s.export.automations.find((x) => x.id === id);
  if (!a) throw new Error('This automation was removed.');
  return a;
}

/** Turn a settings action from the window into a validated change. The window never writes
 * settings directly; anything not listed here is rejected.
 * @param {unknown} input @returns {(s:DesktopSettings)=>void} */
export function settingsChange(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid action.');
  const a = /** @type {Record<string,unknown>} */ (input);
  switch (a.type) {
    case 'deviceName': {
      const name = text(a.name, 60);
      return (s) => void (s.device.name = name);
    }
    case 'duplicates': {
      const mode = /** @type {import('../shared/core/combined.js').DuplicateMode} */ (
        oneOf(a.mode, ['computer', 'phone', 'both'])
      );
      return (s) => void (s.sync.duplicates = mode);
    }
    case 'idle': {
      const minutes = int(a.minutes, 1, 10);
      if (!idleChoices.includes(minutes)) throw new Error('Invalid idle time.');
      return (s) => void (s.tracking.idleMinutes = minutes);
    }
    case 'countMedia': {
      const on = bool(a.on);
      return (s) => void (s.tracking.countMedia = on);
    }
    case 'startAtLogin': {
      const on = bool(a.on);
      return (s) => void (s.tracking.startAtLogin = on);
    }
    case 'menuBar': {
      const on = bool(a.on);
      return (s) => void (s.tracking.menuBar = on);
    }
    case 'pause': {
      const minutes = int(a.minutes, 0, 24 * 60);
      return (s) => void (s.tracking.pausedUntil = minutes ? Date.now() + minutes * 60000 : null);
    }
    case 'excludeApp': {
      const identifier = text(a.identifier, 300),
        name = text(a.name ?? a.identifier, 200);
      return (s) => {
        if (!s.tracking.excludedApps.some((x) => x.identifier === identifier))
          s.tracking.excludedApps.push({ identifier, name });
      };
    }
    case 'includeApp': {
      const identifier = text(a.identifier, 300);
      return (s) =>
        void (s.tracking.excludedApps = s.tracking.excludedApps.filter(
          (x) => x.identifier !== identifier,
        ));
    }
    case 'excludeDomain': {
      const domain = text(a.domain, 253)
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '');
      if (!domainPattern.test(domain)) throw new Error('Enter a domain like example.com.');
      return (s) => {
        if (!s.tracking.excludedDomains.includes(domain)) s.tracking.excludedDomains.push(domain);
      };
    }
    case 'includeDomain': {
      const domain = text(a.domain, 253);
      return (s) =>
        void (s.tracking.excludedDomains = s.tracking.excludedDomains.filter((d) => d !== domain));
    }
    case 'exportLayout': {
      const layout = /** @type {'combined'|'split'} */ (oneOf(a.layout, ['combined', 'split']));
      const id = automationId(a.id);
      return (s) => void (exportTarget(s, id).layout = layout);
    }
    case 'exportDevices': {
      const devices =
        a.devices === null
          ? null
          : Array.isArray(a.devices) && a.devices.length <= 64
            ? a.devices.map((d) => text(d, 64))
            : (() => {
                throw new Error('Invalid devices.');
              })();
      const id = automationId(a.id);
      return (s) => void (exportTarget(s, id).devices = devices);
    }
    case 'exportFormat': {
      const format = /** @type {'md'|'json'|'csv'} */ (oneOf(a.format, ['md', 'json', 'csv']));
      const on = bool(a.on);
      const id = automationId(a.id);
      return (s) => void (exportTarget(s, id).formats[format] = on);
    }
    case 'exportConflict': {
      const mode = /** @type {'replace'|'keep'|'skip'} */ (
        oneOf(a.mode, ['replace', 'keep', 'skip'])
      );
      const id = automationId(a.id);
      return (s) => void (exportTarget(s, id).conflict = mode);
    }
    case 'exportSubfolder': {
      const name = text(a.name, 80);
      const id = automationId(a.id);
      return (s) => void (exportTarget(s, id).subfolder = name);
    }
    case 'automationNew': {
      // From Export once's settings, on, starting now: it never backfills days before it.
      return (s) => {
        if (s.export.automations.length >= maxAutomations)
          throw new Error(`You can have up to ${maxAutomations} automations.`);
        const next = automationFromExport(s.export);
        next.schedule.enabled = true;
        next.state = startedState(Date.now());
        s.export.automations.push(next);
      };
    }
    case 'automationName': {
      const id = automationId(a.id);
      if (!id || typeof a.name !== 'string' || a.name.length > 60) throw new Error('Invalid name.');
      const name = a.name.trim();
      return (s) => {
        const target = exportTarget(s, id);
        if ('schedule' in target) target.name = name;
      };
    }
    case 'automationDestination': {
      // A folder, or myself.md (Pro). Its connection is the main process's to end: leaving
      // myself.md disconnects (index.js act).
      const id = automationId(a.id);
      const kind = /** @type {'folder'|'myselfmd'} */ (oneOf(a.kind, ['folder', 'myselfmd']));
      if (!id) throw new Error('Unknown automation.');
      return (s) => {
        const target = s.export.automations.find((x) => x.id === id);
        if (!target) throw new Error('This automation was removed.');
        if (target.destination === kind) return;
        if (kind === 'myselfmd' && !s.entitlement.pro) throw new Error('myself.md needs Pro.');
        target.destination = kind;
        target.account = '';
        // "Also send history" is on the first time, as on the phone.
        target.historyFrom = kind === 'myselfmd' ? historyStart(new Date()) : null;
      };
    }
    case 'myselfHistory': {
      const id = automationId(a.id);
      const on = bool(a.on);
      if (!id) throw new Error('Unknown automation.');
      return (s) => {
        const target = s.export.automations.find((x) => x.id === id);
        if (!target || target.destination !== 'myselfmd') throw new Error('Unknown automation.');
        target.historyFrom = on ? historyStart(new Date()) : null;
      };
    }
    case 'automationRemove': {
      const id = automationId(a.id);
      if (!id) throw new Error('Unknown automation.');
      // Its files and history stay; only the automation goes.
      return (s) => void (s.export.automations = s.export.automations.filter((x) => x.id !== id));
    }
    case 'runsHere': {
      const on = bool(a.on);
      return (s) => void (s.export.runsHere = on);
    }
    case 'schedule': {
      const patch = /** @type {Record<string,unknown>} */ (a.patch ?? {});
      /** @type {Partial<import('../shared/core/settings.js').Schedule>} */
      const out = {};
      if ('enabled' in patch) out.enabled = bool(patch.enabled);
      if ('repeat' in patch)
        out.repeat = /** @type {'daily'|'weekly'|'custom'} */ (
          oneOf(patch.repeat, ['daily', 'weekly', 'custom'])
        );
      if ('every' in patch) out.every = int(patch.every, 1, maxEvery);
      if ('unit' in patch)
        out.unit = /** @type {'day'|'week'|'month'} */ (
          oneOf(patch.unit, ['day', 'week', 'month'])
        );
      if ('anchor' in patch) {
        const key = text(patch.anchor, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error('Invalid start date');
        out.anchor = key;
      }
      if ('lookbackDays' in patch)
        out.lookbackDays =
          patch.lookbackDays === null ? null : int(patch.lookbackDays, 1, maxLookbackDays);
      if ('includeToday' in patch) out.includeToday = bool(patch.includeToday);
      if ('refreshMinutes' in patch)
        out.refreshMinutes = Number(
          oneOf(String(patch.refreshMinutes), refreshOptions.map(String)),
        );
      if ('minuteOfDay' in patch) out.minuteOfDay = int(patch.minuteOfDay, 0, 24 * 60 - 1);
      if ('weekday' in patch) out.weekday = int(patch.weekday, 0, 6);
      if ('refreshToday' in patch) out.refreshToday = bool(patch.refreshToday);
      if ('retryFailed' in patch) out.retryFailed = bool(patch.retryFailed);
      if ('notifyOnFailure' in patch) out.notifyOnFailure = bool(patch.notifyOnFailure);
      // An automation by id; without one, the first (the window's single Schedule section),
      // made from the Export settings when there is none yet.
      const id = a.id === undefined ? null : a.id;
      if (id !== null && !validAutomationId(id)) throw new Error('Unknown automation.');
      return (s) => {
        let target = id ? s.export.automations.find((x) => x.id === id) : s.export.automations[0];
        if (!target && id) throw new Error('Unknown automation.');
        if (!target) {
          target = automationFromExport(s.export);
          s.export.automations.push(target);
        }
        const turningOn = out.enabled === true && !target.schedule.enabled;
        Object.assign(target.schedule, out);
        // A custom schedule starts today unless a start day was chosen.
        if (target.schedule.repeat === 'custom' && !target.schedule.anchor)
          target.schedule.anchor = dateKey(new Date());
        // Like the phone: a new schedule starts from now, it doesn't back-fill history.
        if (turningOn)
          target.state = {
            enabledAt: Date.now(),
            handledThrough: null,
            failed: {},
            lastRefreshAt: null,
          };
      };
    }
    case 'weeklySummary': {
      const on = bool(a.on);
      return (s) => {
        if (on && !s.nudges.weekly) {
          // Start with the next summary that comes due, never one for weeks already past.
          const now = Date.now();
          s.nudges.weeklySent = weeklyDue(now, null) ?? weekOf(now - 7 * 864e5);
        }
        s.nudges.weekly = on;
      };
    }
    case 'goalDaily': {
      const minutes = a.minutes === null ? null : int(a.minutes, 5, 24 * 60);
      return (s) => void (s.nudges.goals.dailyMinutes = minutes);
    }
    case 'goalCategory': {
      const name = oneOf(a.name, [...categories]);
      const minutes = a.minutes === null ? null : int(a.minutes, 5, 24 * 60);
      return (s) => {
        const next = { ...s.nudges.goals.categories };
        if (minutes === null) delete next[name];
        else next[name] = minutes;
        s.nudges.goals.categories = next;
      };
    }
    case 'onboarded': {
      const on = bool(a.on);
      return (s) => void (s.onboarded = on);
    }
    case 'forgetBrowser': {
      const id = text(a.id, 64);
      return (s) => void (s.browsers = s.browsers.filter((b) => b.id !== id));
    }
    default:
      throw new Error('Unknown action.');
  }
}
