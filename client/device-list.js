import { Directory } from 'expo-file-system';
import { getJSON, setJSON } from './db.js';
import { touch } from './store.js';
import { resolve } from './folder.js';
import { syncState } from './sync-state.js';
import { cloudOn, removeCloudDevice } from './cloud.js';
import { dateKey } from '../core/days.js';
import {
  applyDeviceAction,
  mergeDeviceChoices,
  parseDeviceAction,
  parseDeviceChoices,
} from '../core/device-list.js';
import { parseDeviceSettings, syncRoot } from '../core/sync.js';

/** Managing the device list on this phone (core/device-list.js): nicknames, the archive and
 * deleting a device's day files. This phone's choices are kept here and shared in its
 * `settings/<id>.json` on the next sync; the other devices' choices come from their files. */

/** @typedef {import('../core/device-list.js').DeviceChoices} DeviceChoices */

/** @returns {DeviceChoices} */
export function ownDeviceChoices() {
  return parseDeviceChoices(getJSON('devices-own', {}));
}

/** The other devices' choices, from the settings files last read from the folder
 * (client/names.js keeps them). @returns {DeviceChoices[]} */
function otherChoices() {
  /** @type {unknown} */
  const v = getJSON('aliases-others', []);
  return Array.isArray(v)
    ? v.flatMap((f) => {
        const parsed = parseDeviceSettings(
          JSON.stringify({ format: 'screentime.md.device-settings.v1', ...f }),
        );
        return parsed ? [parsed.devices] : [];
      })
    : [];
}

/** Every device's choices merged (newest per device wins). @returns {DeviceChoices} */
export function deviceChoices() {
  return mergeDeviceChoices([...otherChoices(), ownDeviceChoices()]);
}

/** Apply a rename, archive, restore or delete to another device. Deleting files removes its day
 * files from the sync folder (or from screentime.md Cloud and this phone's mirror) right away;
 * the choice reaches the other devices with this phone's next sync, which the caller starts.
 * @param {string} id @param {import('../core/sync.js').DeviceInfo|null} info @param {unknown} input */
export async function changeDevice(id, info, input) {
  if (!/^[a-z0-9-]{1,64}$/.test(id) || id === syncState().deviceId)
    throw new Error('Choose another device.');
  const action = parseDeviceAction(input);
  const next = applyDeviceAction(deviceChoices()[id], info, action, new Date());
  setJSON('devices-own', { ...ownDeviceChoices(), [id]: next });
  touch();
  if (action.type === 'deleteFiles' || action.type === 'delete') await deleteDays(id);
}

/** @param {string} id */
async function deleteDays(id) {
  const state = syncState();
  if (!state.folderId) return;
  if (cloudOn()) await removeCloudDevice(id);
  const root = await resolve(state.folderId);
  // Found through listings, not a joined path: Android document URIs (SAF) are not paths.
  let dir = /** @type {Directory|null} */ (root);
  for (const name of [syncRoot, 'devices', id]) {
    const found = dir?.list().find((i) => i instanceof Directory && i.name === name);
    dir = found instanceof Directory ? found : null;
  }
  dir?.delete();
}

/** Today's local date, for delete actions. */
export function today() {
  return dateKey(new Date());
}
