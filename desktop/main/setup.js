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

/** Where "Get the extension" goes, per browser. No store listings exist yet, so both open the
 * website; replace them here once the listings are live. Safari's extension ships with the app
 * and is turned on in Safari's settings. */
export const extensionLinks = /** @type {const} */ ({
  chrome: 'https://screentime.md/',
  firefox: 'https://screentime.md/',
});

/** Links on the unlock screen. */
export const legalLinks = /** @type {const} */ ({
  terms: 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
  privacy: 'https://screentime.md/privacy/',
});
