// The myself.md destination on the phone: sign in (OAuth code + PKCE in the system browser sheet),
// connect one automation, upload this phone's device-day files, status and disconnect. The rules
// and wording are core/myselfmd.js; the API is myself.md docs/cloud/app-api.md.
//
// This is the one upload of usage records besides screentime.md Cloud (AGENTS.md): the person
// adds myself.md as a destination and signs in. It sends only this phone's own device-day files,
// for the days an automation (or Export once) sends, and nothing while it isn't connected.
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { deviceId } from '../core/sync.js';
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
} from '../core/myselfmd.js';
import { productIds } from '../core/plans.js';
import { myselfOrigin } from './env.js';
import { purchaseProof } from './purchases.js';
import { saveSyncState, syncState } from './sync-state.js';
import { ownDeviceDays } from './sync.js';

const server = myselfServer(myselfOrigin);
const client = oauthClients.phone;
const timeoutMs = 30000;

/** A request myself.md answered with an error, or that never reached it: `failure` says what
 * the run records and which fix it offers. */
export class MyselfError extends Error {
  /** @param {import('../core/myselfmd.js').MyselfFailure} failure */
  constructor(failure) {
    super(failure.message);
    this.failure = failure;
  }
}

/** Keychain / Keystore item of one automation's upload credential (`once` for Export once).
 * Readable after the first unlock so background runs can upload; never backed up.
 * @param {string} profileId */
const credentialKey = (profileId) => `myselfmd-${profileId}`;
const keychain = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** @param {string} profileId */
async function credential(profileId) {
  const c = await SecureStore.getItemAsync(credentialKey(profileId), keychain);
  if (!c) throw new MyselfError(myselfFailure(401, { reason: 'signed_out' }));
  return c;
}

/** Whether this automation has an upload credential on this phone. @param {string} profileId */
export async function isConnected(profileId) {
  return !!(await SecureStore.getItemAsync(credentialKey(profileId), keychain));
}

/** fetch with a timeout; a network failure becomes a retryable MyselfError.
 * @param {string} url @param {RequestInit} init */
async function call(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch {
    throw new MyselfError(myselfFailure(0, null));
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Response} r */
const bodyOf = (r) => r.json().catch(() => null);

/** @param {Uint8Array} bytes */
function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** This phone as myself.md lists it: the same id as in the sync folder, chosen once. */
function thisPhone() {
  const state = syncState();
  const name =
    state.deviceName || Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android phone');
  const id =
    state.deviceId ?? deviceId(name, Math.random().toString(36).slice(2, 10).padEnd(8, '0'));
  if (!state.deviceId) saveSyncState({ deviceId: id, deviceName: name });
  return {
    id,
    name,
    platform: /** @type {'apple'|'android'} */ (Platform.OS === 'ios' ? 'apple' : 'android'),
  };
}

/** Sign in to myself.md and connect one automation; stores its upload credential. Throws
 * "Sign-in was cancelled." when the person closes the sheet.
 * @param {{id:string,name:string,schedule:string}} profile @param {'apple'|'google'} [provider]
 * @returns {Promise<ReturnType<typeof connectionSummary>>} */
export async function connectMyself(profile, provider) {
  const proof = myselfPurchase(await purchaseProof(), server, productIds.lifetime);
  if (!proof) throw new Error('Connecting to myself.md needs screentime.md Pro on this device.');
  const verifier = base64url(Crypto.getRandomBytes(32));
  const state = base64url(Crypto.getRandomBytes(16));
  const digest = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.SHA256,
    new TextEncoder().encode(verifier),
  );
  const query = authorizeQuery(server, {
    client: client.id,
    redirect: client.redirect,
    challenge: base64url(new Uint8Array(digest)),
    state,
    ...(provider ? { provider } : {}),
  });
  const url = `${server.issuer}/protocol/openid-connect/auth?${new URLSearchParams(query)}`;
  const result = await WebBrowser.openAuthSessionAsync(url, client.redirect, {
    preferEphemeralSession: false,
  });
  if (result.type !== 'success') throw new Error('Sign-in was cancelled.');
  const back = new URL(result.url);
  const code = codeFromRedirect(Object.fromEntries(back.searchParams), state);
  const token = await call(`${server.issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(
      tokenForm(server, { client: client.id, redirect: client.redirect, code, verifier }),
    ).toString(),
  });
  const tokens = await bodyOf(token);
  if (!token.ok || typeof tokens?.access_token !== 'string')
    throw new Error('Sign-in to myself.md failed. Try again.');
  // The access token is used once, here, and never stored.
  const r = await call(`${server.origin}/v1/connections`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(connectionBody({ device: thisPhone(), profile, purchase: proof })),
  });
  const body = await bodyOf(r);
  const c = credentialOf(body);
  if (r.status !== 201 || !c) throw new MyselfError(myselfFailure(r.status, body));
  await SecureStore.setItemAsync(credentialKey(profile.id), c, keychain);
  return connectionSummary(body);
}

/** The connected account and its storage. @param {string} profileId */
export async function myselfStatus(profileId) {
  const r = await call(`${server.origin}/v1/connection`, {
    headers: { Authorization: `Bearer ${await credential(profileId)}` },
  });
  const body = await bodyOf(r);
  if (!r.ok) throw new MyselfError(myselfFailure(r.status, body));
  return connectionSummary(body);
}

/** Disconnect this automation: its credential stops working. The days already sent stay in the
 * account (deleted on myself.md › Apps and storage). The local credential goes even when
 * myself.md can't be reached. @param {string} profileId */
export async function disconnectMyself(profileId) {
  const c = await SecureStore.getItemAsync(credentialKey(profileId), keychain);
  await SecureStore.deleteItemAsync(credentialKey(profileId), keychain);
  if (!c) return;
  await call(`${server.origin}/v1/connection`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${c}` },
  }).catch(() => {});
}

/** @param {Uint8Array} bytes */
async function sha256(bytes) {
  const d = new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Send this phone's days for one automation, newest first, one request at a time. Days
 * myself.md already stores with the same bytes are skipped (`known`), so re-sending an unchanged
 * day costs one small request. Stops at the first failure that every day would hit (signed out,
 * storage full) and throws it; a day the server couldn't store just now is retried once.
 * @param {string} profileId @param {string[]} dates @param {string} kind a history entry kind
 * @returns {Promise<{sent:number,unchanged:number,empty:number,partial:boolean}>} */
export async function sendDays(profileId, dates, kind) {
  const c = await credential(profileId);
  const { days } = await ownDeviceDays(dates);
  const files = await Promise.all(
    days.map(async (d) => {
      const bytes = new TextEncoder().encode(d.text);
      return { ...d, bytes, sha256: await sha256(bytes) };
    }),
  );
  files.sort((a, b) => (a.date < b.date ? 1 : -1));
  /** @type {boolean[]} */
  const known = [];
  for (let i = 0; i < files.length; i += maxKnownItems) {
    const chunk = files.slice(i, i + maxKnownItems);
    // oxlint-disable-next-line eslint/no-await-in-loop
    const r = await call(`${server.origin}/v1/ingest/known`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(knownBody(chunk)),
    });
    // oxlint-disable-next-line eslint/no-await-in-loop
    const body = await bodyOf(r);
    if (!r.ok) throw new MyselfError(myselfFailure(r.status, body));
    known.push(...knownAnswer(body, chunk.length));
  }
  let sent = 0;
  for (const [i, f] of files.entries()) {
    if (known[i]) continue;
    // oxlint-disable-next-line eslint/no-await-in-loop
    await uploadOne(c, f, kind);
    sent++;
  }
  return {
    sent,
    unchanged: files.length - sent,
    empty: new Set(dates).size - files.length,
    partial: files.some((f) => f.partial && !known[files.indexOf(f)]),
  };
}

/** @param {string} c @param {{date:string,partial:boolean,records:number,bytes:Uint8Array,sha256:string}} f
 * @param {string} kind */
async function uploadOne(c, f, kind) {
  const manifest = ingestManifest({
    date: f.date,
    platform: Platform.OS === 'ios' ? 'apple' : 'android',
    byteCount: f.bytes.length,
    sha256: f.sha256,
    partial: f.partial,
    recordCount: f.records,
  });
  const line = new TextEncoder().encode(`${JSON.stringify(manifest)}\n`);
  const body = new Uint8Array(line.length + f.bytes.length);
  body.set(line);
  body.set(f.bytes, line.length);
  for (let attempt = 0; ; attempt++) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const r = await call(`${server.origin}/v1/ingest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${c}`,
          'Content-Type': ingestContentType,
          'Myselfmd-Upload': uploadKind(kind),
        },
        body,
      });
      // oxlint-disable-next-line eslint/no-await-in-loop
      const json = await bodyOf(r);
      if (!r.ok) throw new MyselfError(myselfFailure(r.status, json));
      const receipt = receiptResult(json);
      if (receipt.ok) return;
      throw new MyselfError({
        error: receipt.code,
        reason: '',
        message: receipt.message,
        fix: { kind: null, url: null },
        retry: receipt.retry,
      });
    } catch (error) {
      const failure = error instanceof MyselfError ? error.failure : null;
      if (!failure || stopsRun(failure) || !failure.retry || attempt >= 1) throw error;
      // oxlint-disable-next-line eslint/no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}
