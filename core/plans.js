/** @typedef {'yearly'|'weekly'|'lifetime'} PlanId */
/** @typedef {{pro:boolean,plan:PlanId|null,expiresAt:number|null,trialEndsAt:number|null,checkedAt:number,trialDays?:number}} Entitlement */
/* `trialDays` is the length of the trial in progress, when the store's offer gave one. */

export const productIds = /** @type {const} */ ({
  yearly: 'tech.isolated.screentime.pro.yearly',
  weekly: 'tech.isolated.screentime.pro.weekly',
  lifetime: 'tech.isolated.screentime.lifetime',
});
export const subscriptionIds = [productIds.yearly, productIds.weekly];
/** The free trial's usual length, used when the store doesn't give one (sample builds, old
 * records). The paywall shows the length from the store's offer (client/purchases.js). */
export const trialDays = 7;
/** The desktop app's free exports (desktop/main/exporter.js). The phone has no free tier. */
export const freeExports = 1;
/** Offline, an expired subscription keeps Pro this long, so a missed store check doesn't lock
 * anyone out. */
export const graceMs = 3 * 86400000;

/** A free trial's length as the store gives it. Weeks are kept as days ("7-day").
 * @typedef {{count:number,unit:'day'|'month'|'year'}} TrialLength */

/** A trial length from a store period: a unit ('day', 'week', 'month', 'year') and how many,
 * e.g. an App Store intro offer of 1 week, or Play's free-trial phase. Null when the store gives
 * no usable period.
 * @param {unknown} unit @param {unknown} count @returns {TrialLength|null} */
export function trialLength(unit, count) {
  const n = typeof count === 'string' ? Number(count) : count;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null;
  if (unit === 'day') return { count: n, unit: 'day' };
  if (unit === 'week') return { count: n * 7, unit: 'day' };
  if (unit === 'month' || unit === 'year') return { count: n, unit };
  return null;
}

/** A trial length from a Google Play ISO 8601 billing period ("P7D", "P1W", "P1M") repeated
 * `cycles` times. Null for anything else.
 * @param {unknown} iso @param {number} [cycles] @returns {TrialLength|null} */
export function trialFromPeriod(iso, cycles = 1) {
  const m = typeof iso === 'string' ? /^P(\d+)([DWMY])$/.exec(iso) : null;
  if (!m) return null;
  const units = /** @type {const} */ ({ D: 'day', W: 'week', M: 'month', Y: 'year' });
  return trialLength(units[/** @type {'D'|'W'|'M'|'Y'} */ (m[2])], Number(m[1]) * cycles);
}

/** "7 days", "1 month". @param {TrialLength} t */
export function trialSpan(t) {
  return `${t.count} ${t.unit}${t.count === 1 ? '' : 's'}`;
}

/** What a yearly price comes to per week, written like the store's own price ("$29.99" gives
 * "$0.58", "29,99 €" gives "0,58 €"). Empty when the price text can't be read safely, so the
 * paywall never shows a wrong amount.
 * @param {string} price the store's yearly price text @param {number|null} amount the same price as a number
 * @returns {string} */
export function weeklyPrice(price, amount) {
  const text = /\d(?:[\d.,'’\s]*\d)?/.exec(price)?.[0];
  if (!text || !amount || amount <= 0) return '';
  const decimals = /([.,])(\d{2})$/.exec(text);
  const whole = decimals ? text.slice(0, -3) : text;
  const read = Number(`${whole.replace(/\D/g, '')}.${decimals?.[2] ?? '0'}`);
  if (Math.abs(read - amount) > 0.005) return '';
  const [units = '', cents] = (amount / 52).toFixed(decimals ? 2 : 0).split('.');
  if (Number(`${units}.${cents ?? 0}`) === 0) return '';
  const group = /\D/.exec(whole)?.[0] ?? '';
  const grouped = units.replace(/\B(?=(\d{3})+$)/g, group);
  return price.replace(text, () => (decimals ? `${grouped}${decimals[1]}${cents}` : grouped));
}

/** How much less a year costs on the yearly plan than on the weekly one, in whole percent rounded
 * down. 0 when the prices can't be compared or the difference is too small to mention.
 * @param {{amount:number|null,currency:string}|undefined} yearly
 * @param {{amount:number|null,currency:string}|undefined} weekly */
export function yearlySaving(yearly, weekly) {
  if (!yearly?.amount || !weekly?.amount || yearly.currency !== weekly.currency) return 0;
  const pct = Math.floor((1 - yearly.amount / (weekly.amount * 52)) * 100);
  return pct >= 5 ? pct : 0;
}

/** About how many days a trial lasts, for reminders and the end date the phone keeps before the
 * store reports one. @param {TrialLength|null} t */
export function trialLengthDays(t) {
  if (!t) return trialDays;
  return t.count * (t.unit === 'year' ? 365 : t.unit === 'month' ? 30 : 1);
}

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
    request.destination !== 'endpoint' &&
    request.destination !== 'myselfmd'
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
  if (request.destination === 'myselfmd') missing.push('myself.md');
  return missing;
}
