import { mkdir, readFile, rename, writeFile, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { migrateAutomations, parseDesktopAutomations } from './automations.js';

/** @typedef {import('../shared/core/combined.js').DuplicateMode} DuplicateMode */
/** `internal`: inside the app's own data folder (the cloud mirror), so no bookmark is needed.
 * @typedef {{path:string,bookmark:string|null,internal?:boolean}} Folder */
/** @typedef {{id:string,browser:string,name:string,tokenHash:string,pairedAt:string,lastSeen:string|null}} PairedBrowser */
/** `automationId`: the automation that ran it; absent for Export once. `final`: a failed day
 * never worth retrying (older than the myself.md plan's history). `fix`: what a failed
 * myself.md run offers (sign in, storage, restore Pro…; shared/core/myselfmd.js).
 * @typedef {{date:string,at:string,ok:boolean,files:number,message:string,reason:string,automationId?:string,final?:boolean,fix?:import('../shared/core/myselfmd.js').MyselfFailure['fix']}} ExportRun */
/** @typedef {{
 *   device:{id:string,name:string},
 *   sync:{folder:Folder|null,duplicates:DuplicateMode,cloud:import('./cloud.js').CloudSettings},
 *   tracking:{idleMinutes:number,countMedia:boolean,startAtLogin:boolean,menuBar:boolean,excludedApps:{identifier:string,name:string}[],excludedDomains:string[],pausedUntil:number|null},
 *   export:{layout:'combined'|'split',devices:string[]|null,runsHere:boolean,folder:Folder|null,subfolder:string,formats:{md:boolean,json:boolean,csv:boolean},conflict:'replace'|'keep'|'skip',automations:import('./automations.js').DesktopAutomation[],exportsUsed:number,history:ExportRun[]},
 *   browsers:PairedBrowser[],
 *   names:{aliases:Record<string,string>,updatedAt:string,times?:Record<string,string>},
 *   devices:import('../shared/core/device-list.js').DeviceChoices,
 *   nudges:{weekly:boolean,weeklySent:string|null,goals:import('../shared/core/insights.js').Goals,goalSent:string[]},
 *   entitlement:import('../shared/core/plans.js').Entitlement,
 *   purchase:{transactionId:string},
 *   onboarded:boolean
 * }} DesktopSettings */

let writes = 0;
/** Write via a temp file and rename, so a crash never leaves half a JSON file. Each write has
 * its own temp file: two writes of one file in the same millisecond must not share one.
 * @param {string} file @param {string} text */
export async function writeAtomic(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${++writes}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

/** @param {string} file @returns {Promise<string|null>} */
export async function readText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** @param {string} dir @returns {Promise<string[]>} */
export async function list(dir) {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

/** @param {string} id @param {string} name @returns {DesktopSettings} */
export function defaultDesktopSettings(id, name) {
  return {
    device: { id, name },
    sync: {
      folder: null,
      duplicates: 'computer',
      // screentime.md Cloud (docs/cloud-sync.md); `key` is the sealed sync key, empty when off.
      // `next`: the sealed new key while a key change is under way.
      cloud: { key: '', next: '', lastAt: 0, error: '', pushed: 0, pulled: 0 },
    },
    tracking: {
      idleMinutes: 2,
      countMedia: true,
      // Off until the user turns it on (setup or Tracking): registering a login item before
      // consent shows macOS's "login item added" notice on first launch.
      startAtLogin: false,
      // Off: no menu bar item; the Dock icon then stays while tracking runs.
      menuBar: true,
      excludedApps: [],
      excludedDomains: [],
      pausedUntil: null,
    },
    export: {
      layout: 'combined',
      devices: null,
      runsHere: true,
      folder: null,
      subfolder: 'Screen Time',
      formats: { md: true, json: false, csv: false },
      conflict: 'replace',
      // Each with its own folder, data, formats and schedule (main/automations.js). The
      // settings above are Export once's.
      automations: [],
      exportsUsed: 0,
      history: [],
    },
    browsers: [],
    // Names this Mac gave apps; shared as settings/<device id>.json in the sync folder.
    names: { aliases: {}, updatedAt: '', times: {} },
    // What the user chose for other devices (nickname, archive, deleted files), shared in the
    // same settings file (shared/core/device-list.js).
    devices: {},
    nudges: {
      weekly: false,
      weeklySent: null,
      goals: { dailyMinutes: null, categories: {} },
      goalSent: [],
    },
    entitlement: { pro: false, plan: null, expiresAt: null, trialEndsAt: null, checkedAt: 0 },
    // The App Store transaction behind Pro: screentime.md Cloud's server checks it with Apple.
    purchase: { transactionId: '' },
    // First-run setup done. A settings file from before setup existed counts as done (see load).
    onboarded: false,
  };
}

/** Settings from a version without first-run setup belong to someone already using the app:
 * they skip setup (only the Pro gate applies). @param {unknown} stored */
export function migrateSettings(stored) {
  const next = migrateAutomations(stored);
  if (isObject(next) && !('onboarded' in next)) return { ...next, onboarded: true };
  return next;
}

/** @param {unknown} value @returns {value is Record<string,unknown>} */
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** Deep-merge stored values over defaults, keeping only keys and types the defaults know.
 * @template T @param {T} defaults @param {unknown} stored @returns {T} */
export function mergeKnown(defaults, stored) {
  if (!isObject(defaults) || !isObject(stored)) {
    if (stored === undefined) return defaults;
    if (defaults === null) return /** @type {T} */ (stored);
    if (Array.isArray(defaults))
      return /** @type {T} */ (Array.isArray(stored) ? stored : defaults);
    return /** @type {T} */ (typeof stored === typeof defaults ? stored : defaults);
  }
  /** @type {Record<string,unknown>} */
  const out = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const d = /** @type {Record<string,unknown>} */ (defaults)[key];
    const s = stored[key];
    // Open maps (e.g. failed dates) and nullable objects keep the stored value as-is.
    if (d === null || (isObject(d) && Object.keys(d).length === 0)) out[key] = s ?? d;
    else out[key] = mergeKnown(d, s);
  }
  return /** @type {T} */ (out);
}

/** Settings file in the app's data folder. */
export class SettingsStore {
  /** @param {string} dir @param {DesktopSettings} defaults */
  constructor(dir, defaults) {
    this.file = join(dir, 'settings.json');
    this.value = defaults;
    this.defaults = defaults;
  }
  async load() {
    const text = await readText(this.file);
    if (text) {
      try {
        const value = mergeKnown(this.defaults, migrateSettings(JSON.parse(text)));
        value.export.automations = parseDesktopAutomations(value.export.automations);
        this.value = value;
      } catch {
        this.value = this.defaults;
      }
    }
    return this.value;
  }
  /** @param {(s:DesktopSettings)=>void} change */
  async update(change) {
    const next = structuredClone(this.value);
    change(next);
    this.value = next;
    await writeAtomic(this.file, JSON.stringify(next, null, 2));
    return next;
  }
}

/** @param {string} dir */
export async function removeDir(dir) {
  await rm(dir, { recursive: true, force: true });
}
