// myself.md as an export destination: the parts of its app API (myself.md docs/cloud/app-api.md
// on the `cloud` branch) that every screentime.md client shares: sign-in settings, the connect
// request, the upload manifest, and what each answer means for a run. Pure: no I/O, no hashing.
// The phone (client/myselfmd.js) and the desktop app (desktop/main/myselfmd.js) do the requests.
//
// What goes up: this device's own device-day file (core/sync.js serializeDeviceDay), unchanged,
// one day per upload. Nothing else leaves the device; the user adds the destination and signs in.
import { dateKey, localDays } from './days.js';

export const productionServer = 'https://myself.md';
export const artifactKind = 'screentime_device_day';
export const artifactSchema = 'screentime.md.device-day';
export const ingestContentType = 'application/x-healthmd-agent-data-ingest';
export const scope = 'myselfmd.connect';
/** Most items one /v1/ingest/known call takes. */
export const maxKnownItems = 400;
/** How far back "Also send history" offers to go: what Screen Time keeps (about four weeks). */
export const historyDays = 28;

/** @typedef {'apple'|'android'|'macos'} MyselfPlatform */
/** @typedef {{origin:string,issuer:string,resource:string}} MyselfServer */
/** @typedef {{store:'apple',transactionId:string}|{store:'google',productId:string,purchaseToken:string}|{store:'dev'}} PurchaseProof */
/** @typedef {{store:'app_store',transaction_id:string}|{store:'google_play',product_id:string,purchase_token:string}|{store:'test',product_id:string,reference:string,expires_at:null}} MyselfPurchase */
/** What a failed request means for the run: the text for its history entry, the fix to offer,
 * and whether to try again on its own (transport trouble) or wait for the person.
 * @typedef {{error:string,reason:string,message:string,fix:{kind:'signin'|'storage'|'restore'|'consent'|'update'|'plan'|null,url:string|null},retry:boolean}} MyselfFailure */

/** The server's sign-in and API addresses. `origin` is myself.md, or the staging Worker in
 * development builds. @param {string} [origin] @returns {MyselfServer} */
export function myselfServer(origin = productionServer) {
  const o = origin.replace(/\/+$/, '');
  return { origin: o, issuer: `${o}/auth/realms/myselfmd`, resource: `${o}/v1` };
}

/** OAuth clients registered on the server. The desktop app listens on any loopback port. */
export const oauthClients = {
  phone: { id: 'screentime-phone', redirect: 'screentimemd://myself-md/oauth' },
  desktop: { id: 'screentime-desktop', redirect: 'http://127.0.0.1/oauth' },
};

/** The authorize request's query: code + PKCE (S256), the connect scope and the /v1 resource.
 * @param {MyselfServer} server @param {{client:string,redirect:string,challenge:string,state:string,provider?:'apple'|'google'|'github'}} request
 * @returns {Record<string,string>} */
export function authorizeQuery(server, request) {
  return {
    client_id: request.client,
    response_type: 'code',
    scope,
    redirect_uri: request.redirect,
    code_challenge: request.challenge,
    code_challenge_method: 'S256',
    state: request.state,
    resource: server.resource,
    ...(request.provider ? { kc_idp_hint: request.provider } : {}),
  };
}

/** The token request's form body for the code that came back. @param {MyselfServer} server
 * @param {{client:string,redirect:string,code:string,verifier:string}} request
 * @returns {Record<string,string>} */
export function tokenForm(server, request) {
  return {
    grant_type: 'authorization_code',
    client_id: request.client,
    code: request.code,
    redirect_uri: request.redirect,
    code_verifier: request.verifier,
    resource: server.resource,
  };
}

/** The code from the redirect, after checking `state`; throws on a denial or a mismatch.
 * @param {Record<string,string|null|undefined>} params the redirect's query @param {string} state */
export function codeFromRedirect(params, state) {
  if (params.error)
    throw new Error(
      params.error === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in to myself.md failed.',
    );
  if (params.state !== state) throw new Error('Sign-in to myself.md failed. Try again.');
  if (!params.code) throw new Error('Sign-in to myself.md failed.');
  return params.code;
}

const idPattern = /^[A-Za-z0-9_-]{1,64}$/;

/** The purchase proof the server checks: the store's proof of screentime.md Pro. Test
 * purchases exist only on the staging server (development builds with test Pro); myself.md
 * itself refuses them. Null without a proof: connecting then can't work.
 * @param {PurchaseProof|null} proof @param {MyselfServer} server @param {string} testProduct
 * @returns {MyselfPurchase|null} */
export function myselfPurchase(proof, server, testProduct) {
  if (!proof) return null;
  if (proof.store === 'apple') return { store: 'app_store', transaction_id: proof.transactionId };
  if (proof.store === 'google')
    return {
      store: 'google_play',
      product_id: proof.productId,
      purchase_token: proof.purchaseToken,
    };
  if (server.origin === productionServer) return null;
  return { store: 'test', product_id: testProduct, reference: 'screentime-dev', expires_at: null };
}

/** `POST /v1/connections` body: this device and one automation (or Export once, profile id
 * `once`), which the person sees on myself.md › Apps and storage.
 * @param {{device:{id:string,name:string,platform:MyselfPlatform},profile:{id:string,name:string,schedule:string},purchase:MyselfPurchase}} input */
export function connectionBody(input) {
  const { device, profile } = input;
  if (!idPattern.test(device.id)) throw new Error('Invalid device id.');
  if (!idPattern.test(profile.id)) throw new Error('Invalid automation id.');
  return {
    app: 'screentime_md',
    device: {
      id: device.id,
      name: device.name.trim().slice(0, 64) || 'Device',
      platform: device.platform,
    },
    profile: {
      id: profile.id,
      name: profile.name.trim().slice(0, 80) || 'screentime.md',
      schedule: profile.schedule.trim().slice(0, 120),
    },
    purchase: input.purchase,
  };
}

/** The upload credential from a connect answer, or null if it isn't one. @param {unknown} body */
export function credentialOf(body) {
  const c = /** @type {{upload_credential?:unknown}} */ (body ?? {}).upload_credential;
  return typeof c === 'string' && /^mup_[A-Za-z0-9_-]{43}$/.test(c) ? c : null;
}

/** The manifest line for one device-day. A day still in progress (today) is partial and
 * replaced by its complete upload later.
 * @param {{date:string,platform:MyselfPlatform,byteCount:number,sha256:string,partial:boolean,recordCount:number}} day */
export function ingestManifest(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) throw new Error('Invalid date.');
  if (!/^[0-9a-f]{64}$/.test(day.sha256)) throw new Error('Invalid digest.');
  return {
    schema: 'myselfmd.app_data_ingest',
    schema_version: 1,
    artifact_kind: artifactKind,
    platform: day.platform,
    artifact_schema: artifactSchema,
    artifact_schema_version: 1,
    owner_date: day.date,
    physical_format: 'json',
    media_type: 'application/json',
    byte_count: day.byteCount,
    sha256: day.sha256,
    ...(day.recordCount > 0 ? { record_count: day.recordCount } : {}),
    completeness: day.partial
      ? { type: 'partial', finalized: true, covered_owner_dates: [day.date] }
      : { type: 'complete' },
  };
}

/** `Myselfmd-Upload` header value for a run: history backfill, a scheduled run, or by hand.
 * @param {string} kind a history entry kind */
export function uploadKind(kind) {
  if (kind === 'backfill') return 'backfill';
  return kind === 'manual' || kind === 'first' ? 'manual' : 'scheduled';
}

/** `POST /v1/ingest/known` body. @param {{date:string,sha256:string}[]} days */
export function knownBody(days) {
  return {
    items: days
      .slice(0, maxKnownItems)
      .map((d) => ({ artifact_kind: artifactKind, owner_date: d.date, sha256: d.sha256 })),
  };
}

/** @param {unknown} body @param {number} count */
export function knownAnswer(body, count) {
  const k = /** @type {{known?:unknown}} */ (body ?? {}).known;
  return Array.isArray(k) && k.length === count
    ? k.map((x) => x === true)
    : Array(count).fill(false);
}

/** @param {string|null|undefined} url */
const safeUrl = (url) => (typeof url === 'string' && /^https:\/\//.test(url) ? url : null);

/** What an error answer means for the run (app-api.md, "Order of checks"). Network failures
 * are status 0. @param {number} status @param {unknown} body @returns {MyselfFailure} */
export function myselfFailure(status, body) {
  const b = /** @type {{error?:unknown,reason?:unknown,fix_url?:unknown,message?:unknown}} */ (
    body && typeof body === 'object' ? body : {}
  );
  const error = typeof b.error === 'string' ? b.error : '';
  const reason = typeof b.reason === 'string' ? b.reason : '';
  const url = safeUrl(typeof b.fix_url === 'string' ? b.fix_url : null);
  /** @param {string} message @param {MyselfFailure['fix']['kind']} fix @param {boolean} [retry] */
  const out = (message, fix, retry = false) => ({
    error: error || String(status),
    reason,
    message,
    fix: { kind: fix, url },
    retry,
  });
  if (status === 401) {
    if (reason === 'disconnected')
      return out('Not sent: this device was disconnected on myself.md.', 'signin');
    if (reason === 'wrong_app')
      return out('Not sent: myself.md rejected this data type.', 'update');
    return out('Not sent: signed out of myself.md.', 'signin');
  }
  if (status === 403 && error === 'consent_required')
    return out('Not sent: a parent or guardian needs to approve myself.md.', 'consent');
  if (status === 403 && (error === 'history_limit' || reason === 'history_limit'))
    return {
      ...out('Not sent: older than the history your myself.md plan keeps.', 'plan'),
      fix: { kind: 'plan', url: url ?? `${productionServer}/cloud/apps` },
    };
  if (status === 403) {
    if (reason === 'plan_inactive')
      return out('Not sent: your myself.md plan has ended.', 'storage');
    if (reason === 'app_plan_inactive')
      return out("Not sent: this app's paid plan has ended.", 'restore');
    return out('Not sent: myself.md storage is full.', 'storage');
  }
  if (status === 402)
    return out(
      'Not connected: your screentime.md Pro purchase belongs to another myself.md account.',
      'restore',
    );
  if (status === 409) return out('Not sent: myself.md rejected this app.', 'update');
  if (status === 429) return out('myself.md is busy. It is tried again shortly.', null, true);
  if (status === 0 || status >= 500)
    return out("Couldn't reach myself.md. It is tried again at the next run.", null, true);
  return out(`myself.md answered ${status}.`, null);
}

/** Whether a failure stops the rest of a run: signed out, storage full and the like fail every
 * day the same way, so the run stops at the first and marks the rest with it. */
export const stopsRun = (/** @type {MyselfFailure} */ f) => !f.retry && f.fix.kind !== null;

/** Whether a failed day is worth trying again later. A day older than the history the plan
 * keeps (403 `history_limit`) never will be, so it isn't kept as a failed day to retry; days are
 * sent newest first, so the run stops there (every day after it is older). */
export const retriesLater = (/** @type {MyselfFailure} */ f) => f.fix.kind !== 'plan';

/** A receipt (`healthmd.agent_ingest_response` v1): accepted, or the failure to record.
 * `transient` may be retried; truncated, checksum_invalid and manifest_incomplete never are;
 * @param {unknown} body @returns {{ok:true}|{ok:false,failure:MyselfFailure}} */
export function receiptResult(body) {
  const r = /** @type {{outcome?:unknown,rejection?:{code?:unknown}}} */ (body ?? {});
  if (r.outcome === 'accepted') return { ok: true };
  const code = typeof r.rejection?.code === 'string' ? r.rejection.code : 'unknown';
  /** @param {string} message @param {MyselfFailure['fix']} fix @param {boolean} retry */
  const fail = (message, fix, retry) => ({
    ok: /** @type {const} */ (false),
    failure: { error: code, reason: '', message, fix, retry },
  });
  if (code === 'transient')
    return fail(
      'myself.md could not store this day just now. It is tried again at the next run.',
      { kind: null, url: null },
      true,
    );
  return fail(`myself.md did not accept this day (${code}).`, { kind: null, url: null }, false);
}

/** The connection summary a destination row shows, from `GET /v1/connection` (or a connect
 * answer's `status`). Health-free. @param {unknown} body */
export function connectionSummary(body) {
  const b = /** @type {Record<string,any>} */ (body && typeof body === 'object' ? body : {});
  const status = b.status && typeof b.status === 'object' ? b.status : b;
  const account = status.account ?? b.account ?? {};
  const storage = status.storage ?? {};
  /** @param {unknown} n */
  const num = (n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null);
  return {
    email: typeof account.email === 'string' ? account.email.slice(0, 120) : '',
    name: typeof account.display_name === 'string' ? account.display_name.slice(0, 80) : '',
    usedBytes: num(storage.used_bytes),
    quotaBytes: num(storage.quota_bytes),
    earliestDate:
      typeof status.backfill?.earliest_date === 'string' ? status.backfill.earliest_date : null,
    openUrl: safeUrl(status.open_url) ?? 'https://myself.md/cloud/apps',
  };
}

/** "1.2 GB used". @param {number|null} bytes */
export function usedLabel(bytes) {
  if (bytes === null) return '';
  if (bytes < 1e6) return `${Math.max(0, Math.round(bytes / 1e3))} KB used`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB used`;
  return `${(bytes / 1e9).toFixed(1)} GB used`;
}

/** The first day "Also send history" offers, YYYY-MM-DD: `historyDays` through yesterday.
 * @param {Date} now */
export function historyStart(now) {
  return localDays(dateKey(new Date(now.getTime() - 864e5)), historyDays)[0]?.date ?? '';
}
