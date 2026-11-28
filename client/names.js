import { getJSON, setJSON } from './db.js';
import { touch } from './store.js';
import { mergeAliases, parseDeviceSettings } from '../core/sync.js';

/** Names the user gave apps that Screen Time reports only as a bundle ID. This phone's own names
 * are kept here and written to `settings/<device id>.json` on sync; other devices' files are read
 * from the sync folder and merged (newer wins per app; an empty name clears it). */

/** @typedef {{updatedAt:string,aliases:Record<string,string>,times:Record<string,string>}} AliasFile */

/** @returns {AliasFile} */
export function ownAliases() {
  /** @type {{updatedAt?:unknown,aliases?:unknown,times?:unknown}} */
  const v = getJSON('aliases-own', {});
  /** @type {Record<string,string>} */
  const aliases = {};
  /** @type {Record<string,string>} */
  const times = {};
  const stored =
    v.times && typeof v.times === 'object' ? /** @type {Record<string,unknown>} */ (v.times) : {};
  if (v.aliases && typeof v.aliases === 'object')
    for (const [k, a] of Object.entries(v.aliases).slice(0, 500))
      if (typeof a === 'string' && k.length <= 512) {
        aliases[k] = a.trim().slice(0, 80);
        const t = stored[k];
        if (typeof t === 'string') times[k] = t;
      }
  return { updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '', aliases, times };
}

/** Other devices' settings files, as last read from the sync folder. @returns {AliasFile[]} */
function otherAliases() {
  /** @type {unknown} */
  const v = getJSON('aliases-others', []);
  return Array.isArray(v)
    ? v.flatMap((f) => {
        const parsed = parseDeviceSettings(
          JSON.stringify({ format: 'screentime.md.device-settings.v1', ...f }),
        );
        return parsed
          ? [{ updatedAt: parsed.updatedAt, aliases: parsed.aliases, times: parsed.times }]
          : [];
      })
    : [];
}

/** @param {{device:string,updatedAt:string,aliases:Record<string,string>,times:Record<string,string>}[]} files */
export function saveOtherAliases(files) {
  const before = JSON.stringify(getJSON('aliases-others', []));
  if (before === JSON.stringify(files)) return;
  setJSON('aliases-others', files);
  touch();
}

/** Every device's names merged. */
export function aliases() {
  return mergeAliases([...otherAliases(), ownAliases()]);
}

/** Name an app (an empty name clears it on every device). Each name keeps the time it was set,
 * so the newest change wins whichever device writes its file later.
 * @param {string} identifier @param {string} name */
export function setAlias(identifier, name) {
  const own = ownAliases();
  const now = new Date().toISOString();
  setJSON('aliases-own', {
    updatedAt: now,
    aliases: { ...own.aliases, [identifier]: name.trim().slice(0, 80) },
    times: { ...own.times, [identifier]: now },
  });
  touch();
}
