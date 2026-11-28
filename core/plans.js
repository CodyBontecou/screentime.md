/** @typedef {'yearly'|'weekly'|'lifetime'} PlanId */
/** @typedef {{pro:boolean,plan:PlanId|null,expiresAt:number|null,trialEndsAt:number|null,checkedAt:number}} Entitlement */

export const productIds = /** @type {const} */ ({
  yearly: 'tech.isolated.screentime.pro.yearly',
  weekly: 'tech.isolated.screentime.pro.weekly',
  lifetime: 'tech.isolated.screentime.lifetime',
});
export const subscriptionIds = [productIds.yearly, productIds.weekly];
export const trialDays = 7;
export const freeExports = 1;

/** @returns {Entitlement} */
export function freeEntitlement() {
  return { pro: false, plan: null, expiresAt: null, trialEndsAt: null, checkedAt: 0 };
}

/** @param {string} productId @returns {PlanId|null} */
export function planFor(productId) {
  const entry = Object.entries(productIds).find(([, id]) => id === productId);
  return entry ? /** @type {PlanId} */ (entry[0]) : null;
}

/** What a request needs that the free tier doesn't give. Empty means allowed.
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
