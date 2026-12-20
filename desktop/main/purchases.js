import { inAppPurchase } from 'electron';
import { readFile } from 'node:fs/promises';
import { productIds, trialLength } from '../shared/core/plans.js';
import { afterTransactions, parseReceipt, recheck } from './entitlement.js';

/** @typedef {import('../shared/core/plans.js').Entitlement} Entitlement */

const productIdsList = /** @type {string[]} */ (Object.values(productIds));

/** Mac App Store purchases. The macOS app shares the iOS bundle id, so with Universal
 * Purchase in App Store Connect a Pro subscription bought on either works on both.
 * Pro is granted from purchased/restored transactions; a subscription lasts until the expiry
 * the App Store receipt gives (main/entitlement.js), re-checked at launch and daily. */
export class Purchases {
  /** `saveTransaction` keeps the id of the purchase for screentime.md Cloud's server check.
   * @param {{entitlement:()=>Entitlement,save:(e:Entitlement)=>Promise<void>,saveTransaction:(id:string)=>Promise<void>,transactionId:()=>string,changed:()=>void}} options */
  constructor(options) {
    this.options = options;
    /** Prices and free trials from the App Store, by product id.
     * @type {Record<string,{title:string,price:string,trial:import('../shared/core/plans.js').TrialLength|null}>} */
    this.products = {};
    /** True once every product has a price. Buying waits for it, so no button offers a
     * purchase without showing what it costs. */
    this.loaded = false;
    this.loading = false;
    /** True when the receipt lists an earlier subscription: the App Store gives an intro offer
     * once per subscription group, so this Apple ID can't get the free trial again. */
    this.trialUsed = false;
    this.available = process.mas === true && inAppPurchase.canMakePayments();
    /** @type {string|null} */
    this.error = null;
  }

  async start() {
    if (
      (process.env.SCREENTIME_DEV_PRO === '1' || process.argv.includes('--dev-pro')) &&
      !process.mas
    ) {
      await this.options.save({
        pro: true,
        plan: 'lifetime',
        expiresAt: null,
        trialEndsAt: null,
        checkedAt: Date.now(),
      });
      return;
    }
    await this.check();
    if (!this.available) return;
    inAppPurchase.on(
      'transactions-updated',
      (_event, transactions) => void this.onTransactions(transactions),
    );
    await this.loadProducts();
  }

  /** Load prices and trials from the App Store; the unlock and Pro screens offer this again
   * (Retry) when it fails. */
  async loadProducts() {
    if (!this.available || this.loading) return;
    this.loading = true;
    this.error = null;
    this.options.changed();
    try {
      const list = await inAppPurchase.getProducts(Object.values(productIds));
      for (const p of list) {
        const intro = p.introductoryPrice;
        this.products[p.productIdentifier] = {
          title: p.localizedTitle,
          price: p.formattedPrice,
          trial:
            intro?.paymentMode === 'freeTrial' && intro.subscriptionPeriod
              ? trialLength(
                  intro.subscriptionPeriod.unit,
                  intro.subscriptionPeriod.numberOfUnits * (intro.numberOfPeriods || 1),
                )
              : null,
        };
      }
      await this.updateTrialUsed();
      this.loaded = Object.values(productIds).every((id) => !!this.products[id]?.price);
      if (!this.loaded) this.error = 'Prices could not be loaded from the App Store.';
    } catch (error) {
      this.loaded = false;
      this.error = error instanceof Error ? error.message : 'Could not load prices.';
    } finally {
      this.loading = false;
    }
    this.options.changed();
  }

  /** Remember whether the receipt shows a subscription already bought; keeps the old answer
   * when the receipt can't be read. */
  async updateTrialUsed() {
    const list = await this.receipt();
    if (list) this.trialUsed = list.some((p) => p.plan !== 'lifetime');
  }

  /** The purchases in this Mac's App Store receipt, or null when there is none to read.
   * @returns {Promise<import('./entitlement.js').ReceiptPurchase[]|null>} */
  async receipt() {
    if (!this.available) return null;
    try {
      return parseReceipt(await readFile(inAppPurchase.getReceiptURL()));
    } catch {
      return null;
    }
  }

  /** At launch and daily: end a subscription past its expiry (plus the offline grace period),
   * or extend it from renewals in the receipt. */
  async check() {
    const current = this.options.entitlement();
    const next = recheck(current, await this.receipt(), Date.now());
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    await this.options.save(next);
    this.options.changed();
  }

  /** @param {Electron.Transaction[]} transactions */
  async onTransactions(transactions) {
    /** @type {{productId:string,state:'purchased'|'restored',date:number}[]} */
    const done = [];
    for (const t of transactions) {
      if (t.transactionState === 'purchased' || t.transactionState === 'restored') {
        done.push({
          productId: t.payment.productIdentifier,
          state: t.transactionState,
          date: Date.parse(t.transactionDate),
        });
        const id = t.originalTransactionIdentifier || t.transactionIdentifier;
        if (id && productIdsList.includes(t.payment.productIdentifier))
          await this.options.saveTransaction(id);
        this.error = null;
      } else if (t.transactionState === 'failed') {
        this.error = t.errorMessage || 'The purchase did not complete.';
      }
      if (t.transactionState !== 'purchasing' && t.transactionState !== 'deferred')
        inAppPurchase.finishTransactionByDate(t.transactionDate);
    }
    if (done.length) {
      await this.updateTrialUsed();
      const before = this.options.entitlement();
      const next = afterTransactions(before, done, await this.receipt(), Date.now());
      await this.options.save(next);
      if (!next.pro && done.every((t) => t.state === 'restored'))
        this.error = 'The App Store has no current screentime.md Pro purchase for this Apple ID.';
    }
    this.options.changed();
  }

  /** @param {import('../shared/core/plans.js').PlanId} plan */
  async buy(plan) {
    if (!this.available) throw new Error('Purchases work in the Mac App Store version.');
    if (!this.loaded || !this.products[productIds[plan]]?.price)
      throw new Error('Prices are still loading from the App Store.');
    const ok = await inAppPurchase.purchaseProduct(productIds[plan], { quantity: 1 });
    if (!ok) throw new Error('The App Store did not accept the purchase request.');
  }

  restore() {
    if (!this.available) throw new Error('Purchases work in the Mac App Store version.');
    inAppPurchase.restoreCompletedTransactions();
  }

  /** Proof of Pro for screentime.md Cloud, or null (then Restore purchases records one).
   * @returns {import('../shared/core/cloud.js').PurchaseProof|null} */
  proof() {
    if (process.argv.includes('--dev-pro') || process.env.SCREENTIME_DEV_PRO === '1')
      return process.mas ? null : { store: 'dev' };
    const id = this.options.transactionId();
    return /^\d+$/.test(id) ? { store: 'apple', transactionId: id } : null;
  }

  view() {
    return {
      available: this.available,
      loaded: this.loaded,
      loading: this.loading,
      products: this.trialUsed
        ? Object.fromEntries(
            Object.entries(this.products).map(([id, p]) => [id, { ...p, trial: null }]),
          )
        : this.products,
      error: this.error,
      ids: productIds,
    };
  }
}
