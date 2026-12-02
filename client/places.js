import { Directory, File, Paths } from 'expo-file-system';
import { Linking, Platform } from 'react-native';
import { getJSON, setJSON } from './db.js';
import { touch } from './store.js';
import { forgetFolder, pickFolder, resolve } from './folder.js';
import { placeholder, readText, realName, requestDownload } from './devices.js';
import { sampleMode } from './env.js';
import { addDays, today } from './data.js';
import { localDays, localHourSlots } from '../core/days.js';
import { sampleWheredayFile } from '../core/sample.js';
import {
  WHEREDAY_ANDROID_ID,
  WHEREDAY_APP_ID,
  fileDate,
  fileKind,
  folderReport,
  mergeVisits,
  parsePlaceSettings,
  parseWhereday,
  placeHours,
  placeIntervals,
  placeTotals,
} from '../core/places.js';

/** Places from Whereday (docs/places.md): read the daily JSON files Whereday exports into a
 * folder the user picks. Read-only; nothing leaves the phone and no location permission is
 * asked for. Settings are phone-only, like client/prefs.js. */

/** @typedef {import('../core/places.js').PlaceSettings} PlaceSettings */
/** @typedef {import('../core/places.js').ScannedFile} ScannedFile */
/** @typedef {import('../core/places.js').FolderReport} FolderReport */
/** `hours` by date; `waitingFrom`: time of the newest export (later hours of today are waiting
 * for the next one); `days`: dates that have a Whereday file.
 * @typedef {{connected:boolean,hours:Record<string,import('../core/places.js').PlaceHour[]>,days:string[],newestExport:number|null,pending:number,error:string}} LoadedPlaces */

const key = 'places';
/** Sample mode reads fictional Whereday files from here instead of a picked folder. */
const sampleId = 'sample-whereday';

/** @returns {PlaceSettings} */
export function placeSettings() {
  return parsePlaceSettings(getJSON(key, null));
}
/** @param {Partial<PlaceSettings>} patch */
export function updatePlaceSettings(patch) {
  setJSON(key, { ...placeSettings(), ...patch });
  cache.clear();
  touch();
}

/** The App Store page, opened in the App Store app. */
export const wheredayStoreUrl = `itms-apps://apps.apple.com/app/id${WHEREDAY_APP_ID}`;
const wheredayPlayUrl = `market://details?id=${WHEREDAY_ANDROID_ID}`;
const wheredayPlayWebUrl = `https://play.google.com/store/apps/details?id=${WHEREDAY_ANDROID_ID}`;

/** Open Whereday if it is installed, else its App Store page. Whereday has no links to single
 * screens yet, so this opens the app where it was. */
export async function openWhereday() {
  const can = await Linking.canOpenURL('whereday://').catch(() => false);
  if (can) return Linking.openURL('whereday://');
  return getWhereday();
}
/** Whereday's page in the App Store, or in Google Play on Android. */
export async function getWhereday() {
  if (Platform.OS === 'ios') return Linking.openURL(wheredayStoreUrl);
  return Linking.openURL(wheredayPlayUrl).catch(() => Linking.openURL(wheredayPlayWebUrl));
}

/** The folder for the stored id. @param {string} id */
async function folder(id) {
  if (id === sampleId) return sampleFolder();
  return resolve(id);
}

/** Fictional Whereday exports for the last two weeks, written as Whereday would. Today's file
 * appears only after 9 PM, like Whereday's Auto Export. */
function sampleFolder() {
  const dir = new Directory(Paths.document, 'Sample Whereday');
  dir.create({ intermediates: true, idempotent: true });
  const now = new Date();
  const days = localDays(today(), 14);
  for (const day of days) {
    if (day.date === today() && now.getHours() < 21) continue;
    const weekday = new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', {
      weekday: 'long',
    });
    const file = new File(dir, `Whereday - ${weekday} ${day.date} - visits.json`);
    if (!file.exists) file.write(sampleWheredayFile(day));
  }
  return dir;
}

/** JSON-looking files in the folder and up to two levels below (Whereday can file exports in
 * dated folders). @param {Directory} dir @returns {{dir:Directory,name:string,file:File|null}[]} */
function listFiles(dir, depth = 0) {
  /** @type {{dir:Directory,name:string,file:File|null}[]} */
  const out = [];
  for (const item of dir.list()) {
    if (item instanceof Directory) {
      if (depth < 2 && !item.name.startsWith('.')) out.push(...listFiles(item, depth + 1));
    } else if (item instanceof File && (!item.name.startsWith('.') || placeholder(item.name)))
      // Android (content://): read through the listed file; elsewhere by name (iCloud placeholders).
      out.push({ dir, name: item.name, file: dir.uri.startsWith('content://') ? item : null });
  }
  return out;
}

/** Read one file: its visits, or why it can't be used.
 * @param {{dir:Directory,name:string,file:File|null}} f
 * @returns {Promise<{scan:ScannedFile,visits:import('../core/places.js').Visit[]}>} */
async function readFile(f) {
  const name = realName(f.name);
  const base = { name, date: fileDate(name), visits: 0, exportDate: null };
  const kind = fileKind(name);
  if (kind !== 'json') return { scan: { ...base, status: kind }, visits: [] };
  if (placeholder(f.name)) {
    // Cloud-only: ask iCloud for it and read it on a later pass, never as an empty day.
    requestDownload(f.dir, f.name);
    return { scan: { ...base, status: 'pending' }, visits: [] };
  }
  try {
    const parsed = parseWhereday(await (f.file ? f.file.text() : readText(f.dir, name)));
    if (!parsed.ok)
      return {
        scan: { ...base, status: parsed.reason === 'no-visits' ? 'no-visits' : 'bad' },
        visits: [],
      };
    return {
      scan: { ...base, status: 'ok', visits: parsed.visits.length, exportDate: parsed.exportDate },
      visits: parsed.visits,
    };
  } catch {
    return { scan: { ...base, status: 'bad' }, visits: [] };
  }
}

/** Check a folder for the setup screen. Reads the newest 60 dated files and any undated JSON.
 * @param {string} id @returns {Promise<{report:FolderReport,files:ScannedFile[]}>} */
export async function scanFolder(id) {
  const dir = await folder(id);
  const all = listFiles(dir);
  const dated = all
    .filter((f) => fileDate(realName(f.name)))
    .sort((a, b) => realName(b.name).localeCompare(realName(a.name)));
  const keep = [...dated.slice(0, 60), ...all.filter((f) => !fileDate(realName(f.name)))].slice(
    0,
    90,
  );
  /** @type {ScannedFile[]} */
  const files = [];
  for (const f of keep) {
    // One at a time: iCloud downloads on demand and "All data" files can be large.
    // oxlint-disable-next-line eslint/no-await-in-loop
    files.push((await readFile(f)).scan);
  }
  return { report: folderReport(files), files };
}

/** Ask for the Whereday folder and check it. The folder is kept even when the check finds a
 * problem, so the user can fix Whereday's settings and check again.
 * @returns {Promise<{id:string,name:string,report:FolderReport,files:ScannedFile[]}>} */
export async function chooseWheredayFolder() {
  const old = placeSettings().folderId;
  // Sample builds connect the sample folder first; Change then opens the real picker, so QA can
  // point a sample build at a real folder (Android's content:// tree, iOS security scope).
  const picked =
    sampleMode && !old ? { id: sampleId, name: 'Sample Whereday' } : await pickFolder();
  if (old && old !== picked.id && old !== sampleId) forgetFolder(old);
  updatePlaceSettings({ folderId: picked.id, folderName: picked.name });
  const scan = await scanFolder(picked.id);
  return { ...picked, ...scan };
}

/** Stop reading Whereday: forget the folder access and cached places. Whereday and its files
 * are untouched. */
export function disconnectWhereday() {
  const id = placeSettings().folderId;
  if (id && id !== sampleId) forgetFolder(id);
  updatePlaceSettings({ folderId: null, folderName: '' });
}

/** @type {Map<string,{at:number,value:LoadedPlaces}>} */
const cache = new Map();
const freshMs = 2 * 60000;

/** Place labels for each hour of `dates` (ascending). Reads the files for those dates and a day
 * either side: a visit belongs to the file of the day it began, so last night's stay at home is
 * in yesterday's file, and tomorrow's first arrival ends tonight's open visit.
 * @param {string[]} dates @param {boolean} [force] @returns {Promise<LoadedPlaces>} */
export async function loadPlaces(dates, force = false) {
  const s = placeSettings();
  /** @type {LoadedPlaces} */
  const empty = {
    connected: false,
    hours: {},
    days: [],
    newestExport: null,
    pending: 0,
    error: '',
  };
  const first = dates[0];
  const last = dates.at(-1);
  if (!s.folderId || !first || !last) return empty;
  const cacheKey = JSON.stringify([s.folderId, dates, s.rules]);
  const hit = cache.get(cacheKey);
  if (!force && hit && Date.now() - hit.at < freshMs) return hit.value;
  /** @type {LoadedPlaces} */
  const value = { ...empty, connected: true };
  let dir;
  try {
    dir = await folder(s.folderId);
  } catch (error) {
    return {
      ...value,
      error:
        error instanceof Error
          ? error.message
          : 'The Whereday folder cannot be opened. Choose it again.',
    };
  }
  const from = addDays(first, -1);
  const to = addDays(last, 1);
  /** @type {import('../core/places.js').Visit[][]} */
  const lists = [];
  /** @type {number[]} */
  const exports = [];
  const all = listFiles(dir);
  // Days that have a file ("no Whereday file" for the others). The newest export time comes
  // from the newest file, read even when it is outside the range (stale-export warning).
  value.days = [
    ...new Set(all.map((f) => fileDate(realName(f.name))).filter((d) => typeof d === 'string')),
  ].sort();
  const wanted = all.filter((f) => {
    const date = fileDate(realName(f.name));
    return date === null ? fileKind(realName(f.name)) === 'json' : date >= from && date <= to;
  });
  const newest = all
    .filter((f) => fileKind(realName(f.name)) === 'json' && fileDate(realName(f.name)))
    .sort((a, b) => realName(b.name).localeCompare(realName(a.name)))[0];
  if (newest && !wanted.includes(newest)) wanted.push(newest);
  for (const f of wanted.slice(0, 40)) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    const { scan, visits } = await readFile(f);
    if (scan.status === 'pending') value.pending++;
    if (scan.status !== 'ok') continue;
    if (scan.exportDate !== null) exports.push(scan.exportDate);
    if (f === newest && !(scan.date && scan.date >= from && scan.date <= to)) continue;
    lists.push(visits);
  }
  value.newestExport = exports.length ? Math.max(...exports) : null;
  const intervals = placeIntervals(mergeVisits(lists), Date.now());
  const days = localDays(last, dates.length).filter((d) => dates.includes(d.date));
  const slots = localHourSlots(days);
  for (const d of days)
    value.hours[d.date] = placeHours(
      slots.filter((x) => x.date === d.date),
      intervals,
      s.rules,
    );
  if (!value.pending) cache.set(cacheKey, { at: Date.now(), value });
  return value;
}

/** Places for a note's day, when Whereday is connected and a format wants them.
 * @param {string} date @param {import('../core/summary.js').HourTotal[]} hours
 * @returns {Promise<import('../core/format.js').NotePlaces|null>} */
export async function notePlaces(date, hours) {
  const s = placeSettings();
  if (!s.folderId || !(s.notes.md || s.notes.json || s.notes.csv)) return null;
  const loaded = await loadPlaces([date]).catch(() => null);
  const day = loaded?.hours[date];
  if (!loaded || loaded.error || !day?.some((h) => h.kind !== 'unknown')) return null;
  return { hours: day, totals: placeTotals(hours, day), formats: s.notes };
}

export function clearPlacesCache() {
  cache.clear();
}
