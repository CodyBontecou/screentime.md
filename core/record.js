/** `running`: how long apps were open while the device was in use, focused or not. Never added
 * to focus time (core/running-sessions.js).
 * @typedef {'applications'|'websites'|'sessions'|'running'} UsageType */
/** @typedef {{type:UsageType,source:string,start:string|null,end:string|null,native:unknown}} UsageRecord */
/** @typedef {{type:UsageType,start:string,end:string,limit:number}} UsageQuery */
/** @typedef {{records:UsageRecord[],nextCursor:string|null,warnings:string[],capture:string}} UsagePage */

export const usageTypes = /** @type {const} */ ([
  'applications',
  'websites',
  'sessions',
  'running',
]);

/** Preserve platform fields; only the envelope is shared.
 * @param {UsageType} type @param {string} source @param {unknown} native
 * @returns {UsageRecord} */
export function record(type, source, native) {
  const value = object(native);
  const start = timestamp(value.startMs);
  const end = timestamp(value.endMs) ?? start;
  return { type, source, start, end, native };
}
/** @param {unknown} value @returns {Record<string,unknown>} */
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string,unknown>} */ (value)
    : {};
}
/** @param {unknown} value */
function timestamp(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
