import { sorted } from './collections.js';

/** The device list the user manages (docs/sync-and-bridge.md, "Managing devices"): a nickname per
 * device, an archive, and deleting a device's synced files, each independent of the others.
 *
 * Every device keeps its own choices in its settings file (`devices` in `settings/<id>.json`);
 * readers merge every file, newest entry per device wins, so all apps show the same list.
 *
 * - `nickname`: shown instead of the device's own name. Records keep the real name, so duplicate
 *   matching (core/combined.js) is unchanged. '' = the device's own name.
 * - `archived`: out of the list, the views and the totals; its files stay and it can be restored.
 * - `clearedBefore` (YYYY-MM-DD, '' = never): the device's day files dated before it were deleted.
 *   Readers ignore such files (a copy can come back from a sync service or the device itself) and
 *   the device no longer writes them. Days from then on count as before, so a device still in use
 *   keeps syncing.
 *
 * An archived device whose files were deleted is gone: it is listed nowhere until it writes a new
 * day (it then shows up in the archive again, so it can be restored). Pure. */

/** @typedef {import('./sync.js').DeviceInfo} DeviceInfo */
/** @typedef {{nickname:string,archived:boolean,clearedBefore:string,at:string,info:DeviceInfo|null}} DeviceEntry */
/** @typedef {Record<string,DeviceEntry>} DeviceChoices */

export const nicknameMax = 60;
const maxEntries = 200;
const idPattern = /^[a-z0-9-]{1,64}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const platforms = ['ios', 'android', 'macos', 'windows', 'linux'];

/** @param {unknown} v @returns {v is Record<string,unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** @param {unknown} v @returns {DeviceInfo|null} */
function parseInfo(v) {
  if (!isObject(v)) return null;
  if (typeof v.id !== 'string' || !idPattern.test(v.id)) return null;
  if (typeof v.name !== 'string' || !v.name || v.name.length > 200) return null;
  if (!platforms.includes(/** @type {string} */ (v.platform))) return null;
  if (v.kind !== 'phone' && v.kind !== 'computer') return null;
  return {
    id: v.id,
    name: v.name,
    platform: /** @type {DeviceInfo['platform']} */ (v.platform),
    kind: v.kind,
  };
}

/** Validate a `devices` map read from a settings file or local storage.
 * @param {unknown} value @returns {DeviceChoices} */
export function parseDeviceChoices(value) {
  /** @type {DeviceChoices} */
  const out = {};
  if (!isObject(value)) return out;
  for (const [id, e] of Object.entries(value).slice(0, maxEntries)) {
    if (!idPattern.test(id) || !isObject(e)) continue;
    if (typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at))) continue;
    const info = parseInfo(e.info);
    out[id] = {
      nickname: typeof e.nickname === 'string' ? e.nickname.trim().slice(0, nicknameMax) : '',
      archived: e.archived === true,
      clearedBefore:
        typeof e.clearedBefore === 'string' && datePattern.test(e.clearedBefore)
          ? e.clearedBefore
          : '',
      at: e.at,
      info: info && info.id === id ? info : null,
    };
  }
  return out;
}

/** Merge every device's choices: per device the newest entry wins. A device's info is kept from
 * any entry that has it, so a device whose files are gone still has a name.
 * @param {DeviceChoices[]} files @returns {DeviceChoices} */
export function mergeDeviceChoices(files) {
  /** @type {DeviceChoices} */
  const out = {};
  for (const f of files)
    for (const [id, e] of Object.entries(f)) {
      const prev = out[id];
      if (!prev || Date.parse(e.at) >= Date.parse(prev.at))
        out[id] = { ...e, info: e.info ?? prev?.info ?? null };
      else if (!prev.info && e.info) out[id] = { ...prev, info: e.info };
    }
  return out;
}

/** What the user did to a device, as a change to this device's own choices. The whole entry is
 * written (from the merged state), so the newest one is complete on its own.
 * @typedef {{type:'rename',nickname:string}|{type:'archive'}|{type:'restore'}|{type:'deleteFiles',today:string}|{type:'delete',today:string}} DeviceAction */

/** Validate an action from a UI. @param {unknown} input @returns {DeviceAction} */
export function parseDeviceAction(input) {
  if (!isObject(input)) throw new Error('Invalid action.');
  switch (input.type) {
    case 'rename': {
      if (typeof input.nickname !== 'string' || input.nickname.length > nicknameMax)
        throw new Error(`Use at most ${nicknameMax} characters.`);
      return { type: 'rename', nickname: input.nickname.trim() };
    }
    case 'archive':
    case 'restore':
      return { type: input.type };
    case 'deleteFiles':
    case 'delete': {
      if (typeof input.today !== 'string' || !datePattern.test(input.today))
        throw new Error('Invalid date.');
      return { type: input.type, today: input.today };
    }
    default:
      throw new Error('Invalid action.');
  }
}

/** The entry an action leaves for one device. `delete` archives and deletes the files at once.
 * @param {DeviceEntry|undefined} current the merged entry @param {DeviceInfo|null} info
 * @param {DeviceAction} action @param {Date} now @returns {DeviceEntry} */
export function applyDeviceAction(current, info, action, now) {
  const base = current ?? { nickname: '', archived: false, clearedBefore: '', at: '', info: null };
  const next = { ...base, at: now.toISOString(), info: info ?? base.info };
  switch (action.type) {
    case 'rename':
      return { ...next, nickname: action.nickname.slice(0, nicknameMax) };
    case 'archive':
      return { ...next, archived: true };
    case 'restore':
      return { ...next, archived: false };
    case 'deleteFiles':
      return { ...next, clearedBefore: nextDay(action.today) };
    case 'delete':
      return { ...next, archived: true, clearedBefore: nextDay(action.today) };
  }
}

/** Files are deleted through the end of today: an active device then starts again tomorrow,
 * and today's file, which it rewrites anyway, doesn't bring back today's earlier time.
 * @param {string} date */
function nextDay(date) {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return t.toISOString().slice(0, 10);
}

/** Whether a day file still counts. @param {DeviceChoices} choices @param {string} id @param {string} date */
export function keepsDay(choices, id, date) {
  const c = choices[id]?.clearedBefore;
  return !c || date >= c;
}

/** Day files that still count in views and totals: not archived, not deleted. This device's own
 * files are never filtered (it is not archived from itself).
 * @template {{device:DeviceInfo,date:string}} T @param {T[]} files @param {DeviceChoices} choices
 * @param {string|null} ownId @returns {T[]} */
export function visibleDays(files, choices, ownId) {
  return files.filter(
    (f) =>
      f.device.id === ownId ||
      (!choices[f.device.id]?.archived && keepsDay(choices, f.device.id, f.date)),
  );
}

/** Nicknames by device id, for labels. @param {DeviceChoices} choices @returns {Record<string,string>} */
export function nicknames(choices) {
  /** @type {Record<string,string>} */
  const out = {};
  for (const [id, e] of Object.entries(choices)) if (e.nickname) out[id] = e.nickname;
  return out;
}

/** @param {DeviceChoices} choices @param {DeviceInfo} info */
export function deviceLabel(choices, info) {
  return choices[info.id]?.nickname || info.name;
}

/** One row of the managed list.
 * @typedef {{id:string,info:DeviceInfo,label:string,nickname:string,state:'active'|'archived',files:boolean,clearedBefore:string}} ManagedDevice */

/** The list and the archive. `seen`: devices known from their files, with whether they still have
 * a day file that counts (`files`). Devices known only from choices (files deleted) stay listed
 * while not archived. Archived devices stay in the archive while they have files; with every
 * file deleted they are gone.
 * @param {{info:DeviceInfo,files:boolean}[]} seen @param {DeviceChoices} choices
 * @param {string|null} ownId @returns {{active:ManagedDevice[],archived:ManagedDevice[]}} */
export function managedDevices(seen, choices, ownId) {
  /** @type {Map<string,{info:DeviceInfo,files:boolean}>} */
  const byId = new Map();
  for (const s of seen) if (s.info.id !== ownId) byId.set(s.info.id, s);
  for (const [id, e] of Object.entries(choices))
    if (id !== ownId && !byId.has(id) && e.info) byId.set(id, { info: e.info, files: false });
  /** @type {ManagedDevice[]} */
  const active = [];
  /** @type {ManagedDevice[]} */
  const archived = [];
  for (const [id, s] of byId) {
    const e = choices[id];
    const row = {
      id,
      info: s.info,
      label: e?.nickname || s.info.name,
      nickname: e?.nickname ?? '',
      files: s.files,
      clearedBefore: e?.clearedBefore ?? '',
    };
    if (!e?.archived) active.push({ ...row, state: 'active' });
    else if (s.files) archived.push({ ...row, state: 'archived' });
  }
  const byLabel = (/** @type {ManagedDevice} */ a, /** @type {ManagedDevice} */ b) =>
    a.label.localeCompare(b.label);
  return { active: sorted(active, byLabel), archived: sorted(archived, byLabel) };
}
