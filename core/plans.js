/** @typedef {'yearly'|'weekly'|'lifetime'} PlanId */
/** @typedef {{pro:boolean,plan:PlanId|null,expiresAt:number|null,trialEndsAt:number|null,checkedAt:number}} Entitlement */

export const productIds = /** @type {const} */ ({
  yearly: 'tech.isolated.screentime.pro.yearly',
  weekly: 'tech.isolated.screentime.pro.weekly',
  lifetime: 'tech.isolated.screentime.lifetime',
});
export const subscriptionIds = [productIds.yearly, productIds.weekly];
export const trialDays = 7;
/** The desktop app's free exports (desktop/main/exporter.js). The phone has no free tier. */
export const freeExports = 1;
/** Offline, an expired subscription keeps Pro this long, so a missed store check doesn't lock
 * anyone out. */
export const graceMs = 3 * 86400000;

/** @returns {Entitlement} */
export function freeEntitlement() {
  return { pro: false, plan: null, expiresAt: null, trialEndsAt: null, checkedAt: 0 };
}

/** @param {string} productId @returns {PlanId|null} */
export function planFor(productId) {
  const entry = Object.entries(productIds).find(([, id]) => id === productId);
  return entry ? /** @type {PlanId} */ (entry[0]) : null;
}

/** Pro is active now: bought, and not past its expiry plus the offline grace period.
 * @param {Entitlement} entitlement @param {number} now */
export function proActive(entitlement, now) {
  return (
    entitlement.pro && (entitlement.expiresAt === null || now <= entitlement.expiresAt + graceMs)
  );
}

/** How a lapsed paywall describes what ended, from the last Pro entitlement seen ('none': this
 * phone never had Pro, e.g. it was set up before the free tier went away).
 * @param {Entitlement|null} lastPro @returns {'trial'|'subscription'|'none'} */
export function lapseReason(lastPro) {
  if (!lastPro) return 'none';
  return lastPro.trialEndsAt !== null ? 'trial' : 'subscription';
}

/** The phone's gate: a free download with a hard paywall. Without Pro, only the onboarding's
 * first note (Markdown, to a folder) is allowed. Empty means allowed.
 * @param {Entitlement} entitlement
 * @param {{first?:boolean,scheduled?:boolean,formats:import('./format.js').Format[],destination:import('./settings.js').DestinationKind}} request
 * @returns {string[]} */
export function phoneProRequired(entitlement, request) {
  if (entitlement.pro) return [];
  if (
    request.first &&
    !request.scheduled &&
    request.formats.every((f) => f === 'md') &&
    request.destination !== 'endpoint'
  )
    return [];
  return [request.scheduled ? 'Scheduled exports' : 'Exports'];
}

/** The desktop app's gate (desktop/main/exporter.js): what a request needs that its free tier
 * doesn't give. Empty means allowed.
 * @param {Entitlement} entitlement @param {number} exportsUsed
 * @param {{scheduled?:boolean,formats:import('./format.js').Format[],destination:import('./settings.js').DestinationKind}} request
 * @returns {string[]} */
export function proRequired(entitlement, exportsUsed, request) {
  if (entitlement.pro) return [];
  /** @type {string[]} */
  const missing = [];
  if (request.scheduled) missing.push('Scheduled exports');
  if (exportsUsed >= freeExports) missing.push('More than one export');
  if (request.formats.some((f) => f !== 'md')) missing.push('JSON and CSV');
  if (request.destination === 'endpoint') missing.push('Your own endpoint');
  return missing;
}
