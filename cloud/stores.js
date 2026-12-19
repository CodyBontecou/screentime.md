/**
 * Purchase checks for screentime.md Cloud: is this proof a current Pro purchase?
 *
 * Apple: the App Store Server API, signed with an In-App Purchase key (APPLE_ISSUER_ID,
 * APPLE_KEY_ID, APPLE_PRIVATE_KEY). Google: the Play Developer API with a service account
 * (GOOGLE_SERVICE_ACCOUNT, its JSON key). Answers come over TLS from the store, called with our
 * own credentials, so their signed payloads are read without checking the signature again.
 *
 * A check returns a stable id of the purchase (the same across renewals) and when Pro ends.
 * Sandbox and test purchases (TestFlight, App Review, Play license testers) are free, so they
 * count for 7 days from when they were made, unless `ALLOW_SANDBOX` is set (test servers).
 */
import { productIds, subscriptionIds } from '../core/plans.js';

/** Bundle id (iOS, Mac) and package name (Android). */
export const appId = 'tech.isolated.screentime';

/** @typedef {import('../core/cloud.js').PurchaseProof} PurchaseProof */
/** @typedef {{id:string,expiresAt:number|null}} Purchase */
/** @typedef {(url:string,init?:RequestInit)=>Promise<Response>} Fetch */
/** @typedef {{APPLE_ISSUER_ID?:string,APPLE_KEY_ID?:string,APPLE_PRIVATE_KEY?:string,GOOGLE_SERVICE_ACCOUNT?:string,ALLOW_DEV_PROOF?:string,ALLOW_SANDBOX?:string}} StoreEnv */
/** Things a check noticed that the operator should know about (`apple-production-401`). The
 * worker passes them on in the `x-store-warning` header, which the deploy smoke test reads.
 * @typedef {string[]} Warnings */

export class ProofError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const notPro = (/** @type {string} */ why) => new ProofError(402, why);
const unset = () => new ProofError(503, 'Purchase checks are not set up on this server yet.');
const allIds = /** @type {string[]} */ (Object.values(productIds));

/** How long a sandbox or test purchase counts, from when it was made. Covers App Review. */
export const sandboxMs = 7 * 86400000;

/** A sandbox or test purchase ends `sandboxMs` after it was made, sooner if it ends anyway.
 * @param {Purchase} purchase @param {number} madeAt @param {StoreEnv} env @returns {Purchase} */
function capSandbox(purchase, madeAt, env) {
  if (env.ALLOW_SANDBOX === '1') return purchase;
  const cap = (madeAt || Date.now()) + sandboxMs;
  const expiresAt = purchase.expiresAt === null ? cap : Math.min(purchase.expiresAt, cap);
  if (expiresAt <= Date.now()) throw notPro('Test purchases count for 7 days. This one has ended.');
  return { ...purchase, expiresAt };
}

/** The proof in a request body, or null when it isn't one. @param {unknown} value
 * @returns {PurchaseProof|null} */
export function parseProof(value) {
  if (!value || typeof value !== 'object') return null;
  const p = /** @type {Record<string,unknown>} */ (value);
  if (p.store === 'dev') return { store: 'dev' };
  if (p.store === 'apple' && typeof p.transactionId === 'string')
    return /^\d{1,30}$/.test(p.transactionId)
      ? { store: 'apple', transactionId: p.transactionId }
      : null;
  if (
    p.store === 'google' &&
    typeof p.productId === 'string' &&
    allIds.includes(p.productId) &&
    typeof p.purchaseToken === 'string' &&
    /^[\w.-]{10,1000}$/.test(p.purchaseToken)
  )
    return { store: 'google', productId: p.productId, purchaseToken: p.purchaseToken };
  return null;
}

/** @param {PurchaseProof} proof @param {StoreEnv} env @param {Fetch} fetch
 * @param {Warnings} [warnings] @returns {Promise<Purchase>} */
export async function verifyProof(proof, env, fetch, warnings = []) {
  if (proof.store === 'dev') {
    if (env.ALLOW_DEV_PROOF === '1') return { id: 'dev', expiresAt: null };
    throw notPro('screentime.md Cloud is part of Pro.');
  }
  if (proof.store === 'apple') return verifyApple(proof.transactionId, env, fetch, warnings);
  return verifyGoogle(proof.productId, proof.purchaseToken, env, fetch);
}

/** @param {Uint8Array} bytes */
const base64url = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
/** @param {string} text */
const textPart = (text) => base64url(new TextEncoder().encode(text));

/** @param {string} pem */
function pemBytes(pem) {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
}

/** @typedef {Parameters<typeof crypto.subtle.sign>} SignArgs */
/** @param {object} header @param {object} payload @param {SignArgs[1]} key
 * @param {SignArgs[0]} algorithm */
async function signJwt(header, payload, key, algorithm) {
  const input = `${textPart(JSON.stringify(header))}.${textPart(JSON.stringify(payload))}`;
  const signature = await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(input));
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

/** The payload of a JWS the store signed. @param {unknown} jws @returns {any} */
function payloadOf(jws) {
  const part = typeof jws === 'string' ? jws.split('.')[1] : undefined;
  if (!part) throw new ProofError(502, 'The store sent an unreadable answer.');
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (ch) =>
    ch.charCodeAt(0),
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Apple ---------------------------------------------------------------------------------------

/** Production first; a purchase it doesn't know may be a sandbox one (TestFlight, App Review). */
const appleHosts = [
  'https://api.storekit.itunes.apple.com',
  'https://api.storekit-sandbox.itunes.apple.com',
];
let appleToken = { value: '', until: 0 };

/** @param {StoreEnv} env */
async function appleJwt(env) {
  if (appleToken.until > Date.now()) return appleToken.value;
  if (!env.APPLE_ISSUER_ID || !env.APPLE_KEY_ID || !env.APPLE_PRIVATE_KEY) throw unset();
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemBytes(env.APPLE_PRIVATE_KEY),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const value = await signJwt(
    { alg: 'ES256', kid: env.APPLE_KEY_ID, typ: 'JWT' },
    { iss: env.APPLE_ISSUER_ID, iat: now, exp: now + 1800, aud: 'appstoreconnect-v1', bid: appId },
    key,
    { name: 'ECDSA', hash: 'SHA-256' },
  );
  appleToken = { value, until: Date.now() + 25 * 60000 };
  return value;
}

/** The answer and whether the sandbox gave it. @param {StoreEnv} env @param {Fetch} fetch
 * @param {string} path @param {Warnings} warnings
 * @returns {Promise<{body:any,sandbox:boolean}>} */
async function appleGet(env, fetch, path, warnings) {
  const token = await appleJwt(env);
  for (const host of appleHosts) {
    const res = await fetch(host + path, { headers: { authorization: `Bearer ${token}` } });
    const production = host === appleHosts[0];
    // Production answers 401 for an app that isn't on the App Store yet; the sandbox still
    // knows its TestFlight purchases. Once the app is out, a 401 there means the key is broken
    // and every real purchase fails: say so loudly (the deploy smoke test fails on it).
    if (res.status === 401 && production) {
      console.error(
        'App Store production API answered 401: the In-App Purchase key (APPLE_*) is wrong, ' +
          'or the app is not on the App Store yet. Trying the sandbox.',
      );
      if (!warnings.includes('apple-production-401')) warnings.push('apple-production-401');
      continue;
    }
    if (res.status === 404) continue;
    if (res.status === 400) throw notPro('The App Store does not know this purchase.');
    if (!res.ok)
      throw new ProofError(502, `The App Store answered ${res.status}. Try again later.`);
    return { body: await res.json(), sandbox: !production };
  }
  throw notPro('The App Store does not know this purchase.');
}

/** @param {string} transactionId @param {StoreEnv} env @param {Fetch} fetch
 * @param {Warnings} warnings @returns {Promise<Purchase>} */
async function verifyApple(transactionId, env, fetch, warnings) {
  const info = await appleGet(env, fetch, `/inApps/v1/transactions/${transactionId}`, warnings);
  const tx = payloadOf(info.body?.signedTransactionInfo);
  if (tx.bundleId !== appId || !allIds.includes(tx.productId))
    throw notPro('That purchase is not screentime.md Pro.');
  const id = `apple:${tx.originalTransactionId}`;
  // TestFlight, App Review and Xcode purchases: free, and a sandbox lifetime never ends.
  const sandbox = info.sandbox || (tx.environment !== undefined && tx.environment !== 'Production');
  const madeAt = Number(tx.originalPurchaseDate ?? tx.purchaseDate) || 0;
  if (tx.productId === productIds.lifetime) {
    if (tx.revocationDate) throw notPro('That purchase was refunded.');
    return sandbox ? capSandbox({ id, expiresAt: null }, madeAt, env) : { id, expiresAt: null };
  }
  // A subscription: its newest renewal decides, whichever transaction the app sent.
  const subs = (await appleGet(env, fetch, `/inApps/v1/subscriptions/${transactionId}`, warnings))
    .body;
  let expiresAt = 0;
  for (const group of subs?.data ?? [])
    for (const last of group?.lastTransactions ?? []) {
      const t = payloadOf(last.signedTransactionInfo);
      if (!subscriptionIds.includes(t.productId) || t.revocationDate) continue;
      expiresAt = Math.max(expiresAt, Number(t.expiresDate) || 0);
      // Billing grace period: Apple keeps the subscription on while it retries the payment.
      if (last.status === 4 && last.signedRenewalInfo)
        expiresAt = Math.max(
          expiresAt,
          Number(payloadOf(last.signedRenewalInfo).gracePeriodExpiresDate) || 0,
        );
    }
  if (expiresAt <= Date.now()) throw notPro('This subscription has ended.');
  return sandbox ? capSandbox({ id, expiresAt }, madeAt, env) : { id, expiresAt };
}

// Google --------------------------------------------------------------------------------------

let googleToken = { value: '', until: 0 };

/** An OAuth access token for the Play Developer API. @param {StoreEnv} env @param {Fetch} fetch */
async function googleAccess(env, fetch) {
  if (googleToken.until > Date.now()) return googleToken.value;
  /** @type {{client_email?:string,private_key?:string}} */
  let account = {};
  try {
    account = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT ?? '');
  } catch {
    throw unset();
  }
  if (!account.client_email || !account.private_key) throw unset();
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemBytes(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt(
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    },
    key,
    { name: 'RSASSA-PKCS1-v1_5' },
  );
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion}`,
  });
  if (!res.ok) throw new ProofError(502, 'Google Play sign-in failed. Try again later.');
  const body = /** @type {{access_token?:string,expires_in?:number}} */ (await res.json());
  if (!body.access_token) throw new ProofError(502, 'Google Play sign-in failed.');
  googleToken = {
    value: body.access_token,
    until: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000,
  };
  return googleToken.value;
}

/** @param {StoreEnv} env @param {Fetch} fetch @param {string} path @returns {Promise<any>} */
async function googleGet(env, fetch, path) {
  const token = await googleAccess(env, fetch);
  const res = await fetch(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${appId}/purchases${path}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (res.status === 400 || res.status === 404 || res.status === 410)
    throw notPro('Google Play does not know this purchase.');
  if (!res.ok) throw new ProofError(502, `Google Play answered ${res.status}. Try again later.`);
  return res.json();
}

const liveStates = [
  'SUBSCRIPTION_STATE_ACTIVE',
  'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  // Cancelled but paid up: Pro lasts until the period ends.
  'SUBSCRIPTION_STATE_CANCELED',
];

/** @param {string} productId @param {string} token @param {StoreEnv} env @param {Fetch} fetch
 * @returns {Promise<Purchase>} */
async function verifyGoogle(productId, token, env, fetch) {
  const t = encodeURIComponent(token);
  if (productId === productIds.lifetime) {
    const p = await googleGet(env, fetch, `/products/${productId}/tokens/${t}`);
    if (p?.purchaseState !== 0 || typeof p.orderId !== 'string')
      throw notPro('That purchase is not complete.');
    const purchase = { id: `google:${p.orderId}`, expiresAt: null };
    // purchaseType 0: a license tester's test purchase (1 promo and 2 rewarded are real).
    return p.purchaseType === 0
      ? capSandbox(purchase, Number(p.purchaseTimeMillis) || 0, env)
      : purchase;
  }
  const s = await googleGet(env, fetch, `/subscriptionsv2/tokens/${t}`);
  if (!liveStates.includes(s?.subscriptionState)) throw notPro('This subscription has ended.');
  let expiresAt = 0;
  for (const item of s.lineItems ?? [])
    if (subscriptionIds.includes(item?.productId))
      expiresAt = Math.max(expiresAt, Date.parse(item.expiryTime) || 0);
  if (expiresAt <= Date.now() || typeof s.latestOrderId !== 'string')
    throw notPro('This subscription has ended.');
  // Renewals add `..N` to the first order id; without it the id stays the same.
  const purchase = { id: `google:${s.latestOrderId.replace(/\.\.\d+$/, '')}`, expiresAt };
  // A license tester's subscription carries `testPurchase`.
  return s.testPurchase ? capSandbox(purchase, Date.parse(s.startTime) || 0, env) : purchase;
}
