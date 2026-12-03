import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  deviceDayPath,
  deviceSettingsPath,
  parseDeviceDay,
  parseDeviceSettings,
  serializeDeviceDay,
  serializeDeviceSettings,
  sessionRecords,
  syncRoot,
} from '../shared/core/sync.js';
import { dayEntries, fileState, placeholderTarget } from './icloud.js';
import { list, readText, removeDir, writeAtomic } from './store.js';

/** @typedef {import('../shared/core/sync.js').DeviceDay} DeviceDay */
/** @typedef {import('../shared/core/sync.js').DeviceInfo} DeviceInfo */
/** @typedef {import('./store.js').Folder} Folder */
/** @typedef {import('./icloud.js').Downloads} Downloads */
/** @typedef {{state:'none'|'ok'|'missing'|'unreadable'|'bookmark',message:string}} FolderHealth */

/** Access to a picked folder failed before any file was touched. */
export class FolderError extends Error {
  /** @param {FolderHealth['state']} state @param {string} message */
  constructor(state, message) {
    super(message);
    this.state = state;
  }
}

/** Run `fn` with access to a folder the user picked. In the Mac App Store build the sandbox
 * only allows it while a security-scoped bookmark is being accessed.
 * @template T @param {Folder} folder @param {(path:string)=>Promise<T>} fn @returns {Promise<T>} */
export async function withFolder(folder, fn) {
  /** @type {unknown} */
  let stop = null;
  if (process.mas && !folder.internal) {
    if (!folder.bookmark)
      throw new FolderError('bookmark', 'This Mac lost access to the folder. Choose it again.');
    const { app } = await import('electron');
    try {
      stop = app.startAccessingSecurityScopedResource(folder.bookmark);
    } catch {
      throw new FolderError('bookmark', 'This Mac lost access to the folder. Choose it again.');
    }
  }
  try {
    return await fn(folder.path);
  } finally {
    if (typeof stop === 'function') stop();
  }
}

/** Whether a picked folder is there and readable. @param {Folder|null} folder
 * @returns {Promise<FolderHealth>} */
export async function folderHealth(folder) {
  if (!folder) return { state: 'none', message: '' };
  try {
    return await withFolder(folder, async (path) => {
      try {
        if (!(await stat(path)).isDirectory())
          return { state: 'missing', message: 'The sync folder is no longer a folder.' };
        await readdir(path);
        return { state: 'ok', message: '' };
      } catch (error) {
        const code = /** @type {NodeJS.ErrnoException} */ (error).code;
        return code === 'ENOENT'
          ? {
              state: 'missing',
              message: 'The sync folder was moved, renamed or deleted. Choose it again.',
            }
          : {
              state: 'unreadable',
              message:
                "This Mac can't read the sync folder. Check its permissions or choose it again.",
            };
      }
    });
  } catch (error) {
    if (error instanceof FolderError) return { state: error.state, message: error.message };
    throw error;
  }
}

/** Builds this Mac's day files and reads every device's files from the sync folder. */
export class DeviceFiles {
  /** `keeps(date)`: false for days another device deleted (shared/core/device-list.js), which
   * this Mac then no longer writes to the folder.
   * @param {{dir:string,device:()=>DeviceInfo,folder:()=>Folder|null,timezone:string,downloads?:Downloads,keeps?:(date:string)=>boolean}} options */
  constructor(options) {
    this.options = options;
    /** @type {FolderHealth} */
    this.health = { state: 'none', message: '' };
  }

  /** @param {string} date */
  localFile(date) {
    return join(this.options.dir, 'days', `${date}.json`);
  }

  /** Check the folder and remember the result; other methods skip the folder unless it's ok. */
  async check() {
    this.health = await folderHealth(this.options.folder());
    return this.health;
  }

  /** Read a file from the sync folder, or null when it's absent or still in iCloud (then a
   * download is requested and `pending` is true). Call inside `withFolder`.
   * @param {string} file @returns {Promise<{text:string|null,pending:boolean}>} */
  async readSynced(file) {
    const state = await fileState(file);
    if (state === 'cloud') {
      this.options.downloads?.want(file);
      return { text: null, pending: true };
    }
    this.options.downloads?.arrived(file);
    return { text: state === 'local' ? await readText(file) : null, pending: false };
  }

  /** Serialize this Mac's sessions and browser sites for one day, store a local copy and
   * mirror it into the sync folder.
   * @param {string} date @param {import('../shared/core/focus-sessions.js').FocusSession[]} appSessions
   * @param {{browser:string,sessions:import('../shared/core/focus-sessions.js').FocusSession[]}[]} siteSessions
   * @param {import('../shared/core/focus-sessions.js').FocusSession[]} running Apps open while
   *   in use, focused or not (shared/core/running-sessions.js).
   * @param {boolean} partial */
  async write(date, appSessions, siteSessions, running, partial) {
    const device = this.options.device();
    const records = [
      ...sessionRecords(appSessions, {
        type: 'sessions',
        source: 'desktop-app',
        deviceName: device.name,
      }),
      ...sessionRecords(running, {
        type: 'running',
        source: 'desktop-app',
        deviceName: device.name,
      }),
      ...siteSessions.flatMap((b) =>
        sessionRecords(b.sessions, {
          type: 'websites',
          source: `extension:${b.browser}`,
          deviceName: device.name,
          browser: b.browser,
        }),
      ),
    ];
    // Don't create files for past days this Mac never tracked (an export of an older day
    // would otherwise write an empty file that hides the phone's copy of this Mac).
    if (!records.length && !partial && !(await readText(this.localFile(date)))) return null;
    const text = serializeDeviceDay(device, date, this.options.timezone, records, {
      partial,
      now: new Date(),
    });
    await writeAtomic(this.localFile(date), text);
    const folder = this.options.folder();
    // Never recreate a sync folder that went missing: that would hide the problem.
    const keep = this.options.keeps?.(date) ?? true;
    if (folder && keep && (await this.check()).state === 'ok')
      await withFolder(folder, (path) =>
        writeAtomic(join(path, syncRoot, deviceDayPath(device.id, date)), text),
      );
    return text;
  }

  /** Every device's file for one date: this Mac from its local copy, others from the folder.
   * `pending` lists devices whose file for that date is still downloading from iCloud.
   * @param {string} date @returns {Promise<{days:DeviceDay[],pending:string[]}>} */
  async readStatus(date) {
    const own = this.options.device();
    /** @type {DeviceDay[]} */
    const out = [];
    /** @type {string[]} */
    const pending = [];
    const local = parseDeviceDay((await readText(this.localFile(date))) ?? '');
    if (local) out.push(local.day);
    const folder = this.options.folder();
    if (!folder || (await this.check()).state !== 'ok') return { days: out, pending };
    await withFolder(folder, async (path) => {
      const root = join(path, syncRoot, 'devices');
      for (const id of await list(root)) {
        if (id === own.id || !/^[a-z0-9-]{1,64}$/.test(id)) continue;
        const file = await this.readSynced(join(root, id, `${date}.json`));
        if (file.pending) pending.push(id);
        const parsed = parseDeviceDay(file.text ?? '');
        // A file must live in its own device's folder.
        if (parsed && parsed.day.device.id === id && parsed.day.date === date) out.push(parsed.day);
      }
    });
    return { days: out, pending };
  }

  /** @param {string} date */
  async read(date) {
    return (await this.readStatus(date)).days;
  }

  /** Remove this Mac's own files from the sync folder (other devices' files are untouched). */
  async forgetOwn() {
    const folder = this.options.folder();
    if (!folder || (await this.check()).state !== 'ok') return;
    const id = this.options.device().id;
    await withFolder(folder, (path) =>
      removeDir(join(path, syncRoot, deviceDayPath(id, '2000-01-01'), '..')),
    );
  }

  /** Delete another device's day files from the sync folder (Devices › Delete files). Its
   * settings file stays: it holds the names it gave apps. @param {string} id */
  async removeDevice(id) {
    if (!/^[a-z0-9-]{1,64}$/.test(id) || id === this.options.device().id)
      throw new Error('Choose another device.');
    const folder = this.options.folder();
    if (!folder || (await this.check()).state !== 'ok') return;
    await withFolder(folder, (path) => removeDir(join(path, syncRoot, 'devices', id)));
  }

  /** Devices seen in the folder with their newest file. */
  async devices() {
    const own = this.options.device();
    /** @type {{info:DeviceInfo,lastDate:string,updatedAt:string,granularity:string,records:number,own:boolean,downloading:number}[]} */
    const found = [];
    const today = (await this.latest(join(this.options.dir, 'days'), false)).day;
    if (today)
      found.push({
        info: own,
        lastDate: today.date,
        updatedAt: today.updatedAt,
        granularity: granularity(today),
        records: today.records.length,
        own: true,
        downloading: 0,
      });
    const folder = this.options.folder();
    if (!folder || (await this.check()).state !== 'ok') return found;
    await withFolder(folder, async (path) => {
      const root = join(path, syncRoot, 'devices');
      for (const id of await list(root)) {
        if (id === own.id || !/^[a-z0-9-]{1,64}$/.test(id)) continue;
        const { day, downloading } = await this.latest(join(root, id), true);
        if (day && day.device.id === id)
          found.push({
            info: day.device,
            lastDate: day.date,
            updatedAt: day.updatedAt,
            granularity: granularity(day),
            records: day.records.length,
            own: false,
            downloading,
          });
      }
    });
    return found;
  }

  /** The newest readable day file in a folder, and how many newer ones are still in iCloud.
   * @param {string} dir @param {boolean} synced */
  async latest(dir, synced) {
    const dates = dayEntries(await list(dir)).dates.reverse();
    let downloading = 0;
    for (const d of dates.slice(0, 7)) {
      const file = join(dir, `${d}.json`);
      const read = synced ? await this.readSynced(file) : { text: await readText(file) };
      if (!read.text) {
        if ('pending' in read && read.pending) downloading++;
        continue;
      }
      const parsed = parseDeviceDay(read.text);
      if (parsed) return { day: parsed.day, downloading };
    }
    return { day: null, downloading };
  }

  /** Every other device's shared names from `settings/<id>.json` (this Mac's own come from its
   * settings, not the folder copy). */
  async otherSettings() {
    const own = this.options.device().id;
    /** @type {import('../shared/core/sync.js').DeviceSettings[]} */
    const out = [];
    const folder = this.options.folder();
    if (!folder || this.health.state !== 'ok') return out;
    await withFolder(folder, async (path) => {
      const dir = join(path, syncRoot, 'settings');
      for (const name of await list(dir)) {
        const real = placeholderTarget(name) ?? name;
        const m = /^([a-z0-9-]{1,64})\.json$/.exec(real);
        if (!m || m[1] === own) continue;
        const read = await this.readSynced(join(dir, real));
        const parsed = parseDeviceSettings(read.text ?? '');
        // A settings file must be named after the device that wrote it.
        if (parsed && parsed.device === m[1]) out.push(parsed);
      }
    });
    return out;
  }

  /** Write this Mac's `settings/<id>.json` when its content changed.
   * @param {Record<string,string>} aliases @param {string} updatedAt
   * @param {Record<string,string>} [times] when each name was set or cleared
   * @param {import('../shared/core/device-list.js').DeviceChoices} [devices] */
  async writeSettings(aliases, updatedAt, times = {}, devices = {}) {
    const folder = this.options.folder();
    if (!folder || (await this.check()).state !== 'ok') return false;
    const id = this.options.device().id;
    const text = serializeDeviceSettings(
      id,
      aliases,
      new Date(updatedAt || 0),
      times,
      null,
      devices,
    );
    return withFolder(folder, async (path) => {
      const file = join(path, syncRoot, deviceSettingsPath(id));
      if ((await readText(file)) === text) return false;
      await writeAtomic(file, text);
      return true;
    });
  }
}

/** @param {DeviceDay} day */
function granularity(day) {
  const kinds = new Set(
    day.records.map((r) =>
      String(/** @type {Record<string,unknown>} */ (r.native).granularity ?? ''),
    ),
  );
  return [...kinds].filter(Boolean).join(', ') || 'none';
}
