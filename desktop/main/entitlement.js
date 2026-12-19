import { graceMs, planFor } from '../shared/core/plans.js';

/** @typedef {import('../shared/core/plans.js').Entitlement} Entitlement */
/** @typedef {import('../shared/core/plans.js').PlanId} PlanId */
/** One in-app purchase in the App Store receipt. `expiresAt` is null for the lifetime unlock.
 * @typedef {{plan:PlanId,expiresAt:number|null,cancelled:boolean}} ReceiptPurchase */

const day = 86400000;
/** How long one paid period lasts, for a purchase the receipt doesn't list yet. */
const periodMs = { weekly: 7 * day, yearly: 365 * day };

// App Store receipt -----------------------------------------------------------------------------
// A PKCS #7 container whose content is an ASN.1 set of attributes (Apple, "Receipt Fields").
// Only reading is needed: the receipt decides how long a subscription lasts, not whether it is
// genuine (the settings file it ends up in is just as editable).

/** @typedef {{tag:number,start:number,end:number,next:number}} Tlv */

/** One BER element at `pos`. Indefinite lengths (used in Apple's PKCS #7 wrapper) end at the
 * first end-of-contents marker after the element's own children.
 * @param {Uint8Array} b @param {number} pos @returns {Tlv} */
function tlv(b, pos) {
  const tag = /** @type {number} */ (b[pos]);
  if ((tag & 0x1f) === 0x1f) throw new Error('Unsupported tag.');
  let len = /** @type {number} */ (b[pos + 1]);
  let start = pos + 2;
  if (len === 0x80) {
    if (!(tag & 0x20)) throw new Error('Indefinite length on a primitive.');
    let p = start;
    while (!(b[p] === 0 && b[p + 1] === 0)) {
      if (p >= b.length) throw new Error('Truncated.');
      p = tlv(b, p).next;
    }
    return { tag, start, end: p, next: p + 2 };
  }
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4) throw new Error('Too long.');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + /** @type {number} */ (b[start + i]);
    start += n;
  }
  const end = start + len;
  if (end > b.length) throw new Error('Truncated.');
  return { tag, start, end, next: end };
}

/** @param {Uint8Array} b @param {Tlv} t @returns {Tlv[]} */
function children(b, t) {
  /** @type {Tlv[]} */
  const out = [];
  for (let p = t.start; p < t.end; p = out[out.length - 1]?.next ?? t.end) out.push(tlv(b, p));
  return out;
}

/** An OCTET STRING's bytes, joining the chunks of a constructed one.
 * @param {Uint8Array} b @param {Tlv} t @returns {Uint8Array} */
function octets(b, t) {
  if (t.tag === 0x04) return b.subarray(t.start, t.end);
  if (t.tag !== 0x24) throw new Error('Not an octet string.');
  const parts = children(b, t).map((c) => octets(b, c));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** @param {Uint8Array} b @param {Tlv} t */
function integer(b, t) {
  let n = 0;
  for (let i = t.start; i < t.end; i++) n = n * 256 + /** @type {number} */ (b[i]);
  return n;
}

/** The text inside an attribute value (an encoded UTF8String or IA5String), or ''.
 * @param {Uint8Array} value */
function text(value) {
  if (value.length < 2) return '';
  const t = tlv(value, 0);
  if (t.tag !== 0x0c && t.tag !== 0x16) return '';
  return new TextDecoder().decode(value.subarray(t.start, t.end));
}

/** Receipt attributes (type → value bytes) of an encoded SET.
 * @param {Uint8Array} b @returns {[number,Uint8Array][]} */
function attributes(b) {
  const set = tlv(b, 0);
  if (set.tag !== 0x31) throw new Error('Not a receipt payload.');
  return children(b, set).map((seq) => {
    const [type, , value] = children(b, seq);
    if (!type || !value) throw new Error('Bad attribute.');
    return [integer(b, type), octets(b, value)];
  });
}

/** The screentime.md purchases an App Store receipt lists. Throws when it can't be read.
 * @param {Uint8Array} receipt @returns {ReceiptPurchase[]} */
export function parseReceipt(receipt) {
  // ContentInfo → [0] SignedData → encapContentInfo → [0] → OCTET STRING (the payload).
  const signed = children(receipt, tlv(receipt, 0))[1];
  const signedData = signed && children(receipt, signed)[0];
  const encap = signedData && children(receipt, signedData)[2];
  const wrapped = encap && children(receipt, encap)[1];
  const content = wrapped && children(receipt, wrapped)[0];
  if (!content) throw new Error('Not an App Store receipt.');
  /** @type {ReceiptPurchase[]} */
  const out = [];
  for (const [type, value] of attributes(octets(receipt, content))) {
    if (type !== 17) continue; // in-app purchase receipt
    /** @type {Record<number,string>} */
    const f = {};
    for (const [t, v] of attributes(value)) if ([1702, 1708, 1712].includes(t)) f[t] = text(v);
    const plan = planFor(f[1702] ?? '');
    if (!plan) continue;
    const expires = Date.parse(f[1708] ?? '');
    if (plan !== 'lifetime' && !Number.isFinite(expires)) continue;
    out.push({
      plan,
      expiresAt: plan === 'lifetime' ? null : expires,
      cancelled: !!f[1712],
    });
  }
  return out;
}

// Entitlement -----------------------------------------------------------------------------------

/** Pro from receipt purchases: lifetime, else the subscription that runs longest; null when
 * none counts. Refunded (cancelled) purchases don't.
 * @param {ReceiptPurchase[]} list @param {number} now @returns {Entitlement|null} */
export function fromReceipt(list, now) {
  const live = list.filter((p) => !p.cancelled);
  if (live.some((p) => p.plan === 'lifetime'))
    return { pro: true, plan: 'lifetime', expiresAt: null, trialEndsAt: null, checkedAt: now };
  let best = /** @type {ReceiptPurchase|null} */ (null);
  for (const p of live) if (!best || (p.expiresAt ?? 0) > (best.expiresAt ?? 0)) best = p;
  if (!best) return null;
  return { ...active(best.plan, best.expiresAt, now), checkedAt: now };
}

/** @param {PlanId} plan @param {number|null} expiresAt @param {number} now @returns {Entitlement} */
function active(plan, expiresAt, now) {
  // An ended subscription keeps Pro for the grace period, so a renewal that hasn't reached this
  // Mac yet (offline) doesn't lock anyone out.
  const pro = expiresAt === null || now <= expiresAt + graceMs;
  return { pro, plan, expiresAt, trialEndsAt: null, checkedAt: now };
}

/** The entitlement after StoreKit reported transactions. The receipt decides when a
 * subscription ends; a new purchase it doesn't list yet lasts one period from its date.
 * A restored subscription needs the receipt: its transaction date is the day of the restore.
 * @param {Entitlement} current
 * @param {{productId:string,state:'purchased'|'restored',date:number}[]} transactions
 * @param {ReceiptPurchase[]|null} receipt null when it couldn't be read
 * @param {number} now @returns {Entitlement} */
export function afterTransactions(current, transactions, receipt, now) {
  /** @type {ReceiptPurchase[]} */
  const seen = [...(receipt ?? [])];
  for (const t of transactions) {
    const plan = planFor(t.productId);
    if (!plan) continue;
    if (plan === 'lifetime') seen.push({ plan, expiresAt: null, cancelled: false });
    // A new purchase the receipt doesn't list yet (no readable receipt, or a stale one).
    else if (
      t.state === 'purchased' &&
      Number.isFinite(t.date) &&
      !(receipt ?? []).some((p) => p.plan === plan && !p.cancelled && (p.expiresAt ?? 0) > t.date)
    )
      seen.push({ plan, expiresAt: t.date + periodMs[plan], cancelled: false });
  }
  return recheck(current, receipt === null && !seen.length ? null : seen, now);
}

/** Re-check Pro (at launch and daily): extend it from the receipt, end a subscription past its
 * expiry plus grace. Never shortens what was seen before: a receipt that doesn't list a
 * purchase (e.g. one restored from the iPhone) doesn't take it away.
 * @param {Entitlement} current @param {ReceiptPurchase[]|null} receipt @param {number} now
 * @returns {Entitlement} */
export function recheck(current, receipt, now) {
  const found = receipt ? fromReceipt(receipt, now) : null;
  const had = current.plan
    ? current.plan === 'lifetime' && current.pro
      ? { plan: current.plan, expiresAt: null }
      : current.expiresAt !== null
        ? { plan: current.plan, expiresAt: current.expiresAt }
        : // Saved by an older version, which never stored the expiry: the receipt decides.
          null
    : null;
  /** @type {{plan:PlanId,expiresAt:number|null}|null} */
  let best = had;
  if (found?.plan && (!best || later(found.expiresAt, best.expiresAt)))
    best = { plan: found.plan, expiresAt: found.expiresAt };
  if (!best) {
    // Unknown (no readable receipt): keep what there is rather than lock out a subscriber.
    if (!receipt) return current;
    return current.pro ? { ...current, pro: false, checkedAt: now } : current;
  }
  return active(best.plan, best.expiresAt, now);
}

/** @param {number|null} a @param {number|null} b null is forever */
const later = (a, b) => b !== null && (a === null || a > b);
