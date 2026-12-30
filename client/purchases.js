import { Platform } from 'react-native';
import {
  freeEntitlement,
  planFor,
  proActive,
  productIds,
  subscriptionIds,
  trialDays,
  trialFromPeriod,
  trialLength,
  trialLengthDays,
} from '../core/plans.js';
import { entitlement, lastPro, saveEntitlement } from './store.js';
import { getJSON, setJSON } from './db.js';
import { devPro, sampleMode } from './env.js';
import { scheduleTrialReminder } from './notify.js';
import { copy } from './platform.js';

/** @typedef {import('../core/plans.js').PlanId} PlanId */
/** @typedef {import('../core/plans.js').TrialLength} TrialLength */
/** A plan as the store sells it. `trialLength` is the free trial's length from the store's offer,
 * null when the store doesn't say (then the paywall names no length). `amount` and `currency` are
 * the price as a number, for comparing plans; `price` is the store's own text.
 * @typedef {{id:PlanId,price:string,amount:number|null,currency:string,trial:boolean,trialLength:TrialLength|null,offerToken:string|null,available:boolean}} Offer */

/** All payments go through StoreKit or Google Play. Entitlement is checked on the phone; there
 * is no account. Only screentime.md Cloud asks its server to confirm a purchase with the store
 * (purchaseProof). */
async function iap() {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android')
    throw new Error('Purchases need the iOS or Android app.');
  return import('expo-iap');
}

/** @typedef {'active'|'pending'} BuyResult */

/** @type {Promise<void>|null} */
let connection = null;
/** @type {null|{productId:string,resolve:(result:BuyResult)=>void,reject:(e:Error)=>void}} */
let pending = null;
/** The free trial buy() asked for. Saved as 'trial-started' only once that purchase completes,
 * so a cancelled or failed attempt can't label a later purchase as a trial. */
/** @type {null|{productId:string,at:number,days:number}} */
let trialIntent = null;

/** How long buy() waits for the store before reporting the payment as pending (Ask to Buy,
 * deferred or slow payments). The purchase listener still turns Pro on when it completes. */
export const buyTimeoutMs = 3 * 60000;
/** Offline, Pro stays on this long past the last store check (or the iOS expiry date). */
const offlineGraceMs = 3 * 86400000;

/** The last purchase StoreKit confirmed in this run. StoreKit can take a moment to list a new
 * purchase among the active ones, so for `confirmedMs` a check that doesn't find it yet still
 * counts it as Pro. */
/** @type {null|{productId:string,expiresAt:number|null,at:number}} */
let confirmed = null;
const confirmedMs = 60000;
/** Entitlement checks overlap (coming back from the payment sheet starts one). Each gets a
 * number, so one that started earlier but ends later can't overwrite a newer answer. */
let checks = 0;
let savedCheck = 0;

/** @param {BuyResult} result */
function settle(result) {
  pending?.resolve(result);
  pending = null;
}

/** Finish a purchase the store reported and turn Pro on. It can arrive twice, from the purchase
 * listener and as requestPurchase's result; handling it again changes nothing.
 * @param {Awaited<ReturnType<typeof iap>>} store @param {any} purchase
 * @param {boolean} [requested] it is the result of buy()'s own request, whatever its product (for
 *   a plan change StoreKit can return the current plan) */
async function handlePurchase(store, purchase, requested = false) {
  const ours = () => pending && (requested || pending.productId === purchase.productId);
  try {
    // A pending payment (cash, bank transfer) isn't paid yet: finishing it now would fail
    // or acknowledge nothing. The listener fires again once it completes.
    if (purchase.purchaseState === 'pending') {
      if (ours()) settle('pending');
      return;
    }
    await store.finishTransaction({ purchase, isConsumable: false });
    if (trialIntent && trialIntent.productId === purchase.productId) {
      setJSON('trial-started', trialIntent);
      trialIntent = null;
    }
    if (Platform.OS === 'ios' && planFor(purchase.productId))
      confirmed = {
        productId: purchase.productId,
        expiresAt: purchase.expirationDateIOS ?? null,
        at: Date.now(),
      };
    await refreshEntitlement();
    if (ours()) settle('active');
  } catch (error) {
    pending?.reject(
      error instanceof Error ? error : new Error('The purchase could not be completed.'),
    );
    pending = null;
  }
}

async function connect() {
  const store = await iap();
  connection ??= (async () => {
    store.purchaseUpdatedListener((purchase) => void handlePurchase(store, purchase));
    store.purchaseErrorListener((error) => {
      if (!pending) return;
      if (error.code === 'deferred-payment') {
        settle('pending');
        return;
      }
      trialIntent = null;
      pending.reject(
        new Error(
          error.code === 'user-cancelled' ? 'cancelled' : error.message || 'The purchase failed.',
        ),
      );
      pending = null;
    });
    if (!(await store.initConnection()))
      throw new Error(`${copy.storeTitle} is not reachable right now.`);
  })().catch((error) => {
    connection = null;
    throw error;
  });
  await connection;
  return store;
}

/** Google Play refunds a purchase that isn't acknowledged within three days. The purchase
 * listener acknowledges purchases made while the app runs; this catches the rest (a pending
 * payment that completed later, a promo code redeemed in the Play Store, the app killed
 * mid-purchase).
 * @param {Awaited<ReturnType<typeof iap>>} store @param {any[]} purchases */
async function acknowledgeOwned(store, purchases) {
  if (Platform.OS !== 'android') return;
  for (const purchase of purchases)
    if (
      planFor(purchase.productId) &&
      purchase.purchaseState === 'purchased' &&
      purchase.isAcknowledgedAndroid === false
    )
      await store.finishTransaction({ purchase, isConsumable: false }).catch(() => {});
}

/** Prices and trial eligibility from the store, for the paywall.
 * @returns {Promise<Record<PlanId,Offer>>} */
export async function loadOffers() {
  if (sampleMode) {
    // Like the store: a free trial only for someone who never had a subscription.
    const trial = lastPro() === null;
    /** @param {PlanId} id @returns {Offer} */
    const sample = (id) => ({
      id,
      price: 'Sample price',
      amount: null,
      currency: '',
      trial: id !== 'lifetime' && trial,
      trialLength: id !== 'lifetime' && trial ? { count: trialDays, unit: 'day' } : null,
      offerToken: null,
      available: true,
    });
    return { yearly: sample('yearly'), weekly: sample('weekly'), lifetime: sample('lifetime') };
  }
  const store = await connect();
  const subs = /** @type {any[]} */ (
    (await store.fetchProducts({ skus: subscriptionIds, type: 'subs' })) ?? []
  );
  const items = /** @type {any[]} */ (
    (await store.fetchProducts({ skus: [productIds.lifetime], type: 'in-app' })) ?? []
  );
  /** @param {PlanId} id @returns {Promise<Offer>} */
  const offer = async (id) => {
    const product = [...subs, ...items].find((p) => p.id === productIds[id]);
    if (!product)
      return {
        id,
        price: '',
        amount: null,
        currency: '',
        trial: false,
        trialLength: null,
        offerToken: null,
        available: false,
      };
    let trial = false;
    /** @type {TrialLength|null} */
    let length = null;
    /** @type {string|null} */
    let offerToken = null;
    let price = product.displayPrice ?? '';
    /** @type {number|null} */
    let amount = typeof product.price === 'number' ? product.price : null;
    let currency = product.currency ?? '';
    if (id !== 'lifetime') {
      if (Platform.OS === 'ios') {
        trial =
          product.introductoryPricePaymentModeIOS === 'free-trial' &&
          !!product.subscriptionGroupIdIOS &&
          (await store
            .isEligibleForIntroOfferIOS(product.subscriptionGroupIdIOS)
            .catch(() => false));
        // The intro offer's period: StoreKit's standard offer first, then the older fields.
        const intro = /** @type {any[]} */ (product.subscriptionOffers ?? []).find(
          (o) => o.type === 'introductory' && o.paymentMode === 'free-trial',
        );
        length = intro?.period
          ? trialLength(intro.period.unit, intro.period.value * (intro.periodCount ?? 1))
          : trialLength(
              product.introductoryPriceSubscriptionPeriodIOS,
              product.introductoryPriceNumberOfPeriodsIOS,
            );
      } else {
        const offers = /** @type {any[]} */ (product.subscriptionOffers ?? []);
        const free = offers.find((o) => o.paymentMode === 'free-trial' && o.offerTokenAndroid);
        const chosen = free ?? offers.find((o) => o.offerTokenAndroid);
        trial = !!free;
        offerToken = chosen?.offerTokenAndroid ?? null;
        // Play keeps a subscription's price in its offer: the last pricing phase is the regular
        // price (earlier phases are the free trial or an intro price).
        const phases = /** @type {any[]} */ (chosen?.pricingPhasesAndroid?.pricingPhaseList ?? []);
        const regular = phases.at(-1);
        if (!price) price = regular?.formattedPrice ?? chosen?.displayPrice ?? '';
        if (regular) {
          amount = Number(regular.priceAmountMicros) / 1e6 || null;
          currency = regular.priceCurrencyCode ?? currency;
        }
        // The free-trial phase costs nothing; its billing period is the trial's length.
        const freePhase = /** @type {any[]} */ (
          free?.pricingPhasesAndroid?.pricingPhaseList ?? []
        ).find((ph) => String(ph.priceAmountMicros) === '0');
        length = freePhase
          ? trialFromPeriod(freePhase.billingPeriod, freePhase.billingCycleCount || 1)
          : free?.period
            ? trialLength(free.period.unit, free.period.value * (free.periodCount ?? 1))
            : null;
      }
    }
    // Never offer a purchase without a price to show.
    return {
      id,
      price,
      amount,
      currency,
      trial,
      trialLength: trial ? length : null,
      offerToken,
      available: !!price,
    };
  };
  return {
    yearly: await offer('yearly'),
    weekly: await offer('weekly'),
    lifetime: await offer('lifetime'),
  };
}

/** Buy a plan. Resolves 'active' once the store confirms and Pro is active, or 'pending' when
 * the payment isn't complete yet (Ask to Buy, a pending Play payment, or no answer within
 * buyTimeoutMs); the purchase listener turns Pro on when it completes. Rejects with message
 * 'cancelled' when the person backs out.
 * @param {Offer} offer @returns {Promise<BuyResult>} */
export async function buy(offer) {
  if (sampleMode) {
    const now = Date.now();
    saveEntitlement({
      pro: true,
      plan: offer.id,
      // Simulated renewals never lapse on their own; endSamplePro() ends them for QA.
      expiresAt: offer.id === 'lifetime' ? null : now + 365 * 86400000,
      trialEndsAt: offer.trial ? now + trialLengthDays(offer.trialLength) * 86400000 : null,
      checkedAt: now,
    });
    return 'active';
  }
  const store = await connect();
  const productId = productIds[offer.id];
  trialIntent = offer.trial
    ? { productId, at: Date.now(), days: trialLengthDays(offer.trialLength) }
    : null;
  const done = /** @type {Promise<BuyResult>} */ (
    new Promise((resolve, reject) => {
      pending = { productId, resolve, reject };
    })
  );
  // A failed request both rejects and reaches the error listener; only one of them is awaited.
  done.catch(() => {});
  /** @type {any} */
  let returned;
  try {
    if (offer.id === 'lifetime')
      returned = await store.requestPurchase({
        type: 'in-app',
        request: { apple: { sku: productId }, google: { skus: [productId] } },
      });
    else
      returned = await store.requestPurchase({
        type: 'subs',
        request: {
          apple: { sku: productId },
          google: {
            skus: [productId],
            ...(offer.offerToken
              ? { subscriptionOffers: [{ sku: productId, offerToken: offer.offerToken }] }
              : {}),
          },
        },
      });
  } catch (error) {
    pending = null;
    trialIntent = null;
    // A store cancel can reject the call itself instead of reaching the purchase error listener.
    if (/** @type {any} */ (error)?.code === 'user-cancelled') throw new Error('cancelled');
    throw error;
  }
  // StoreKit also returns the purchase. Use it: the listener is skipped for a transaction it has
  // already seen (buying again what this Apple Account owns), which left buy() waiting.
  const bought = Array.isArray(returned) ? returned[0] : returned;
  if (Platform.OS === 'ios' && bought?.productId) void handlePurchase(store, bought, true);
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let timer;
  const result = await Promise.race([
    done,
    new Promise((resolve) => {
      timer = setTimeout(() => {
        if (pending?.productId === productId) pending = null;
        resolve('pending');
      }, buyTimeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
  if (result === 'pending') return 'pending';
  const ent = entitlement();
  if (!proActive(ent, Date.now()))
    throw new Error(`${copy.storeTitle} has no active plan for this purchase. Please try again.`);
  // Only when notifications are already on: setup asks for them after "Remind me", not here.
  if (ent.trialEndsAt) await scheduleTrialReminder(ent.trialEndsAt, false).catch(() => {});
  return 'active';
}

/** The free trial StoreKit reports for an active subscription. Unlike 'trial-started' it survives
 * a reinstall or a new phone. Null on Android: Play doesn't say whether a purchase is in its trial.
 * @param {import('expo-iap').Purchase[]} purchases @param {string} productId @param {number} now
 * @returns {{endsAt:number,days:number}|null} */
function storeTrial(purchases, productId, now) {
  for (const p of purchases) {
    if (p.productId !== productId || !('offerIOS' in p)) continue;
    const endsAt = p.expirationDateIOS;
    if (!endsAt || endsAt <= now || !/^free.?trial$/i.test(p.offerIOS?.paymentMode ?? '')) continue;
    return { endsAt, days: Math.max(1, Math.round((endsAt - p.transactionDate) / 86400000)) };
  }
  return null;
}

/** Ask the store which plan is active and cache it for background runs. */
export async function refreshEntitlement() {
  if (sampleMode || devPro) return entitlement();
  const store = await connect();
  const check = ++checks;
  const now = Date.now();
  const active = (await store.getActiveSubscriptions(subscriptionIds)).filter((s) => s.isActive);
  const purchases = await store.getAvailablePurchases();
  await acknowledgeOwned(store, purchases);
  if (check < savedCheck) return entitlement();
  const at = Date.now();
  const fresh =
    confirmed &&
    at - confirmed.at < confirmedMs &&
    (confirmed.expiresAt === null || confirmed.expiresAt > at)
      ? confirmed
      : null;
  const lifetime =
    fresh?.productId === productIds.lifetime ||
    purchases.some((p) => p.productId === productIds.lifetime && p.purchaseState === 'purchased');
  const sub =
    active[0] ??
    (fresh ? { productId: fresh.productId, expirationDateIOS: fresh.expiresAt } : null);
  const trial = /** @type {{productId:string,at:number,days?:number}|null} */ (
    getJSON('trial-started', null)
  );
  const trialMs = (trial?.days ?? trialDays) * 86400000;
  const inTrial = !sub
    ? null
    : trial && trial.productId === sub.productId && now - trial.at < trialMs
      ? { endsAt: trial.at + trialMs, days: trial.days ?? trialDays }
      : storeTrial(purchases, sub.productId, now);
  /** @type {import('../core/plans.js').Entitlement} */
  const next = lifetime
    ? { pro: true, plan: 'lifetime', expiresAt: null, trialEndsAt: null, checkedAt: now }
    : sub
      ? {
          pro: true,
          plan: planFor(sub.productId),
          expiresAt: sub.expirationDateIOS ?? null,
          trialEndsAt: inTrial?.endsAt ?? null,
          ...(inTrial ? { trialDays: inTrial.days } : {}),
          checkedAt: now,
        }
      : { ...freeEntitlement(), checkedAt: now };
  savedCheck = check;
  saveEntitlement(next);
  return next;
}

/** Cached entitlement, rechecked when stale. Offline, an expired subscription keeps Pro for a
 * three-day grace period so a missed store check doesn't stop scheduled exports. Google Play
 * gives no expiry date, so there the grace period runs from the last successful store check. */
export async function currentEntitlement() {
  const cached = entitlement();
  const now = Date.now();
  if (sampleMode) return cached;
  if (now - cached.checkedAt > 12 * 3600000 || (cached.expiresAt && now > cached.expiresAt))
    try {
      return await refreshEntitlement();
    } catch {
      const until =
        cached.expiresAt ?? (cached.pro && cached.plan !== 'lifetime' ? cached.checkedAt : null);
      if (until !== null && now > until + offlineGraceMs) return { ...cached, pro: false };
    }
  return cached;
}

/** Pro is active now, rechecking the store when the cache is stale. */
export async function hasPro() {
  return proActive(await currentEntitlement(), Date.now());
}

/** Sample builds only (App Review, e2e): end the simulated trial or subscription now, so the
 * lapsed paywall can be seen without waiting a week. */
export function endSamplePro() {
  if (!sampleMode) return;
  const ent = entitlement();
  const past = Date.now() - 4 * 86400000;
  saveEntitlement({
    ...ent,
    pro: false,
    expiresAt: ent.plan === 'lifetime' ? null : past,
    checkedAt: Date.now(),
  });
}

export async function restore() {
  if (sampleMode) return entitlement();
  const store = await connect();
  if (Platform.OS === 'ios') await store.syncIOS().catch(() => {});
  return refreshEntitlement();
}

/** Proof of the Pro purchase for screentime.md Cloud: the server checks it with the App Store or
 * Google Play. Null without one. QA builds with EXPO_PUBLIC_DEV_PRO send a test proof that only
 * a local server accepts.
 * @returns {Promise<import('../core/cloud.js').PurchaseProof|null>} */
export async function purchaseProof() {
  if (devPro) return { store: 'dev' };
  if (sampleMode) return null;
  const store = await connect();
  const owned = (await store.getAvailablePurchases()).filter((p) => planFor(p.productId));
  const p = owned.find((x) => x.productId === productIds.lifetime) ?? owned[0];
  if (!p) return null;
  if (Platform.OS === 'ios') {
    const ios = /** @type {{originalTransactionIdentifierIOS?:string|null}} */ (p);
    return { store: 'apple', transactionId: ios.originalTransactionIdentifierIOS ?? p.id };
  }
  return p.purchaseToken
    ? { store: 'google', productId: p.productId, purchaseToken: p.purchaseToken }
    : null;
}

/** Open the store's subscription settings, on Android at the subscription that is active. */
export async function manageSubscriptions() {
  if (sampleMode) return;
  const store = await connect();
  const active = (await store.getActiveSubscriptions(subscriptionIds).catch(() => [])).find(
    (s) => s.isActive,
  );
  const plan = entitlement().plan;
  const sku =
    active?.productId ?? (plan === 'yearly' || plan === 'weekly' ? productIds[plan] : null);
  await store.deepLinkToSubscriptions(sku ? { skuAndroid: sku } : {});
}
