import { inAppPurchase } from 'electron';
import { planFor, productIds } from '../shared/core/plans.js';

/** @typedef {import('../shared/core/plans.js').Entitlement} Entitlement */

/** Mac App Store purchases. The macOS app shares the iOS bundle id, so with Universal
 * Purchase in App Store Connect a Pro subscription bought on either works on both.
 * Electron's StoreKit bridge reports transactions but cannot validate receipts on device;
 * Pro is granted from purchased/restored transactions and re-checked by Restore. */
export class Purchases {
  /** `saveTransaction` keeps the id of the purchase for screentime.md Cloud's server check.
   * @param {{entitlement:()=>Entitlement,save:(e:Entitlement)=>Promise<void>,saveTransaction:(id:string)=>Promise<void>,transactionId:()=>string,changed:()=>void}} options */
  constructor(options) {
    this.options = options;
    /** @type {Record<string,{title:string,price:string}>} */
    this.products = {};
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
    if (!this.available) return;
    inAppPurchase.on(
      'transactions-updated',
      (_event, transactions) => void this.onTransactions(transactions),
    );
    try {
      const list = await inAppPurchase.getProducts(Object.values(productIds));
      for (const p of list)
        this.products[p.productIdentifier] = { title: p.localizedTitle, price: p.formattedPrice };
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not load prices.';
    }
    this.options.changed();
  }

  /** @param {Electron.Transaction[]} transactions */
  async onTransactions(transactions) {
    for (const t of transactions) {
      const plan = planFor(t.payment.productIdentifier);
      if ((t.transactionState === 'purchased' || t.transactionState === 'restored') && plan) {
        await this.options.save({
          pro: true,
          plan,
          expiresAt: null,
          trialEndsAt: null,
          checkedAt: Date.now(),
        });
        const id = t.originalTransactionIdentifier || t.transactionIdentifier;
        if (id) await this.options.saveTransaction(id);
        this.error = null;
      } else if (t.transactionState === 'failed') {
        this.error = t.errorMessage || 'The purchase did not complete.';
      }
      if (t.transactionState !== 'purchasing' && t.transactionState !== 'deferred')
        inAppPurchase.finishTransactionByDate(t.transactionDate);
    }
    this.options.changed();
  }

  /** @param {import('../shared/core/plans.js').PlanId} plan */
  async buy(plan) {
    if (!this.available) throw new Error('Purchases work in the Mac App Store version.');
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
      products: this.products,
      error: this.error,
      ids: productIds,
    };
  }
}
