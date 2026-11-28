import { displayName } from '../shared/core/names.js';
import { mergeAliases } from '../shared/core/sync.js';

/** @typedef {import('../shared/core/sync.js').DeviceDay} DeviceDay */
/** @typedef {{aliases:Record<string,string>,updatedAt:string,times:Record<string,string>}} OwnNames */

/** Names the user gave apps on any device: this Mac's own plus every other device's
 * `settings/<id>.json` (per app the newest change wins; an empty name clears it).
 * @param {OwnNames} own
 * @param {{updatedAt:string,aliases:Record<string,string>,times?:Record<string,string>}[]} others */
export function mergedAliases(own, others) {
  return mergeAliases([own, ...others]);
}

/** Give app records their alias before combining, so every list, chip, category and export
 * shows the same name. Identifiers stay as they are; websites are never renamed.
 * @param {DeviceDay[]} days @param {Record<string,string>} aliases @returns {DeviceDay[]} */
export function withAliases(days, aliases) {
  if (!Object.keys(aliases).length) return days;
  return days.map((d) => ({
    ...d,
    records: d.records.map((r) => {
      const n = /** @type {Record<string,unknown>} */ (r.native);
      const id = typeof n.identifier === 'string' ? n.identifier : null;
      if (r.type === 'websites' || !id || !aliases[id]) return r;
      return {
        ...r,
        native: { ...n, displayName: displayName(id, String(n.displayName ?? id), aliases) },
      };
    }),
  }));
}

/** Validated rename from the window. Each name carries the time it was set or cleared, so
 * merging picks the newest change per app whichever device wrote its file last.
 * @param {unknown} identifier @param {unknown} name @param {OwnNames} own @param {number} now
 * @returns {OwnNames} */
export function renamed(identifier, name, own, now) {
  if (typeof identifier !== 'string' || !identifier || identifier.length > 512)
    throw new Error('Invalid app.');
  if (typeof name !== 'string' || name.length > 80) throw new Error('Use at most 80 characters.');
  const at = new Date(now).toISOString();
  return {
    aliases: { ...own.aliases, [identifier]: name.trim() },
    times: { ...own.times, [identifier]: at },
    updatedAt: at,
  };
}
