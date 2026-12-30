import { sampleMode } from '../../client/env.js';

/** Whether an export covers this phone or every synced device. A phone that can't share its own
 * data always exports all of them. Demo data is never mixed with other devices.
 * @param {{sync:{folderId:string|null,viewOnly?:boolean},demo:boolean,chosen:'phone'|'all'}} state
 * @returns {{canAll:boolean,viewOnly:boolean,scope:'phone'|'all'}} */
export function exportScope({ sync, demo, chosen }) {
  const canAll = !demo && (sampleMode || !!sync.folderId);
  const viewOnly = canAll && !!sync.viewOnly && !sampleMode;
  return { canAll, viewOnly, scope: viewOnly ? 'all' : canAll ? chosen : 'phone' };
}
