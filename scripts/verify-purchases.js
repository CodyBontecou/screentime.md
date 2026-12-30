import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';

/** Checks client/purchases.js against a fake expo-iap store. Module hooks swap in stand-ins for
 * react-native, expo-iap, expo-notifications (client/notify.js) and SQLite (client/db.js). */

/** @type {Record<string,string>} */
const mocks = {
  'react-native': 'export const Platform = globalThis.__mock.platform;',
  'expo-iap': [
    'purchaseUpdatedListener',
    'purchaseErrorListener',
    'initConnection',
    'getActiveSubscriptions',
    'getAvailablePurchases',
    'finishTransaction',
    'requestPurchase',
    'deepLinkToSubscriptions',
    'syncIOS',
  ]
    .map((f) => `export const ${f} = (...a) => globalThis.__mock.store.${f}(...a);`)
    .join('\n'),
  'client/db.js': `export const getJSON = (k, f) => (globalThis.__mock.db.has(k) ? JSON.parse(globalThis.__mock.db.get(k)) : f);
export const setJSON = (k, v) => void globalThis.__mock.db.set(k, JSON.stringify(v));`,
  'client/notify.js': 'export const scheduleTrialReminder = async () => {};',
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in mocks) return { url: `mock:${specifier}`, shortCircuit: true };
    const resolved = next(specifier, context);
    const local = Object.keys(mocks).find((m) => resolved.url.endsWith(`/${m}`));
    return local ? { url: `mock:${local}`, shortCircuit: true } : resolved;
  },
  load(url, context, next) {
    if (!url.startsWith('mock:')) return next(url, context);
    return { format: 'module', source: mocks[url.slice(5)] ?? '', shortCircuit: true };
  },
});

/** @typedef {{productId:string,purchaseState:string,isAcknowledgedAndroid?:boolean,purchaseToken?:string,id?:string,transactionDate?:number,expirationDateIOS?:number,offerIOS?:{id:string,type:string,paymentMode:string}|null}} FakePurchase */
const store = {
  /** @type {((p:FakePurchase)=>void)|null} */
  onPurchase: null,
  /** @type {((e:{code:string,message?:string})=>void)|null} */
  onError: null,
  online: true,
  /** @type {FakePurchase[]} */
  purchases: [],
  /** @type {{productId:string,isActive:boolean,expirationDateIOS?:number}[]} */
  subscriptions: [],
  /** @type {FakePurchase[]} */
  finished: [],
  /** @type {any[]} */
  deepLinks: [],
  /** What requestPurchase does once the sheet would show. */
  onRequest: /** @type {(sku: string) => any} */ (() => {}),
  /** @param {(p:FakePurchase)=>void} f */
  purchaseUpdatedListener(f) {
    this.onPurchase = f;
  },
  /** @param {(e:{code:string,message?:string})=>void} f */
  purchaseErrorListener(f) {
    this.onError = f;
  },
  async initConnection() {
    return true;
  },
  async getActiveSubscriptions() {
    if (!this.online) throw new Error('offline');
    return this.subscriptions;
  },
  async getAvailablePurchases() {
    if (!this.online) throw new Error('offline');
    return this.purchases;
  },
  /** @param {{purchase:FakePurchase}} args */
  async finishTransaction({ purchase }) {
    this.finished.push(purchase);
  },
  /** @param {{request:{apple:{sku:string}}}} args */
  async requestPurchase({ request }) {
    return this.onRequest(request.apple.sku);
  },
  /** @param {any} options */
  async deepLinkToSubscriptions(options) {
    this.deepLinks.push(options);
  },
  async syncIOS() {},
};
const platform = { OS: 'android' };
/** @type {Map<string,string>} */
const db = new Map();
// client/env.js reads React Native's __DEV__; run as a store build, where QA switches are off.
Object.assign(globalThis, { __DEV__: false, __mock: { store, platform, db } });

const { productIds, proActive } = await import('../core/plans.js');
const purchases = await import('../client/purchases.js');
const { entitlement, saveEntitlement } = await import('../client/store.js');

function reset() {
  store.online = true;
  store.purchases = [];
  store.subscriptions = [];
  store.finished = [];
  store.deepLinks = [];
  store.onRequest = () => {};
  db.clear();
}
const tick = () => new Promise((r) => setImmediate(r));
const day = 86400000;

// Android: an owned purchase that was never acknowledged (completed outside the app) is
// acknowledged on refresh and on restore; acknowledged and pending ones are left alone.
reset();
const unacked = {
  productId: productIds.yearly,
  purchaseState: 'purchased',
  isAcknowledgedAndroid: false,
};
const acked = {
  productId: productIds.weekly,
  purchaseState: 'purchased',
  isAcknowledgedAndroid: true,
};
const waitingPay = {
  productId: productIds.lifetime,
  purchaseState: 'pending',
  isAcknowledgedAndroid: false,
};
const foreign = {
  productId: 'other.app.thing',
  purchaseState: 'purchased',
  isAcknowledgedAndroid: false,
};
store.purchases = [unacked, acked, waitingPay, foreign];
store.subscriptions = [{ productId: productIds.yearly, isActive: true }];
let ent = await purchases.refreshEntitlement();
assert.deepEqual(
  store.finished,
  [unacked],
  'Refresh acknowledges only the unacknowledged owned purchase',
);
assert.equal(ent.pro, true);
assert.equal(ent.plan, 'yearly');
assert.equal(ent.plan === 'yearly' && ent.expiresAt, null, 'Play gives no expiry date');
assert.equal(entitlement().pro, true, 'A pending lifetime payment does not count as lifetime');
store.finished = [];
await purchases.restore();
assert.deepEqual(store.finished, [unacked], 'Restore acknowledges it too');

// iOS: getAvailablePurchases returns finished transactions; nothing to acknowledge.
reset();
platform.OS = 'ios';
store.purchases = [{ productId: productIds.lifetime, purchaseState: 'purchased' }];
await purchases.refreshEntitlement();
assert.deepEqual(store.finished, [], 'iOS refresh finishes nothing');

// iOS after a reinstall, mid-trial: no local marker, so the trial comes from StoreKit's purchase.
reset();
const bought = Date.now() - 2 * day;
const trialPurchase = {
  productId: productIds.yearly,
  purchaseState: 'purchased',
  transactionDate: bought,
  expirationDateIOS: bought + 7 * day,
  offerIOS: { id: '', type: '1', paymentMode: 'FREE_TRIAL' },
};
store.subscriptions = [
  { productId: productIds.yearly, isActive: true, expirationDateIOS: bought + 7 * day },
];
store.purchases = [trialPurchase];
ent = await purchases.refreshEntitlement();
assert.equal(ent.trialEndsAt, bought + 7 * day, 'A reinstall keeps the trial end date');
assert.equal(ent.trialDays, 7);
// This phone's own marker still wins (sandbox trials last minutes, not the week on the paywall).
db.set(
  'trial-started',
  JSON.stringify({ productId: productIds.yearly, at: bought + day, days: 7 }),
);
assert.equal((await purchases.refreshEntitlement()).trialEndsAt, bought + 8 * day);
db.clear();
// Not trials: a renewal (no offer), a paid intro offer, another plan's trial, one that ended.
for (const other of [
  { ...trialPurchase, offerIOS: null },
  { ...trialPurchase, offerIOS: { id: '', type: '1', paymentMode: 'PAY_UP_FRONT' } },
  { ...trialPurchase, productId: productIds.weekly },
  { ...trialPurchase, expirationDateIOS: Date.now() - 1 },
]) {
  store.purchases = [other];
  ent = await purchases.refreshEntitlement();
  assert.equal(ent.pro, true);
  assert.equal(ent.trialEndsAt, null, 'Only an active free trial counts as one');
}
platform.OS = 'android';

// A pending purchase is not finished: buy() resolves 'pending', and the listener turns Pro on
// once the payment completes.
reset();
const yearly = /** @type {const} */ ({
  id: 'yearly',
  price: '$1',
  amount: 1,
  currency: 'USD',
  trial: true,
  trialLength: { count: 7, unit: 'day' },
  offerToken: 'tok',
  available: true,
});
store.onRequest = (/** @type {string} */ sku) =>
  setImmediate(() => store.onPurchase?.({ productId: sku, purchaseState: 'pending' }));
assert.equal(await purchases.buy(yearly), 'pending');
await tick();
assert.deepEqual(store.finished, [], 'A pending purchase is not finished');
assert.equal(entitlement().pro, false, 'No Pro while the payment is pending');
assert.equal(db.has('trial-started'), false, 'No trial marker before the purchase completes');
const paid = {
  productId: productIds.yearly,
  purchaseState: 'purchased',
  isAcknowledgedAndroid: false,
};
store.subscriptions = [{ productId: productIds.yearly, isActive: true }];
store.purchases = [{ ...paid, isAcknowledgedAndroid: true }];
store.onPurchase?.(paid);
for (let i = 0; i < 5; i++) await tick();
assert.deepEqual(store.finished, [paid], 'The completed payment is finished by the listener');
assert.equal(entitlement().pro, true, 'Pro turns on when the pending payment completes');
assert.ok(entitlement().trialEndsAt, 'The completed trial purchase is labelled as a trial');

// A completed purchase: buy() resolves 'active'.
reset();
store.onRequest = (/** @type {string} */ sku) => {
  store.subscriptions = [{ productId: sku, isActive: true }];
  setImmediate(() => store.onPurchase?.({ productId: sku, purchaseState: 'purchased' }));
};
assert.equal(await purchases.buy({ ...yearly, trial: false }), 'active');
assert.equal(entitlement().plan, 'yearly');
assert.equal(entitlement().trialEndsAt, null);

// Cancelling clears the trial intent: a later non-trial purchase isn't labelled a trial.
reset();
store.onRequest = () => setImmediate(() => store.onError?.({ code: 'user-cancelled' }));
await assert.rejects(purchases.buy(yearly), /cancelled/);
assert.equal(db.has('trial-started'), false, 'A cancelled trial leaves no marker');
// A cancel that rejects requestPurchase itself is reported the same way.
store.onRequest = () => {
  throw Object.assign(new Error('User cancelled the purchase'), { code: 'user-cancelled' });
};
await assert.rejects(purchases.buy(yearly), /^Error: cancelled$/);
store.onRequest = () => {
  throw new Error('Store unavailable');
};
await assert.rejects(purchases.buy(yearly), /Store unavailable/);
store.onRequest = (/** @type {string} */ sku) => {
  store.subscriptions = [{ productId: sku, isActive: true }];
  setImmediate(() => store.onPurchase?.({ productId: sku, purchaseState: 'purchased' }));
};
assert.equal(await purchases.buy({ ...yearly, trial: false }), 'active');
assert.equal(entitlement().trialEndsAt, null, 'A later paid purchase is not labelled a trial');

// Ask to Buy: StoreKit reports a deferred payment.
reset();
store.onRequest = () => setImmediate(() => store.onError?.({ code: 'deferred-payment' }));
assert.equal(await purchases.buy(yearly), 'pending');

// No answer from the store at all: buy() gives up waiting after buyTimeoutMs.
reset();
mock.timers.enable({ apis: ['setTimeout'] });
const silent = purchases.buy({ ...yearly, trial: false });
for (let i = 0; i < 5; i++) await tick();
mock.timers.tick(purchases.buyTimeoutMs);
assert.equal(await silent, 'pending', 'buy() resolves as pending when the store never answers');
mock.timers.reset();

// iOS: the app checks the entitlement when the payment sheet closes. That check can start before
// the purchase is listed and end after the listener's own: it must not turn Pro back off.
reset();
platform.OS = 'ios';
const weekAhead = Date.now() + 7 * day;
const paidIos = {
  id: '1',
  productId: productIds.yearly,
  purchaseState: 'purchased',
  expirationDateIOS: weekAhead,
};
const activeIos = { productId: productIds.yearly, isActive: true, expirationDateIOS: weekAhead };
/** @type {() => void} */
let release = () => {};
const held = new Promise((r) => (release = () => r(undefined)));
const listPurchases = store.getAvailablePurchases;
let firstList = true;
store.getAvailablePurchases = async function () {
  if (firstList) {
    firstList = false;
    await held;
  }
  return this.purchases;
};
const stale = purchases.refreshEntitlement();
for (let i = 0; i < 5; i++) await tick();
store.onRequest = () => {
  store.subscriptions = [activeIos];
  setImmediate(() => store.onPurchase?.(paidIos));
};
assert.equal(await purchases.buy({ ...yearly, trial: false }), 'active');
release();
assert.equal((await stale).pro, true, 'A stale check returns the newer answer');
assert.equal(entitlement().pro, true, 'A stale check does not turn Pro off after a purchase');
store.getAvailablePurchases = listPurchases;

// iOS: StoreKit confirmed the purchase but doesn't list it as active yet. Pro is on anyway, and a
// check right after keeps it on.
reset();
store.onRequest = () => setImmediate(() => store.onPurchase?.(paidIos));
assert.equal(await purchases.buy(yearly), 'active');
assert.equal(entitlement().pro, true, 'A confirmed purchase is Pro before StoreKit lists it');
assert.equal(entitlement().expiresAt, weekAhead);
assert.ok(entitlement().trialEndsAt, 'It is still labelled as a trial');
assert.equal((await purchases.refreshEntitlement()).pro, true);
// Only briefly: once StoreKit has had time, its answer decides (a refund, an expiry).
mock.timers.enable({ apis: ['Date'], now: Date.now() + 61000 });
assert.equal((await purchases.refreshEntitlement()).pro, false, 'Then the store decides');
mock.timers.reset();

// iOS: buying again what the account already owns returns the purchase with no listener event.
reset();
store.onRequest = () => {
  store.subscriptions = [activeIos];
  return paidIos;
};
assert.equal(await purchases.buy({ ...yearly, trial: false }), 'active', 'No event needed');
assert.equal(entitlement().pro, true);

// iOS: a transaction that has already expired is not reported as a success.
reset();
store.onRequest = () => ({ ...paidIos, expirationDateIOS: Date.now() - 1000 });
await assert.rejects(purchases.buy({ ...yearly, trial: false }), /no active plan/);
assert.equal(entitlement().pro, false);
platform.OS = 'android';

// Android offline: a cached subscription has no expiry date, so Pro lasts three days past the
// last successful store check, then ends.
reset();
const now = Date.now();
saveEntitlement({
  pro: true,
  plan: 'yearly',
  expiresAt: null,
  trialEndsAt: null,
  checkedAt: now - 2 * day,
});
store.online = false;
ent = await purchases.currentEntitlement();
assert.equal(proActive(ent, now), true, 'Two days offline keeps Pro');
saveEntitlement({
  pro: true,
  plan: 'yearly',
  expiresAt: null,
  trialEndsAt: null,
  checkedAt: now - 4 * day,
});
ent = await purchases.currentEntitlement();
assert.equal(proActive(ent, now), false, 'Four days offline ends a cached Android subscription');
assert.equal(await purchases.hasPro(), false);
saveEntitlement({
  pro: true,
  plan: 'lifetime',
  expiresAt: null,
  trialEndsAt: null,
  checkedAt: now - 30 * day,
});
assert.equal(await purchases.hasPro(), true, 'Lifetime never lapses offline');
saveEntitlement({
  pro: true,
  plan: 'weekly',
  expiresAt: now - 2 * day,
  trialEndsAt: null,
  checkedAt: now - day,
});
assert.equal(await purchases.hasPro(), true, 'iOS expiry keeps its own three-day grace');

// "Manage subscription" opens the active subscription, not always the yearly one.
reset();
store.subscriptions = [{ productId: productIds.weekly, isActive: true }];
await purchases.manageSubscriptions();
assert.deepEqual(store.deepLinks, [{ skuAndroid: productIds.weekly }]);
store.deepLinks = [];
store.online = false;
saveEntitlement({ pro: true, plan: 'weekly', expiresAt: null, trialEndsAt: null, checkedAt: now });
await purchases.manageSubscriptions();
assert.deepEqual(store.deepLinks, [{ skuAndroid: productIds.weekly }], 'Offline: the cached plan');

console.log('purchases ok');
