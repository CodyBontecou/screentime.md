/** @typedef {'vault'|'files'|'documents'|'endpoint'|'myselfmd'} DestinationKind */
/** @typedef {'replace'|'keep'|'skip'} ConflictMode */
/** `every`, `unit` and `anchor` (the first run's YYYY-MM-DD) apply to 'custom'. `lookbackDays`
 * is how many days each run exports; null means the days since the previous run.
 * @typedef {{enabled:boolean,repeat:'daily'|'weekly'|'custom',minuteOfDay:number,weekday:number,every:number,unit:'day'|'week'|'month',anchor:string|null,lookbackDays:number|null,includeToday:boolean,refreshToday:boolean,refreshMinutes:number,retryFailed:boolean,notifyOnFailure:boolean}} Schedule */
/** `account` and `historyFrom` are myself.md's (core/myselfmd.js): the connected account's masked
 * email ('' until connected; the upload credential itself is in the Keychain / Keystore), and
 * the first day of history to send once ("Also send history from"), null when none is left.
 * @typedef {{kind:DestinationKind,folderId:string|null,folderName:string,subfolder:string,endpoint:string,account:string,historyFrom:string|null}} Destination */
/** @typedef {{md:boolean,json:boolean,csv:boolean}} Formats */
/** One automation: its own data, formats, destination, file-exists rule and schedule, run on its
 * own (client/background.js). `name` empty means "named after its cadence and destination".
 * `scope` 'all' exports one combined note for every synced device, as Export's "All devices".
 * The automation's run state (core/schedule.js ScheduleState) is kept apart, by `id`.
 * @typedef {{id:string,name:string,scope:'phone'|'all',include:import('./format.js').Include,devices:'main'|'each',formats:Formats,destination:Destination,conflict:ConflictMode,schedule:Schedule}} Automation */
/** The top-level include/devices/formats/destination/conflict are Export once's.
 * @typedef {{onboarded:boolean,include:import('./format.js').Include,devices:'main'|'each',formats:Formats,destination:Destination,conflict:ConflictMode,automations:Automation[]}} Settings */

/** At most this many automations. */
export const maxAutomations = 10;
/** The id of the automation made from the single schedule of earlier versions. Its run state
 * comes from the old schedule state (client/store.js), so it neither re-exports nor backfills. */
export const legacyAutomationId = 'auto-1';

/** @returns {Schedule} */
export function defaultSchedule() {
  return {
    enabled: false,
    repeat: 'daily',
    minuteOfDay: 6 * 60,
    weekday: 1,
    every: 2,
    unit: 'day',
    anchor: null,
    lookbackDays: null,
    includeToday: false,
    refreshToday: false,
    refreshMinutes: 120,
    retryFailed: true,
    notifyOnFailure: true,
  };
}

/** @returns {Settings} */
export function defaultSettings() {
  return {
    onboarded: false,
    include: { apps: true, websites: true, pickups: true, categories: false },
    devices: 'main',
    formats: { md: true, json: false, csv: false },
    destination: {
      kind: 'documents',
      folderId: null,
      folderName: '',
      subfolder: 'Screen Time',
      endpoint: '',
      account: '',
      historyFrom: null,
    },
    conflict: 'replace',
    automations: [],
  };
}

/** @param {unknown} x @param {boolean} d */
const bool = (x, d) => (typeof x === 'boolean' ? x : d);
/** @param {unknown} x @param {string} d */
const str = (x, d, max = 500) => (typeof x === 'string' ? x.slice(0, max) : d);
/** @param {unknown} x @param {number} d @param {number} lo @param {number} hi */
const int = (x, d, lo, hi) =>
  Number.isInteger(x) && /** @type {number} */ (x) >= lo && /** @type {number} */ (x) <= hi
    ? /** @type {number} */ (x)
    : d;
/** @param {unknown} x @returns {Record<string,any>} */
const obj = (x) => (x && typeof x === 'object' ? /** @type {Record<string,any>} */ (x) : {});

/** @param {unknown} value @returns {import('./format.js').Include} */
function parseInclude(value) {
  const inc = obj(value);
  const base = defaultSettings().include;
  return {
    apps: bool(inc.apps, base.apps),
    websites: bool(inc.websites, base.websites),
    pickups: bool(inc.pickups, base.pickups),
    categories: bool(inc.categories, base.categories),
  };
}

/** @param {unknown} value @returns {Formats} */
function parseFormats(value) {
  const fm = obj(value);
  return { md: bool(fm.md, true), json: bool(fm.json, false), csv: bool(fm.csv, false) };
}

/** @param {unknown} value @returns {Destination} */
function parseDestination(value) {
  const de = obj(value);
  const base = defaultSettings().destination;
  return {
    kind: ['vault', 'files', 'documents', 'endpoint', 'myselfmd'].includes(de.kind)
      ? de.kind
      : base.kind,
    folderId: typeof de.folderId === 'string' ? de.folderId : null,
    folderName: str(de.folderName, ''),
    subfolder: safeSubfolder(str(de.subfolder, base.subfolder, 100)),
    endpoint: str(de.endpoint, '', 2000),
    account: str(de.account, '', 120),
    historyFrom:
      typeof de.historyFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(de.historyFrom)
        ? de.historyFrom
        : null,
  };
}

/** @param {unknown} value @returns {ConflictMode} */
const parseConflict = (value) =>
  value === 'keep' || value === 'skip' ? value : /** @type {ConflictMode} */ ('replace');

/** A schedule from stored JSON; anything invalid falls back to the default. Shared with the
 * desktop app. @param {unknown} value @returns {Schedule} */
export function parseSchedule(value) {
  const sc = obj(value);
  const base = defaultSchedule();
  return {
    enabled: bool(sc.enabled, false),
    repeat: ['weekly', 'custom'].includes(sc.repeat) ? sc.repeat : 'daily',
    minuteOfDay: int(sc.minuteOfDay, base.minuteOfDay, 0, 1439),
    weekday: int(sc.weekday, base.weekday, 0, 6),
    every: int(sc.every, base.every, 1, 365),
    unit: ['week', 'month'].includes(sc.unit) ? sc.unit : 'day',
    anchor:
      typeof sc.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sc.anchor) ? sc.anchor : null,
    lookbackDays: int(sc.lookbackDays, 0, 1, 31) || null,
    includeToday: bool(sc.includeToday, false),
    refreshToday: bool(sc.refreshToday, false),
    refreshMinutes: [30, 60, 120, 180, 360, 720].includes(sc.refreshMinutes)
      ? sc.refreshMinutes
      : base.refreshMinutes,
    retryFailed: bool(sc.retryFailed, true),
    notifyOnFailure: bool(sc.notifyOnFailure, true),
  };
}

/** Automation ids: short, URL- and file-name-safe. @param {unknown} id */
export const validAutomationId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id);

/** One automation from stored JSON, or null when it has no usable id. @param {unknown} value
 * @returns {Automation|null} */
export function parseAutomation(value) {
  const a = obj(value);
  if (!validAutomationId(a.id)) return null;
  return {
    id: a.id,
    name: str(a.name, '', 60).trim(),
    scope: a.scope === 'all' ? 'all' : 'phone',
    include: parseInclude(a.include),
    devices: a.devices === 'each' ? 'each' : 'main',
    formats: parseFormats(a.formats),
    destination: parseDestination(a.destination),
    conflict: parseConflict(a.conflict),
    schedule: parseSchedule(a.schedule),
  };
}

/** Valid automations, first of each id, at most `maxAutomations`. @param {unknown} list */
export function parseAutomations(list) {
  if (!Array.isArray(list)) return [];
  /** @type {Automation[]} */
  const out = [];
  for (const item of list) {
    const a = parseAutomation(item);
    if (a && !out.some((x) => x.id === a.id)) out.push(a);
    if (out.length >= maxAutomations) break;
  }
  return out;
}

/** Merge stored JSON over defaults, dropping anything invalid. Settings from before automations
 * (one top-level `schedule`) become automation 1 when that schedule was on: the export settings
 * it ran with (data, formats, destination, file rule) and the schedule itself. `legacy.scope` is
 * Export's "This phone / All devices" choice, kept in the phone's prefs (client/prefs.js).
 * @param {unknown} value @param {{scope?:'phone'|'all'|undefined}} [legacy] @returns {Settings} */
export function parseSettings(value, legacy = {}) {
  const base = defaultSettings();
  if (!value || typeof value !== 'object') return base;
  const v = /** @type {Record<string,any>} */ (value);
  /** @type {Settings} */
  const out = {
    onboarded: bool(v.onboarded, base.onboarded),
    include: parseInclude(v.include),
    devices: v.devices === 'each' ? 'each' : 'main',
    formats: parseFormats(v.formats),
    destination: parseDestination(v.destination),
    conflict: parseConflict(v.conflict),
    automations: parseAutomations(v.automations),
  };
  if (!Array.isArray(v.automations)) {
    const schedule = parseSchedule(v.schedule);
    if (schedule.enabled)
      out.automations = [
        {
          id: legacyAutomationId,
          name: '',
          scope: legacy.scope === 'all' ? 'all' : 'phone',
          include: out.include,
          devices: out.devices,
          formats: out.formats,
          destination: out.destination,
          conflict: out.conflict,
          schedule,
        },
      ];
  }
  return out;
}

/** One folder level, no traversal. @param {string} name */
export function safeSubfolder(name) {
  return name
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 100);
}

/** Only https endpoints, or http on a local network address for testing when the platform allows
 * cleartext there (iOS does; Android's target SDK blocks all cleartext, so it passes false).
 * @param {string} url @param {boolean} [allowLocalHttp] */
export function validEndpoint(url, allowLocalHttp = true) {
  const match = /^(https?):\/\/([^/:?#]+)/i.exec(url.trim());
  if (!match) return false;
  const [, scheme = '', host = ''] = match;
  if (scheme.toLowerCase() === 'https') return true;
  if (!allowLocalHttp) return false;
  return (
    /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    host.endsWith('.local')
  );
}
