import { join, normalize } from 'node:path';

/** The folder "Use iCloud Drive" suggests; the iPhone app suggests the same name. */
export const syncFolderName = 'screentime.md sync';

/** What a pick in the "Use iCloud Drive" dialog means: confirming iCloud Drive itself creates
 * the suggested folder inside it; any other folder (e.g. the one the iPhone already uses) is
 * used as it is. @param {string} picked @param {string} root */
export function icloudChoice(picked, root) {
  const strip = (/** @type {string} */ p) => normalize(p).replace(/\/+$/, '');
  return strip(picked) === strip(root)
    ? { path: join(strip(root), syncFolderName), create: true }
    : { path: strip(picked), create: false };
}
