import { Directory, File, Paths } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo';
import { resolve } from './folder.js';
import { sampleMode, storeShots } from './env.js';
import { syncState } from './sync-state.js';
import { saveOtherAliases } from './names.js';
import { localDays } from '../core/days.js';
import { parseDeviceDay, parseDeviceSettings, syncRoot } from '../core/sync.js';
import { visibleDays } from '../core/device-list.js';
import { deviceChoices } from './device-list.js';
import { sampleComputerDay } from '../core/sample.js';

/** Read the other devices' files from the sync folder (docs/sync-and-bridge.md). Only reads; this
 * phone writes in client/sync.js. Nothing leaves the device. */

/** `settings`: the other devices' settings files, which also say what each device is (a phone
 * without Screen Time data access shows up only there). `files` and `latest` leave out archived
 * devices and deleted days (core/device-list.js); `seen` is each device's newest file regardless,
 * for managing the list.
 * @typedef {{files:import('../core/sync.js').DeviceDay[],latest:import('../core/sync.js').DeviceDay[],seen:import('../core/sync.js').DeviceDay[],settings:import('../core/sync.js').DeviceSettings[],invalid:number,pending:number,folderError:string,folder:boolean}} OtherDevices */

/** @type {{readText:(uri:string)=>Promise<string>,download?:(uri:string)=>Promise<void>}|null} */
const native = requireOptionalNativeModule(/** @type {string} */ ('ExportFolder'));

/** iCloud lists a file that is only in the cloud as `.<name>.icloud`. @param {string} name */
export const placeholder = (name) => name.startsWith('.') && name.endsWith('.icloud');
/** @param {string} name */
export const realName = (name) => (placeholder(name) ? name.slice(1, -'.icloud'.length) : name);
/** @param {Directory} dir @param {string} name */
const fileUri = (dir, name) => `${dir.uri.replace(/\/$/, '')}/${encodeURIComponent(name)}`;

/** @param {Directory} dir @param {string} name */
export async function readText(dir, name) {
  // An Android document URI (SAF folder) is not a path: a child's URI can't be built by appending
  // its name, so find the file in the listing.
  if (dir.uri.startsWith('content://')) {
    const file = dir.list().find((i) => i instanceof File && i.name === name);
    if (!(file instanceof File)) throw new Error('File not found.');
    return file.text();
  }
  const uri = fileUri(dir, name);
  if (native?.readText) return native.readText(uri);
  return new File(uri).text();
}

/** Ask iCloud to fetch a cloud-only file; it is read on a later pass, never taken as empty.
 * @param {Directory} dir @param {string} name */
export function requestDownload(dir, name) {
  void native?.download?.(fileUri(dir, realName(name))).catch(() => {});
}

/** @param {Directory} parent @param {string} name */
function sub(parent, name) {
  const found = parent.list().find((i) => i instanceof Directory && i.name === name);
  return found instanceof Directory ? found : null;
}

/** @type {Map<string,{at:number,value:OtherDevices}>} */
const cache = new Map();
const freshMs = 2 * 60000;

/** Other devices' day files for the given dates, plus each device's newest file (for sync
 * health). Unreadable or invalid files are skipped and counted.
 * @param {string[]} dates @param {boolean} [force] @returns {Promise<OtherDevices>} */
export async function readOtherDevices(dates, force = false) {
  const state = syncState();
  /** @type {OtherDevices} */
  const value = {
    files: [],
    latest: [],
    seen: [],
    settings: [],
    invalid: 0,
    pending: 0,
    folderError: '',
    folder: true,
  };
  const key = JSON.stringify([state.folderId, state.deviceId, dates]);
  let root;
  if (sampleMode) {
    const now = Date.now();
    value.files = dates.flatMap((date) =>
      localDays(date, 1).map((d) => sampleComputerDay(d, now, { store: storeShots })),
    );
    value.latest = value.files.slice(-1);
    value.seen = value.latest;
    // Sample mode also reads real day files from Documents/Sample sync when it exists, so QA can
    // add a device while the app runs (.argent/e2e/phone-live-reload-sample.yaml).
    root = new Directory(Paths.document, 'Sample sync');
    if (!root.exists) return value;
  } else {
    if (!state.folderId) return { ...value, folder: false };
    const hit = cache.get(key);
    if (!force && hit && Date.now() - hit.at < freshMs) return hit.value;
    try {
      root = await resolve(state.folderId);
    } catch (error) {
      value.folderError =
        error instanceof Error
          ? error.message
          : 'The sync folder cannot be opened. Choose it again.';
      return value;
    }
  }
  const base = sub(root, syncRoot);
  const devices = base ? sub(base, 'devices') : null;
  const wanted = new Set(dates.map((d) => `${d}.json`));
  for (const dir of devices?.list() ?? []) {
    if (!(dir instanceof Directory) || dir.name === state.deviceId) continue;
    const names = dir
      .list()
      .filter((i) => i instanceof File)
      .map((i) => i.name)
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(realName(n)))
      .sort((a, b) => realName(a).localeCompare(realName(b)));
    const newest = names.at(-1);
    const read = names.filter((n) => wanted.has(realName(n)) || n === newest);
    for (const name of read) {
      // Cloud-only: request the download and report it as pending, never as an empty day.
      if (placeholder(name)) {
        value.pending++;
        requestDownload(dir, name);
        continue;
      }
      try {
        // One file at a time: iCloud downloads on demand and the phone has little memory to spare.
        // oxlint-disable-next-line eslint/no-await-in-loop
        const parsed = parseDeviceDay(await readText(dir, realName(name)));
        if (!parsed) {
          value.invalid++;
          continue;
        }
        if (wanted.has(realName(name))) value.files.push(parsed.day);
        if (name === newest) value.latest.push(parsed.day);
      } catch {
        value.invalid++;
      }
    }
  }
  // Names other devices gave apps (settings/<id>.json).
  const settingsDir = base ? sub(base, 'settings') : null;
  const settings = value.settings;
  for (const f of settingsDir?.list() ?? []) {
    const name = realName(f.name);
    if (!(f instanceof File) || name === `${state.deviceId}.json` || !name.endsWith('.json'))
      continue;
    if (placeholder(f.name)) {
      requestDownload(settingsDir ?? root, f.name);
      continue;
    }
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const parsed = parseDeviceSettings(await readText(settingsDir ?? root, name));
      if (parsed && parsed.device !== state.deviceId) settings.push(parsed);
    } catch {
      // A settings file that cannot be read only means its names are not shown.
    }
  }
  if (settingsDir) saveOtherAliases(settings);
  const choices = deviceChoices();
  value.seen = value.latest;
  value.files = visibleDays(value.files, choices, state.deviceId);
  value.latest = visibleDays(value.latest, choices, state.deviceId);
  if (!value.pending && !sampleMode) cache.set(key, { at: Date.now(), value });
  return value;
}

export function clearDeviceCache() {
  cache.clear();
}
