import { Platform } from 'react-native';
import { canReadOwn, readRange, storePhoneName } from './usage.js';
import { readOtherDevices } from './devices.js';
import { syncState } from './sync-state.js';
import { aliases } from './names.js';
import { prefs } from './prefs.js';
import { sampleMode, storeShots } from './env.js';
import { localDays, localHourSlots } from '../core/days.js';
import { combineDay } from '../core/combined.js';
import { aliasRecords, markOwn } from '../core/multi-device.js';
import { nicknames } from '../core/device-list.js';
import { deviceChoices } from './device-list.js';
import { ownModel, whoAmI } from './own.js';
import { deviceDayFormat, filterRecords } from '../core/sync.js';
import { copy } from './platform.js';

/** All devices for a range of days: this phone read live from Screen Time, the others from the
 * sync folder, combined by `core/combined.js` (each device its own series, duplicates once). */

/** @typedef {{days:import('../core/days.js').Day[],combined:import('../core/combined.js').CombinedDay[],others:import('./devices.js').OtherDevices,ownId:string,ownAvailable:boolean}} CombinedLoad */

/** This phone as a device, before or after its first sync. */
export function ownDevice() {
  const s = syncState();
  return {
    id: s.deviceId ?? 'this-phone',
    name: sampleMode
      ? prefs().ownDeviceName || (storeShots ? storePhoneName : 'Sample iPhone')
      : s.deviceName || copy.thisPhone,
    platform: /** @type {'ios'|'android'} */ (Platform.OS === 'android' ? 'android' : 'ios'),
    kind: /** @type {const} */ ('phone'),
  };
}

/** `include`: an export's Include choices. Websites are not read when off, and records are
 * filtered before combining; app records stay so device totals hold (core/combined.js applyInclude
 * hides the lists). Leave it out for on-screen views.
 * @param {string[]} dates ascending, consecutive @param {boolean} [force]
 * @param {import('../core/format.js').Include} [include] @returns {Promise<CombinedLoad>} */
export async function loadCombined(dates, force = false, include) {
  const last = dates.at(-1) ?? '';
  const days = localDays(last, dates.length);
  const first = days[0];
  const final = days.at(-1);
  const device = ownDevice();
  if (!first || !final)
    return { days, combined: [], others: emptyOthers(), ownId: device.id, ownAvailable: false };
  const end = new Date(Math.min(Date.parse(final.end), Date.now())).toISOString();
  const names = aliases();
  // A phone without Screen Time data access still shows the other devices.
  const ownAvailable = await canReadOwn();
  const read = ownAvailable
    ? await readRange(first.start, end, include ? include.websites : true)
    : { apps: [], websites: [], running: [], warnings: [] };
  /** @param {import('../core/record.js').UsageRecord[]} records */
  const keep = (records) =>
    include ? filterRecords(records, { ...include, apps: true }) : records;
  const mine = [...read.apps, ...read.websites, ...read.running];
  const own = aliasRecords(markOwn(keep(mine), ownModel, whoAmI(mine).name), names);
  const others = await readOtherDevices(dates, force);
  const slots = localHourSlots(days);
  const mode = prefs().duplicates;
  const labels = nicknames(deviceChoices());
  const combined = days.map((day) =>
    combineDay(
      day,
      slots,
      [
        {
          format: deviceDayFormat,
          device,
          date: day.date,
          timezone: '',
          updatedAt: new Date().toISOString(),
          partial: Date.now() < Date.parse(day.end),
          records: own,
        },
        ...others.files
          .filter((f) => f.date === day.date && f.device.id !== device.id)
          .map((f) => ({ ...f, records: aliasRecords(keep(f.records), names) })),
      ],
      mode,
      labels,
    ),
  );
  return { days, combined, others, ownId: device.id, ownAvailable };
}

function emptyOthers() {
  return {
    files: [],
    latest: [],
    seen: [],
    settings: [],
    invalid: 0,
    pending: 0,
    folderError: '',
    folder: false,
  };
}
