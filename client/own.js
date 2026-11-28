import { Platform } from 'react-native';
import { prefs, updatePrefs } from './prefs.js';
import { saveSyncState, syncState } from './sync-state.js';
import { resolveOwn } from '../core/multi-device.js';

/** Which Screen Time device is this phone. Screen Time reports every device of the Apple Account
 * and has no "this device" flag; the model narrows it down, and when two devices share the model
 * (two iPhones) the user picks once. */

/** The Screen Time model of this device. Android usage is always the phone's own (null). */
export const ownModel = Platform.OS === 'ios' ? (Platform.isPad ? 'ipad' : 'iphone') : null;

/** Names seen in the latest read, for the "Which iPhone is this?" screen. @type {string[]} */
let seen = [];

/** @param {import('../core/record.js').UsageRecord[]} records */
export function whoAmI(records) {
  const r = resolveOwn(records, ownModel, prefs().ownDeviceName);
  if (r.candidates.length) seen = r.candidates;
  return r;
}

/** Candidate names from the latest read (largest first) and the current choice. */
export function ownChoices() {
  return { candidates: seen, chosen: prefs().ownDeviceName };
}

/** Remember which device this phone is. The sync files are renamed after it on the next sync.
 * @param {string} name */
export function chooseOwn(name) {
  updatePrefs({ ownDeviceName: name.slice(0, 200) });
  if (syncState().deviceId) saveSyncState({ deviceName: name.slice(0, 200), lastSyncAt: null });
}
