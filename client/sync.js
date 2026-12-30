import { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { pickFolder, resolve, writeText } from './folder.js';
import { assertNoDemo } from '../core/demo.js';
import { canReadOwn, readRange } from './usage.js';
import { sampleMode } from './env.js';
import { device } from './platform.js';
import { saveSyncState, syncState } from './sync-state.js';
import { ownAliases } from './names.js';
import { ownModel, whoAmI } from './own.js';
import { clearDeviceCache } from './devices.js';
import {
  cloudFolderId,
  cloudFolderName,
  cloudOn,
  cloudStatus,
  joinCloud,
  leaveCloud,
  mirrorCloud,
  rotateCloud,
  startCloud,
} from './cloud.js';
import { dateKey, localDays } from '../core/days.js';
import {
  deviceId,
  deviceSettingsPath,
  filterRecords,
  serializeDeviceDay,
  serializeDeviceSettings,
  syncRoot,
} from '../core/sync.js';
import { backfillDates, backfillDone, markOwn } from '../core/multi-device.js';
import { keepsDay } from '../core/device-list.js';
import { deviceChoices, ownDeviceChoices } from './device-list.js';

export { syncState } from './sync-state.js';

/** Sync with your computer (docs/sync-and-bridge.md): this phone writes its own day files into
 * `<folder>/screentime.md/devices/<id>/<date>.json`, in a folder the user also syncs to their
 * computer (usually iCloud Drive), plus `settings/<id>.json` with the names it gave apps.
 * With screentime.md Cloud on, the folder is a private mirror that client/cloud.js syncs,
 * end-to-end encrypted (docs/cloud-sync.md). Nothing else is uploaded. */

/** @typedef {import('./sync-state.js').SyncState} SyncState */
/** @typedef {{done:number,total:number,date:string}} Progress */

const days = 7;
/** Screen Time keeps about four weeks. */
export const backfillMax = 28;
const backfillEmptyStop = 5;
const minIntervalMs = 10 * 60000;
const cloudPullMs = 60000;

/** Pick the folder and run the first sync, with the one-time history backfill.
 * @param {(p:Progress)=>void} [onProgress] */
export async function chooseSyncFolder(onProgress) {
  const folder = await pickFolder();
  // One way to sync at a time: a folder replaces screentime.md Cloud on this phone.
  if (cloudOn()) await leaveCloud(false);
  saveSyncState({ folderId: folder.id, folderName: folder.name, lastError: '' });
  clearDeviceCache();
  return syncState().backfilledAt === null ? syncHistory(onProgress) : syncNow();
}

/** @param {{everything?:boolean}} [options] with cloud sync, `everything` also deletes every
 * device's files from screentime.md Cloud */
export async function stopSync(options = {}) {
  if (cloudOn()) await leaveCloud(options.everything === true);
  saveSyncState({ folderId: null, folderName: '', lastError: '' });
  clearDeviceCache();
}

/** Turn on screentime.md Cloud, starting a new group (returns the recovery key to show) or
 * joining one with a code, and run the first sync with the history backfill: the mirror starts
 * empty even when this phone backfilled into a folder before.
 * @param {{code?:string,onProgress?:(p:Progress)=>void}} options */
export async function useCloud(options) {
  const recovery = options.code ? (await joinCloud(options.code), null) : await startCloud();
  saveSyncState({
    folderId: cloudFolderId,
    folderName: cloudFolderName,
    lastError: '',
    backfilledAt: null,
  });
  clearDeviceCache();
  const result = await syncHistory(options.onProgress);
  return { ...result, recovery };
}

/** Change the screentime.md Cloud key, then upload this phone's files under it. Returns the new
 * recovery key to show. */
export async function rotateCloudKey() {
  const recovery = await rotateCloud();
  clearDeviceCache();
  await mirrorCloud();
  return recovery;
}

/** After writing: in cloud mode, upload this phone's files and fetch the others'. */
async function afterWrite() {
  if (!cloudOn()) return;
  await mirrorCloud();
  clearDeviceCache();
  const error = cloudStatus().error;
  if (error) throw new Error(error);
}

/** The Screen Time model of this device, so records about it are marked `ownDevice`. */

/** @param {Directory} parent @param {string} name */
function child(parent, name) {
  const found = parent.list().find((i) => i instanceof Directory && i.name === name);
  return found instanceof Directory ? found : parent.createDirectory(name);
}
/** @param {Directory} dir @param {string} name @param {string} text */
function writeFile(dir, name, text) {
  const existing = dir.list().find((i) => i.name === name);
  const file = existing instanceof File ? existing : dir.createFile(name, 'application/json');
  writeText(file, text);
}

async function ready() {
  const state = syncState();
  if (!state.folderId) throw new Error('Choose a sync folder first.');
  // Sample data syncs only into the in-app stand-in for screentime.md Cloud (client/sample-cloud.js).
  if (sampleMode && state.folderId !== cloudFolderId)
    throw new Error('Sync is off while showing sample data.');
  // Without data access this phone still reads the other devices and shares its names; it just
  // has no day files of its own to write.
  return { ...state, folderId: state.folderId, own: await canReadOwn() };
}

/** One local day as Screen Time reports it (every device of the account, unmarked).
 * @param {string} date @param {import('../core/format.js').Include} [include] */
async function readDay(date, include) {
  const day = localDays(date, 1)[0];
  if (!day) return [];
  const end = new Date(Math.min(Date.parse(day.end), Date.now())).toISOString();
  const data = await readRange(day.start, end, include ? include.websites : true);
  assertNoDemo([...data.apps, ...data.websites, ...data.running], 'written to the sync folder');
  const all = [...data.apps, ...data.websites, ...data.running];
  return include ? filterRecords(all, include) : all;
}

export const chooseOwnMessage = `Screen Time reports more than one ${device} on this account. Choose which one this is before it syncs its own time.`;

/** Mark this phone's records across all the days read, deciding once which device it is.
 * @param {{date:string,records:import('../core/record.js').UsageRecord[]}[]} perDay */
function markDays(perDay) {
  const who = whoAmI(perDay.flatMap((d) => d.records));
  return {
    ambiguous: who.ambiguous,
    perDay: perDay.map((d) => ({ ...d, records: markOwn(d.records, ownModel, who.name) })),
  };
}

/** This phone as its day files name it: the id chosen once per install (kept in the sync
 * state) and its name (Screen Time's name for it, else the model).
 * @param {SyncState} state @param {{records:import('../core/record.js').UsageRecord[]}[]} perDay
 * @returns {import('../core/sync.js').DeviceInfo} */
function thisDevice(state, perDay) {
  const ownName =
    // Without Screen Time data the phone never learns its own name; its model tells it apart.
    perDay
      .flatMap((d) => d.records)
      .map((r) => /** @type {Record<string,unknown>} */ (r.native))
      .find((n) => n.ownDevice === true && typeof n.deviceName === 'string' && n.deviceName)
      ?.deviceName ??
    (Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android phone'));
  // Earlier builds saved the generic "iPhone" on phones without data access; the model is better.
  const generic = state.deviceName === 'iPhone' || state.deviceName === 'Android phone';
  const name = (generic && Device.modelName) || state.deviceName || String(ownName);
  const id =
    state.deviceId ?? deviceId(name, Math.random().toString(36).slice(2, 10).padEnd(8, '0'));
  return {
    id,
    name,
    platform: /** @type {'ios'|'android'} */ (Platform.OS === 'ios' ? 'ios' : 'android'),
    kind: /** @type {const} */ ('phone'),
  };
}

/** This phone's own device-day files for the given days, exactly as the sync folder gets them
 * (core/sync.js serializeDeviceDay): what the myself.md destination uploads (client/myselfmd.js).
 * Days without records are left out, except today. Reads Screen Time one day at a time.
 * @param {string[]} dates YYYY-MM-DD @param {Date} [now]
 * @param {import('../core/format.js').Include} [include] when given, only what it includes is read and kept
 * @returns {Promise<{device:import('../core/sync.js').DeviceInfo,days:{date:string,partial:boolean,text:string,records:number}[]}>} */
export async function ownDeviceDays(dates, now = new Date(), include) {
  if (!(await canReadOwn()))
    throw new Error(`This ${device} has no Screen Time data access, so it has no days to send.`);
  /** @type {{date:string,records:import('../core/record.js').UsageRecord[]}[]} */
  const perDay = [];
  for (const date of [...new Set(dates)].sort())
    // Screen Time serves one query at a time.
    // oxlint-disable-next-line eslint/no-await-in-loop
    perDay.push({ date, records: await readDay(date, include) });
  const mine = markDays(perDay);
  if (mine.ambiguous) throw new Error(chooseOwnMessage);
  const state = syncState();
  const info = thisDevice(state, mine.perDay);
  // The id stays this phone's for good: the sync folder and myself.md see the same device.
  if (!state.deviceId) saveSyncState({ deviceId: info.id, deviceName: info.name });
  const today = dateKey(now);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    device: info,
    days: mine.perDay
      .filter((d) => d.records.length || d.date === today)
      .map((d) => ({
        date: d.date,
        partial: d.date >= today,
        records: d.records.length,
        text: serializeDeviceDay(info, d.date, timezone, d.records, {
          partial: d.date >= today,
          now,
        }),
      })),
  };
}

/** Write day files (and this phone's settings file) for the given days.
 * @param {SyncState & {folderId:string}} state
 * @param {{date:string,records:import('../core/record.js').UsageRecord[]}[]} perDay @param {Date} now
 * @param {boolean} [ownData] false when this phone writes none of its own days
 * @param {boolean} [viewOnly] the phone has no Screen Time data access (it then never writes days) */
async function write(state, perDay, now, ownData = true, viewOnly = !ownData) {
  const device = thisDevice(state, perDay);
  const { id, name } = device;
  const root = await resolve(state.folderId);
  const base = child(root, syncRoot);
  // Created only when there is a day to write, so a view-only phone adds no empty device.
  /** @type {Directory|null} */
  let dir = null;
  const today = dateKey(now);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let written = 0;
  // Days another device deleted (Devices › Delete files) are not written again.
  const choices = deviceChoices();
  for (const d of perDay) {
    if (!ownData || (!d.records.length && d.date !== today)) continue;
    if (!keepsDay(choices, id, d.date)) continue;
    dir ??= child(child(base, 'devices'), id);
    writeFile(
      dir,
      `${d.date}.json`,
      serializeDeviceDay(device, d.date, timezone, d.records, { partial: d.date === today, now }),
    );
    written++;
  }
  // Names this phone gave apps (only its own), each with the time it was set or cleared, so a
  // newer name set on another device is not overridden by a later sync. Also what this phone is:
  // a view-only phone writes no days, so the other devices know it only from this file.
  const own = ownAliases();
  const path = deviceSettingsPath(id).split('/');
  writeFile(
    child(base, path[0] ?? 'settings'),
    path[1] ?? `${id}.json`,
    serializeDeviceSettings(
      id,
      own.aliases,
      new Date(own.updatedAt || now.toISOString()),
      own.times,
      { info: device, model: Device.modelName ?? '', viewOnly, seenAt: now },
      ownDeviceChoices(),
    ),
  );
  saveSyncState({
    deviceId: id,
    deviceName: name,
    lastSyncAt: Date.now(),
    lastError: '',
    days: written,
    viewOnly,
  });
  clearDeviceCache();
  return written;
}

/** @param {unknown} error */
function fail(error) {
  saveSyncState({ lastError: error instanceof Error ? error.message : 'Sync failed.' });
  return error;
}

/** Write the last week of this phone's records into the sync folder.
 * @returns {Promise<{written:number,folder:string}>} */
export async function syncNow() {
  const state = await ready();
  try {
    const now = new Date();
    /** @type {{date:string,records:import('../core/record.js').UsageRecord[]}[]} */
    const perDay = [];
    if (state.own)
      for (const day of localDays(dateKey(now), days))
        // Screen Time serves one query at a time.
        // oxlint-disable-next-line eslint/no-await-in-loop
        perDay.push({ date: day.date, records: await readDay(day.date) });
    const mine = markDays(perDay);
    const written = await write(state, mine.perDay, now, state.own && !mine.ambiguous, !state.own);
    if (mine.ambiguous) saveSyncState({ lastError: chooseOwnMessage, viewOnly: false });
    await afterWrite();
    return { written, folder: state.folderName };
  } catch (error) {
    throw fail(error);
  }
}

/** Write as much history as Screen Time returns (up to four weeks), newest day first, stopping
 * after several empty days in a row. Sequential: Screen Time serves one query at a time.
 * @param {(p:Progress)=>void} [onProgress] @returns {Promise<{written:number,folder:string}>} */
export async function syncHistory(onProgress) {
  const state = await ready();
  if (!state.own) return syncNow();
  try {
    const now = new Date();
    const dates = backfillDates(dateKey(now), backfillMax);
    /** @type {{date:string,records:import('../core/record.js').UsageRecord[]}[]} */
    const perDay = [];
    for (const [i, date] of dates.entries()) {
      onProgress?.({ done: i, total: dates.length, date });
      // oxlint-disable-next-line eslint/no-await-in-loop
      perDay.push({ date, records: await readDay(date) });
      if (
        backfillDone(
          perDay.map((d) => d.records.length),
          backfillEmptyStop,
        )
      )
        break;
    }
    onProgress?.({ done: perDay.length, total: perDay.length, date: '' });
    const mine = markDays(perDay);
    if (mine.ambiguous) {
      // Not knowing which device this is, it writes nothing of its own and backfills later.
      await write(state, [], now, false, false);
      saveSyncState({ lastError: chooseOwnMessage, viewOnly: false });
      await afterWrite();
      return { written: 0, folder: state.folderName };
    }
    const written = await write(state, mine.perDay, now);
    saveSyncState({ backfilledAt: Date.now(), backfillDays: written });
    await afterWrite();
    return { written, folder: state.folderName };
  } catch (error) {
    throw fail(error);
  }
}

/** Sync when a folder is set and the last sync is older than ten minutes. Safe to call often
 * (app opened, background task). In the foreground, a phone that never backfilled does so once.
 * @param {{foreground?:boolean}} [options] */
export async function syncIfDue(options = {}) {
  const state = syncState();
  if (!state.folderId || sampleMode) return;
  if (options.foreground && state.backfilledAt === null) {
    await syncHistory();
    return;
  }
  if (state.lastSyncAt !== null && Date.now() - state.lastSyncAt < minIntervalMs) {
    // Between writes, cloud sync still fetches the other devices' newest files.
    const last = cloudStatus().lastAt;
    if (cloudOn() && (last === null || Date.now() - last >= cloudPullMs) && (await mirrorCloud()))
      clearDeviceCache();
    return;
  }
  await syncNow();
}
