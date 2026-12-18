/** @typedef {'vault'|'files'|'documents'|'endpoint'} DestinationKind */
/** @typedef {'replace'|'keep'|'skip'} ConflictMode */
/** `every`, `unit` and `anchor` (the first run's YYYY-MM-DD) apply to 'custom'. `lookbackDays`
 * is how many days each run exports; null means the days since the previous run.
 * @typedef {{enabled:boolean,repeat:'daily'|'weekly'|'custom',minuteOfDay:number,weekday:number,every:number,unit:'day'|'week'|'month',anchor:string|null,lookbackDays:number|null,includeToday:boolean,refreshToday:boolean,refreshMinutes:number,retryFailed:boolean,notifyOnFailure:boolean}} Schedule */
/** @typedef {{onboarded:boolean,include:import('./format.js').Include,devices:'main'|'each',formats:{md:boolean,json:boolean,csv:boolean},destination:{kind:DestinationKind,folderId:string|null,folderName:string,subfolder:string,endpoint:string},conflict:ConflictMode,schedule:Schedule}} Settings */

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
    },
    conflict: 'replace',
    schedule: {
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
    },
  };
}

/** Merge stored JSON over defaults, dropping anything invalid.
 * @param {unknown} value @returns {Settings} */
export function parseSettings(value) {
  const base = defaultSettings();
  if (!value || typeof value !== 'object') return base;
  const v = /** @type {Record<string,any>} */ (value);
  const bool = (/** @type {unknown} */ x, /** @type {boolean} */ d) =>
    typeof x === 'boolean' ? x : d;
  const str = (/** @type {unknown} */ x, /** @type {string} */ d, max = 500) =>
    typeof x === 'string' ? x.slice(0, max) : d;
  const int = (
    /** @type {unknown} */ x,
    /** @type {number} */ d,
    /** @type {number} */ lo,
    /** @type {number} */ hi,
  ) =>
    Number.isInteger(x) && /** @type {number} */ (x) >= lo && /** @type {number} */ (x) <= hi
      ? /** @type {number} */ (x)
      : d;
  const inc = v.include ?? {};
  const fm = v.formats ?? {};
  const de = v.destination ?? {};
  const sc = v.schedule ?? {};
  return {
    onboarded: bool(v.onboarded, base.onboarded),
    include: {
      apps: bool(inc.apps, base.include.apps),
      websites: bool(inc.websites, base.include.websites),
      pickups: bool(inc.pickups, base.include.pickups),
      categories: bool(inc.categories, base.include.categories),
    },
    devices: v.devices === 'each' ? 'each' : 'main',
    formats: {
      md: bool(fm.md, base.formats.md),
      json: bool(fm.json, base.formats.json),
      csv: bool(fm.csv, base.formats.csv),
    },
    destination: {
      kind: ['vault', 'files', 'documents', 'endpoint'].includes(de.kind)
        ? de.kind
        : base.destination.kind,
      folderId: typeof de.folderId === 'string' ? de.folderId : null,
      folderName: str(de.folderName, ''),
      subfolder: safeSubfolder(str(de.subfolder, base.destination.subfolder, 100)),
      endpoint: str(de.endpoint, '', 2000),
    },
    conflict: ['replace', 'keep', 'skip'].includes(v.conflict) ? v.conflict : base.conflict,
    schedule: {
      enabled: bool(sc.enabled, false),
      repeat: ['weekly', 'custom'].includes(sc.repeat) ? sc.repeat : 'daily',
      minuteOfDay: int(sc.minuteOfDay, base.schedule.minuteOfDay, 0, 1439),
      weekday: int(sc.weekday, base.schedule.weekday, 0, 6),
      every: int(sc.every, base.schedule.every, 1, 365),
      unit: ['week', 'month'].includes(sc.unit) ? sc.unit : 'day',
      anchor:
        typeof sc.anchor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sc.anchor) ? sc.anchor : null,
      lookbackDays: int(sc.lookbackDays, 0, 1, 31) || null,
      includeToday: bool(sc.includeToday, false),
      refreshToday: bool(sc.refreshToday, false),
      refreshMinutes: [30, 60, 120, 180, 360, 720].includes(sc.refreshMinutes)
        ? sc.refreshMinutes
        : base.schedule.refreshMinutes,
      retryFailed: bool(sc.retryFailed, true),
      notifyOnFailure: bool(sc.notifyOnFailure, true),
    },
  };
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
