import { getJSON, setJSON } from './db.js';
import { touch } from './store.js';

/** @typedef {{folderId:string|null,folderName:string,deviceId:string|null,deviceName:string,lastSyncAt:number|null,lastError:string,days:number,backfilledAt:number|null,backfillDays:number,viewOnly:boolean}} SyncState */

const key = 'sync';

/** @returns {SyncState} */
export function syncState() {
  return {
    folderId: null,
    folderName: '',
    deviceId: null,
    deviceName: '',
    lastSyncAt: null,
    lastError: '',
    days: 0,
    backfilledAt: null,
    backfillDays: 0,
    viewOnly: false,
    ...getJSON(key, {}),
  };
}
/** @param {Partial<SyncState>} patch */
export function saveSyncState(patch) {
  setJSON(key, { ...syncState(), ...patch });
  touch();
}
