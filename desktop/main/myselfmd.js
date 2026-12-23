// The myself.md destination on the Mac: sign in (OAuth code + PKCE in the person's browser, back
// to a one-time listener on 127.0.0.1), connect one automation, upload this Mac's device-day
// files, status and disconnect. The rules and wording are shared/core/myselfmd.js; the API is
// myself.md docs/cloud/app-api.md. The phone's twin is client/myselfmd.js.
//
// This is the one upload of usage records besides screentime.md Cloud (AGENTS.md): the person
// adds myself.md as an automation's destination and signs in. It sends only this Mac's own
// device-day files, for the days the automation sends, and nothing while it isn't connected.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import {
  authorizeQuery,
  codeFromRedirect,
  connectionBody,
  connectionSummary,
  credentialOf,
  ingestContentType,
  ingestManifest,
  knownAnswer,
  knownBody,
  maxKnownItems,
  myselfFailure,
  myselfPurchase,
  myselfServer,
  oauthClients,
  receiptResult,
  stopsRun,
  tokenForm,
  uploadKind,
} from '../shared/core/myselfmd.js';
import { productIds } from '../shared/core/plans.js';
import { parseDeviceDay } from '../shared/core/sync.js';
import { readText, writeAtomic } from './store.js';

/** @typedef {import('../shared/core/myselfmd.js').MyselfFailure} MyselfFailure */
/** @typedef {import('./cloud.js').SafeStorage} SafeStorage */
/** One day's result: sent, already there unchanged, nothing recorded, or the failure.
 * @typedef {{date:string,partial:boolean,outcome:'sent'|'unchanged'|'empty'}|{date:string,partial:boolean,outcome:'failed',failure:MyselfFailure}} DayResult */

const timeoutMs = 30000;
/** How long the browser sign-in may take before the listener closes. */
const signInMs = 10 * 60000;

/** A request myself.md answered with an error, or that never reached it: `failure` says what
 * the run records and which fix it offers. */
export class MyselfError extends Error {
  /** @param {MyselfFailure} failure */
  constructor(failure) {
    super(failure.message);
    this.failure = failure;
  }
}

/** @param {Buffer} b */
const b64url = (b) => b.toString('base64url');
/** @param {Uint8Array|string} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The page the browser shows after sign-in. @param {boolean} ok */
const donePage = (ok) =>
  `<!doctype html><meta charset="utf-8"><title>screentime.md</title><body style="font:15px -apple-system,system-ui,sans-serif;margin:15vh auto;max-width:28em;text-align:center;color:#222"><h1 style="font-size:20px">${ok ? 'Connected to myself.md' : 'Sign-in did not finish'}</h1><p>${ok ? 'You can close this tab and go back to screentime.md.' : 'Go back to screentime.md and try again.'}</p></body>`;

export class MyselfDesktop {
  /**
   * @param {{
   *   dir:string,
   *   origin?:string,
   *   safe:SafeStorage|null,
   *   device:()=>{id:string,name:string},
   *   proof:()=>import('../shared/core/myselfmd.js').PurchaseProof|null,
   *   open:(url:string)=>Promise<void>|void,
   *   ownDay:(date:string)=>Promise<string|null>,
   *   fetch?:typeof fetch,
   *   retryMs?:number,
   * }} options `ownDay`: this Mac's device-day file for a date, brought up to date, or null when
   *   it never recorded that day. `open`: opens the sign-in page in the browser.
   */
  constructor(options) {
    this.options = options;
    this.server = myselfServer(options.origin);
    this.file = join(options.dir, 'myselfmd.json');
    /** The sign-in waiting for its browser, so a second Connect replaces it.
     * @type {{cancel:()=>void}|null} */
    this.pending = null;
  }

  /** fetch with a timeout; a network failure becomes a retryable MyselfError.
   * @param {string} url @param {RequestInit} init */
  async call(url, init) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await (this.options.fetch ?? fetch)(url, { ...init, signal: controller.signal });
    } catch {
      throw new MyselfError(myselfFailure(0, null));
    } finally {
      clearTimeout(timer);
    }
  }

  /** @returns {Promise<Record<string,string>>} */
  async stored() {
    try {
      const v = JSON.parse((await readText(this.file)) ?? '{}');
      return v && typeof v.credentials === 'object' && v.credentials ? v.credentials : {};
    } catch {
      return {};
    }
  }

  /** Each automation's upload credential, sealed with the Keychain when the system offers it.
   * @param {string} profileId @param {string|null} credential */
  async save(profileId, credential) {
    const all = await this.stored();
    const safe = this.options.safe;
    if (credential === null) delete all[profileId];
    else
      all[profileId] = safe?.isEncryptionAvailable()
        ? `safe:${safe.encryptString(credential).toString('base64')}`
        : credential;
    await writeAtomic(this.file, JSON.stringify({ credentials: all }, null, 2));
  }

  /** @param {string} profileId @returns {Promise<string|null>} */
  async credential(profileId) {
    const stored = (await this.stored())[profileId];
    if (typeof stored !== 'string') return null;
    try {
      const c = stored.startsWith('safe:')
        ? (this.options.safe?.decryptString(Buffer.from(stored.slice(5), 'base64')) ?? '')
        : stored;
      return credentialOf({ upload_credential: c });
    } catch {
      return null;
    }
  }

  /** @param {string} profileId */
  async required(profileId) {
    const c = await this.credential(profileId);
    if (!c) throw new MyselfError(myselfFailure(401, { reason: 'signed_out' }));
    return c;
  }

  /** Whether this automation has an upload credential on this Mac. @param {string} profileId */
  async isConnected(profileId) {
    return (await this.credential(profileId)) !== null;
  }

  /** Wait for the browser to come back to a one-time listener on 127.0.0.1. Resolves with the
   * redirect's query and the redirect URI used. @param {(redirect:string)=>string} authorizeUrl */
  async browserSignIn(authorizeUrl) {
    this.pending?.cancel();
    /** @type {(v:Record<string,string>)=>void} */
    let done = () => {};
    /** @type {(e:Error)=>void} */
    let fail = () => {};
    const answer = /** @type {Promise<Record<string,string>>} */ (
      new Promise((resolve, reject) => {
        done = resolve;
        fail = reject;
      })
    );
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method !== 'GET' || url.pathname !== '/oauth') {
        res.writeHead(404).end();
        return;
      }
      const params = Object.fromEntries(url.searchParams);
      const ok = !!params.code && !params.error;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(donePage(ok));
      done(params);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : 0;
    const redirect = `http://127.0.0.1:${port}/oauth`;
    const timer = setTimeout(() => fail(new Error('Sign-in timed out. Try again.')), signInMs);
    const pending = { cancel: () => fail(new Error('Sign-in was cancelled.')) };
    this.pending = pending;
    try {
      await this.options.open(authorizeUrl(redirect));
      return { params: await answer, redirect };
    } finally {
      clearTimeout(timer);
      if (this.pending === pending) this.pending = null;
      server.close();
      server.closeAllConnections();
    }
  }

  /** Stop a sign-in that is waiting for the browser. */
  cancelSignIn() {
    this.pending?.cancel();
  }

  /** Sign in to myself.md and connect one automation; stores its upload credential. Throws
   * "Sign-in was cancelled." when the person cancels or starts another sign-in.
   * @param {{id:string,name:string,schedule:string}} profile @param {'apple'|'google'} [provider]
   * @returns {Promise<ReturnType<typeof connectionSummary>>} */
  async connect(profile, provider) {
    const proof = myselfPurchase(this.options.proof(), this.server, productIds.lifetime);
    if (!proof) throw new Error('Connecting to myself.md needs screentime.md Pro on this Mac.');
    const client = oauthClients.desktop.id;
    const verifier = b64url(randomBytes(32));
    const state = b64url(randomBytes(16));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const { params, redirect } = await this.browserSignIn((redirectUri) => {
      const query = authorizeQuery(this.server, {
        client,
        redirect: redirectUri,
        challenge,
        state,
        ...(provider ? { provider } : {}),
      });
      return `${this.server.issuer}/protocol/openid-connect/auth?${new URLSearchParams(query)}`;
    });
    const code = codeFromRedirect(params, state);
    const token = await this.call(`${this.server.issuer}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(tokenForm(this.server, { client, redirect, code, verifier })),
    });
    const tokens = await token.json().catch(() => null);
    if (!token.ok || typeof tokens?.access_token !== 'string')
      throw new Error('Sign-in to myself.md failed. Try again.');
    // The access token is used once, here, and never stored.
    const device = this.options.device();
    const r = await this.call(`${this.server.origin}/v1/connections`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        connectionBody({
          device: { id: device.id, name: device.name, platform: 'macos' },
          profile,
          purchase: proof,
        }),
      ),
    });
    const body = await r.json().catch(() => null);
    const c = credentialOf(body);
    if (r.status !== 201 || !c) throw new MyselfError(myselfFailure(r.status, body));
    await this.save(profile.id, c);
    return connectionSummary(body);
  }

  /** The connected account and its storage. @param {string} profileId */
  async status(profileId) {
    const r = await this.call(`${this.server.origin}/v1/connection`, {
      headers: { Authorization: `Bearer ${await this.required(profileId)}` },
    });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new MyselfError(myselfFailure(r.status, body));
    return connectionSummary(body);
  }

  /** Disconnect an automation: its credential stops working. The days already sent stay in the
   * account (deleted on myself.md › Apps and storage). The local credential goes even when
   * myself.md can't be reached. @param {string} profileId */
  async disconnect(profileId) {
    const c = await this.credential(profileId);
    await this.save(profileId, null);
    if (!c) return;
    await this.call(`${this.server.origin}/v1/connection`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${c}` },
    }).catch(() => {});
  }

  /** Send this Mac's days for one automation, newest first, one request at a time. Days
   * myself.md already stores with the same bytes are skipped (`known`), so re-sending an
   * unchanged day (today's refresh) costs one small request. A failure every day would hit
   * (signed out, storage full) stops the run: the days not sent yet fail with it. A day the
   * server couldn't store just now is retried once, then fails on its own.
   * @param {string} profileId @param {{date:string,partial:boolean}[]} days
   * @param {string} kind manual, scheduled, refresh, retry or backfill @returns {Promise<DayResult[]>} */
  async send(profileId, days, kind) {
    /** @type {DayResult[]} */
    const results = [];
    /** @param {MyselfFailure} failure @param {{date:string,partial:boolean}[]} rest */
    const failAll = (failure, rest) => {
      for (const d of rest)
        results.push({ date: d.date, partial: d.partial, outcome: 'failed', failure });
      return results;
    };
    const sorted = [...days].sort((a, b) => (a.date < b.date ? 1 : -1));
    let c;
    try {
      c = await this.required(profileId);
    } catch (error) {
      if (error instanceof MyselfError) return failAll(error.failure, sorted);
      throw error;
    }
    /** @type {{date:string,partial:boolean,bytes:Buffer,sha256:string,records:number}[]} */
    const files = [];
    for (const d of sorted) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const text = await this.options.ownDay(d.date);
      const parsed = text ? parseDeviceDay(text) : null;
      const records = parsed?.day.records.length ?? 0;
      // A past day this Mac recorded nothing on isn't sent; today always is (so far).
      if (!text || !parsed || (!records && !d.partial)) {
        results.push({ date: d.date, partial: d.partial, outcome: 'empty' });
        continue;
      }
      const bytes = Buffer.from(text, 'utf8');
      files.push({
        date: d.date,
        partial: parsed.day.partial,
        bytes,
        sha256: sha256(bytes),
        records,
      });
    }
    /** @type {boolean[]} */
    const known = [];
    try {
      for (let i = 0; i < files.length; i += maxKnownItems) {
        const chunk = files.slice(i, i + maxKnownItems);
        // oxlint-disable-next-line eslint/no-await-in-loop
        const r = await this.call(`${this.server.origin}/v1/ingest/known`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${c}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(knownBody(chunk)),
        });
        // oxlint-disable-next-line eslint/no-await-in-loop
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new MyselfError(myselfFailure(r.status, body));
        known.push(...knownAnswer(body, chunk.length));
      }
    } catch (error) {
      if (error instanceof MyselfError) return failAll(error.failure, files);
      throw error;
    }
    for (const [i, f] of files.entries()) {
      if (known[i]) {
        results.push({ date: f.date, partial: f.partial, outcome: 'unchanged' });
        continue;
      }
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop
        await this.upload(c, f, kind);
        results.push({ date: f.date, partial: f.partial, outcome: 'sent' });
      } catch (error) {
        if (!(error instanceof MyselfError)) throw error;
        if (stopsRun(error.failure)) return failAll(error.failure, files.slice(i));
        results.push({
          date: f.date,
          partial: f.partial,
          outcome: 'failed',
          failure: error.failure,
        });
      }
    }
    return results;
  }

  /** @param {string} c @param {{date:string,partial:boolean,bytes:Buffer,sha256:string,records:number}} f
   * @param {string} kind */
  async upload(c, f, kind) {
    const manifest = ingestManifest({
      date: f.date,
      platform: 'macos',
      byteCount: f.bytes.length,
      sha256: f.sha256,
      partial: f.partial,
      recordCount: f.records,
    });
    const body = Buffer.concat([Buffer.from(`${JSON.stringify(manifest)}\n`, 'utf8'), f.bytes]);
    for (let attempt = 0; ; attempt++) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop
        const r = await this.call(`${this.server.origin}/v1/ingest`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${c}`,
            'Content-Type': ingestContentType,
            'Myselfmd-Upload': uploadKind(kind),
          },
          body,
        });
        // oxlint-disable-next-line eslint/no-await-in-loop
        const json = await r.json().catch(() => null);
        if (!r.ok) throw new MyselfError(myselfFailure(r.status, json));
        const receipt = receiptResult(json);
        if (receipt.ok) return;
        throw new MyselfError(receipt.failure);
      } catch (error) {
        const failure = error instanceof MyselfError ? error.failure : null;
        if (!failure || stopsRun(failure) || !failure.retry || attempt >= 1) throw error;
        // oxlint-disable-next-line eslint/no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, this.options.retryMs ?? 2000));
      }
    }
  }
}
