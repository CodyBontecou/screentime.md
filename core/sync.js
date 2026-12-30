import { assertNoDemo } from './demo.js';
import { parseDeviceChoices } from './device-list.js';

/** @typedef {'ios'|'android'|'macos'|'windows'|'linux'} DevicePlatform */
/** @typedef {{id:string,name:string,platform:DevicePlatform,kind:'phone'|'computer'}} DeviceInfo */
/** @typedef {{format:typeof deviceDayFormat,device:DeviceInfo,date:string,timezone:string,updatedAt:string,partial:boolean,records:import('./record.js').UsageRecord[]}} DeviceDay */

/** Each device writes only `devices/<device id>/<YYYY-MM-DD>.json` inside the sync folder, so
 * devices never write the same file and a file sync service never has to merge. */
export const deviceDayFormat = 'screentime.md.device-day.v1';
export const syncRoot = 'screentime.md';
const platforms = ['ios', 'android', 'macos', 'windows', 'linux'];
const types = ['applications', 'websites', 'sessions', 'running'];
const maxRecords = 200000;

/** Lower-case id from a display name plus a random suffix chosen once per install.
 * @param {string} name @param {string} suffix */
export function deviceId(name, suffix) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'device';
  return `${base}-${suffix
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8)}`;
}

/** Folder-relative path of one device's day file. @param {string} id @param {string} date */
export function deviceDayPath(id, date) {
  if (!/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('Invalid device id.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date.');
  return `devices/${id}/${date}.json`;
}

/** Keep only what the person chose to include: drop website records when websites is off, app,
 * session and running records when apps is off, and strip pickups/notifications and category
 * fields when those are off. Used for uploads that must honour Export's Include choices.
 * @param {import('./record.js').UsageRecord[]} records @param {import('./format.js').Include} include
 * @returns {import('./record.js').UsageRecord[]} */
export function filterRecords(records, include) {
  /** @type {import('./record.js').UsageRecord[]} */
  const out = [];
  for (const r of records) {
    if (r.type === 'websites' ? !include.websites : !include.apps) continue;
    if (include.pickups && include.categories) {
      out.push(r);
      continue;
    }
    const native = isObjectValue(r.native) ? { ...r.native } : r.native;
    if (isObjectValue(native)) {
      if (!include.pickups) {
        delete native.pickups;
        delete native.notifications;
      }
      if (!include.categories) delete native.category;
    }
    out.push({ ...r, native });
  }
  return out;
}

/** @param {unknown} value @returns {value is Record<string,unknown>} */
const isObjectValue = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** @param {DeviceInfo} device @param {string} date @param {string} timezone
 * @param {import('./record.js').UsageRecord[]} records @param {{partial:boolean,now:Date}} options
 * @returns {string} */
export function serializeDeviceDay(device, date, timezone, records, options) {
  assertNoDemo(records, 'written to the sync folder');
  /** @type {DeviceDay} */
  const value = {
    format: deviceDayFormat,
    device,
    date,
    timezone,
    updatedAt: options.now.toISOString(),
    partial: options.partial,
    records,
  };
  return JSON.stringify(value);
}

/** @param {unknown} value @returns {value is Record<string,unknown>} */
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @param {number} max */
const str = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

/** Validate a device day file written by any screentime.md app. Invalid records are dropped
 * and counted; an invalid envelope returns null.
 * @param {string} text @returns {{day:DeviceDay,dropped:number}|null} */
export function parseDeviceDay(text) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || value.format !== deviceDayFormat) return null;
  const device = value.device;
  if (
    !isObject(device) ||
    !str(device.id, 64) ||
    !str(device.name, 200) ||
    !platforms.includes(/** @type {string} */ (device.platform)) ||
    (device.kind !== 'phone' && device.kind !== 'computer')
  )
    return null;
  if (!str(value.date, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(/** @type {string} */ (value.date)))
    return null;
  if (!Array.isArray(value.records) || value.records.length > maxRecords) return null;
  let dropped = 0;
  /** @type {import('./record.js').UsageRecord[]} */
  const records = [];
  for (const r of value.records) {
    if (
      !isObject(r) ||
      !types.includes(/** @type {string} */ (r.type)) ||
      !str(r.source, 200) ||
      !str(r.start, 40) ||
      !str(r.end, 40) ||
      !isObject(r.native)
    ) {
      dropped++;
      continue;
    }
    records.push(
      /** @type {import('./record.js').UsageRecord} */ ({
        type: r.type,
        source: r.source,
        start: r.start,
        end: r.end,
        native: r.native,
      }),
    );
  }
  return {
    day: {
      format: deviceDayFormat,
      device: /** @type {DeviceInfo} */ ({
        id: device.id,
        name: device.name,
        platform: device.platform,
        kind: device.kind,
      }),
      date: /** @type {string} */ (value.date),
      timezone: typeof value.timezone === 'string' ? value.timezone : '',
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
      partial: value.partial === true,
      records,
    },
    dropped,
  };
}

/** Usage records for exact sessions (desktop apps, browser sites, or running apps).
 * @param {import('./focus-sessions.js').FocusSession[]} sessions
 * @param {{type:'sessions'|'websites'|'running',source:string,deviceName:string,browser?:string}} meta
 * @returns {import('./record.js').UsageRecord[]} */
export function sessionRecords(sessions, meta) {
  return sessions.map((s) => ({
    type: meta.type,
    source: meta.source,
    start: new Date(s.startMs).toISOString(),
    end: new Date(s.endMs).toISOString(),
    native: {
      identifier: s.identifier,
      displayName: s.name,
      startMs: s.startMs,
      endMs: s.endMs,
      durationMs: s.durationMs,
      granularity: s.granularity,
      deviceName: meta.deviceName,
      endReason: s.endReason,
      ...(meta.browser ? { browser: meta.browser } : {}),
    },
  }));
}

/** Per-device settings shared through the sync folder (`settings/<device id>.json`), written only
 * by that device. Today: the names the user gave unnamed apps. */
export const deviceSettingsFormat = 'screentime.md.device-settings.v1';

/** @param {string} id */
export function deviceSettingsPath(id) {
  if (!/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('Invalid device id.');
  return `settings/${id}.json`;
}

/** What a device says about itself in its settings file. A phone without Screen Time data access
 * writes no day files, so this is the only way the other devices learn it is there.
 * @typedef {{info:DeviceInfo,model:string,viewOnly:boolean,seenAt:string}} DeviceAbout */
/** `devices`: what the user chose for each device on this one (core/device-list.js).
 * @typedef {{device:string,updatedAt:string,aliases:Record<string,string>,times:Record<string,string>,about:DeviceAbout|null,devices:import('./device-list.js').DeviceChoices}} DeviceSettings */

/** `times` (optional) holds when each name was set or cleared (ISO), so merging picks the newest
 * name per app even when an older device writes its file later. A cleared name is kept as "".
 * `about` (optional) describes the device: name, model, whether it is view only, last seen.
 * @param {string} deviceId @param {Record<string,string>} aliases @param {Date} now
 * @param {Record<string,string>} [times]
 * @param {{info:DeviceInfo,model?:string,viewOnly:boolean,seenAt:Date}|null} [about]
 * @param {import('./device-list.js').DeviceChoices} [devices] nicknames, archive, deleted files */
export function serializeDeviceSettings(
  deviceId,
  aliases,
  now,
  times = {},
  about = null,
  devices = {},
) {
  return JSON.stringify({
    format: deviceSettingsFormat,
    device: deviceId,
    updatedAt: now.toISOString(),
    aliases,
    times,
    ...(about
      ? {
          about: {
            info: about.info,
            model: about.model ?? '',
            viewOnly: about.viewOnly,
            seenAt: about.seenAt.toISOString(),
          },
        }
      : {}),
    ...(Object.keys(devices).length ? { devices } : {}),
  });
}

/** @param {string} text @returns {DeviceSettings|null} */
export function parseDeviceSettings(text) {
  /** @type {unknown} */
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v) || v.format !== deviceSettingsFormat || !str(v.device, 64)) return null;
  /** @type {Record<string,string>} */
  const aliases = {};
  if (isObject(v.aliases))
    for (const [k, a] of Object.entries(v.aliases).slice(0, 500))
      if (k.length <= 512 && typeof a === 'string') aliases[k] = a.trim().slice(0, 80);
  /** @type {Record<string,string>} */
  const times = {};
  if (isObject(v.times))
    for (const [k, t] of Object.entries(v.times).slice(0, 500))
      if (k in aliases && typeof t === 'string' && Number.isFinite(Date.parse(t))) times[k] = t;
  return {
    device: /** @type {string} */ (v.device),
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
    aliases,
    times,
    about: parseAbout(v.about, /** @type {string} */ (v.device)),
    devices: parseDeviceChoices(v.devices),
  };
}

/** @param {unknown} v @param {string} id @returns {DeviceAbout|null} */
function parseAbout(v, id) {
  if (!isObject(v) || !isObject(v.info)) return null;
  const i = v.info;
  if (i.id !== id || !str(i.name, 200) || !platforms.includes(/** @type {string} */ (i.platform)))
    return null;
  if (i.kind !== 'phone' && i.kind !== 'computer') return null;
  if (typeof v.seenAt !== 'string' || !Number.isFinite(Date.parse(v.seenAt))) return null;
  return {
    info: {
      id,
      name: /** @type {string} */ (i.name),
      platform: /** @type {DevicePlatform} */ (i.platform),
      kind: i.kind,
    },
    model: typeof v.model === 'string' ? v.model.slice(0, 80) : '',
    viewOnly: v.viewOnly === true,
    seenAt: v.seenAt,
  };
}

/** Merge every device's names. Per app the newest change wins (its `times` entry, else the
 * file's `updatedAt`); an empty name is a deliberate clear.
 * @param {{updatedAt:string,aliases:Record<string,string>,times?:Record<string,string>}[]} files */
export function mergeAliases(files) {
  /** @type {Map<string,{name:string,at:number}>} */
  const best = new Map();
  for (const f of files)
    for (const [k, name] of Object.entries(f.aliases)) {
      const at = Date.parse(f.times?.[k] ?? f.updatedAt) || 0;
      const prev = best.get(k);
      if (!prev || at >= prev.at) best.set(k, { name, at });
    }
  /** @type {Record<string,string>} */
  const out = {};
  for (const [k, v] of best) if (v.name) out[k] = v.name;
  return out;
}
