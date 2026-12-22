// The myself.md destination's protocol (core/myselfmd.js) against the myself.md staging Worker,
// end to end, with a fictional day only: reviewer sign-in for the desktop OAuth client, connect
// with a test purchase, `known`, upload a complete and a partial day, re-send unchanged (dedupe),
// status, disconnect, then the signed-out answer. Not part of `npm run check`; run by hand:
//
//   MYSELFMD_STAGING=https://myself-md-staging.costream.workers.dev \
//   MYSELFMD_REVIEWER_FILE=<path to the staging reviewer.json> node scripts/staging-myselfmd.mjs
//
// The reviewer file comes from the ingest workstream and is never committed; its password is
// read here and never printed. Days used: 2001-03-04 and 2001-03-05 (never 2000-01-01, which the
// ingest check owns). Device id `st-staging-check`, automation `staging-check`: the only
// connection this script makes, and it disconnects it at the end.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { localDays } from '../core/days.js';
import * as m from '../core/myselfmd.js';
import { sampleComputerDay } from '../core/sample.js';

const origin = process.env.MYSELFMD_STAGING;
const reviewerFile = process.env.MYSELFMD_REVIEWER_FILE;
if (!origin || !reviewerFile) throw new Error('Set MYSELFMD_STAGING and MYSELFMD_REVIEWER_FILE.');
assert.notEqual(m.myselfServer(origin).origin, m.productionServer, 'staging only');
const server = m.myselfServer(origin);
const password = String(JSON.parse(readFileSync(reviewerFile, 'utf8')).password ?? '');
const b64url = (/** @type {Buffer} */ b) => b.toString('base64url');
const redirect = 'http://127.0.0.1:53682/oauth';
const client = m.oauthClients.desktop.id;

/** @param {string} name @param {() => Promise<any>} step */
async function timed(name, step) {
  const t = performance.now();
  const out = await step();
  console.log(`${name.padEnd(34)} ${Math.round(performance.now() - t)} ms`);
  return out;
}
/** @param {Response} r */
const cookiesOf = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0] ?? '');

/** Reviewer sign-in through the real authorize, login and token endpoints. */
async function signIn() {
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(16));
  const authorize = new URL(`${server.issuer}/protocol/openid-connect/auth`);
  authorize.search = new URLSearchParams(
    m.authorizeQuery(server, {
      client,
      redirect,
      challenge: b64url(createHash('sha256').update(verifier).digest()),
      state,
    }),
  ).toString();
  const start = await fetch(authorize, { redirect: 'manual' });
  assert.ok(start.status >= 300 && start.status < 400, `authorize ${start.status}`);
  const login = new URL(start.headers.get('location') ?? '', server.origin);
  const cookies = cookiesOf(start);
  let current = await fetch(`${server.issuer}/reviewer-login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: server.origin,
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(cookies.length ? { Cookie: cookies.join('; ') } : {}),
    },
    body: new URLSearchParams({
      username: 'reviewer',
      password,
      oauth_query: login.search.slice(1),
    }),
  });
  for (let hop = 0; hop < 5; hop++) {
    assert.ok(current.status >= 300 && current.status < 400, `sign-in hop ${current.status}`);
    cookies.push(...cookiesOf(current));
    const next = new URL(current.headers.get('location') ?? '', server.origin);
    if (`${next.origin}${next.pathname}` === redirect) {
      const code = m.codeFromRedirect(Object.fromEntries(next.searchParams), state);
      const token = await fetch(`${server.issuer}/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(m.tokenForm(server, { client, redirect, code, verifier })),
      });
      const body = await token.json();
      assert.equal(token.status, 200, `token ${token.status} ${body.error ?? ''}`);
      return /** @type {string} */ (body.access_token);
    }
    const consent = next.pathname.endsWith('/consent');
    current = await fetch(consent ? `${server.issuer}/consent` : next, {
      method: consent ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        ...(cookies.length ? { Cookie: cookies.join('; ') } : {}),
        ...(consent
          ? { Origin: server.origin, 'Content-Type': 'application/x-www-form-urlencoded' }
          : {}),
      },
      ...(consent
        ? { body: new URLSearchParams({ accept: 'true', oauth_query: next.search.slice(1) }) }
        : {}),
    });
  }
  throw new Error('sign-in did not reach the callback');
}

/** One fictional Mac day as its device-day file bytes. @param {string} date @param {boolean} partial */
function dayBytes(date, partial) {
  const day = localDays(date, 1)[0];
  if (!day) throw new Error('no day');
  const value = sampleComputerDay(day, partial ? Date.parse(day.start) + 15 * 3600e3 : Date.now());
  const bytes = Buffer.from(
    JSON.stringify({ ...value, device: { ...value.device, id: 'st-staging-check' } }),
  );
  return {
    date,
    partial,
    bytes,
    records: value.records.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/** @param {string} credential @param {ReturnType<typeof dayBytes>} d */
async function upload(credential, d) {
  const manifest = m.ingestManifest({
    date: d.date,
    platform: 'macos',
    byteCount: d.bytes.length,
    sha256: d.sha256,
    partial: d.partial,
    recordCount: d.records,
  });
  const body = Buffer.concat([Buffer.from(`${JSON.stringify(manifest)}\n`), d.bytes]);
  const r = await fetch(`${server.origin}/v1/ingest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${credential}`,
      'Content-Type': m.ingestContentType,
      'Myselfmd-Upload': m.uploadKind('manual'),
    },
    body,
  });
  const json = await r.json().catch(() => null);
  return r.ok ? m.receiptResult(json) : { ok: false, failure: m.myselfFailure(r.status, json) };
}

/** @param {string} credential @param {ReturnType<typeof dayBytes>[]} days */
async function known(credential, days) {
  const r = await fetch(`${server.origin}/v1/ingest/known`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(m.knownBody(days)),
  });
  assert.equal(r.status, 200, `known ${r.status}`);
  return m.knownAnswer(await r.json(), days.length);
}

const access = await timed('sign in (reviewer, desktop client)', signIn);
const connected = await timed('POST /v1/connections', async () => {
  const purchase = m.myselfPurchase({ store: 'dev' }, server, 'tech.isolated.screentime.lifetime');
  assert.ok(purchase);
  const r = await fetch(`${server.origin}/v1/connections`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(
      m.connectionBody({
        device: {
          id: 'st-staging-check',
          name: 'Sample MacBook (staging check)',
          platform: 'macos',
        },
        profile: { id: 'staging-check', name: 'Staging check', schedule: 'By hand' },
        purchase,
      }),
    ),
  });
  const body = await r.json();
  assert.equal(r.status, 201, `connect ${r.status} ${body.error ?? ''}: ${body.message ?? ''}`);
  return body;
});
const credential = m.credentialOf(connected);
assert.ok(credential, 'an upload credential');
const summary = m.connectionSummary(connected);
assert.ok(summary.email, 'the account email');

const complete = dayBytes('2001-03-04', false);
const partial = dayBytes('2001-03-05', true);
const before = await timed('known (before)', () => known(credential, [complete, partial]));
console.log(`  known before: ${before.join(', ')}`);
assert.deepEqual(await timed('upload complete day', () => upload(credential, complete)), {
  ok: true,
});
assert.deepEqual(await timed('upload partial day', () => upload(credential, partial)), {
  ok: true,
});
assert.deepEqual(await timed('known (after)', () => known(credential, [complete, partial])), [
  true,
  true,
]);
assert.deepEqual(await timed('re-send unchanged (dedupe)', () => upload(credential, complete)), {
  ok: true,
});

const status = await timed('GET /v1/connection', async () => {
  const r = await fetch(`${server.origin}/v1/connection`, {
    headers: { Authorization: `Bearer ${credential}` },
  });
  assert.equal(r.status, 200);
  return m.connectionSummary(await r.json());
});
console.log(`  storage: ${m.usedLabel(status.usedBytes) || 'unknown'}`);

const wrong = await timed('upload with an unknown credential', () =>
  upload(`mup_${'A'.repeat(43)}`, complete),
);
assert.equal(wrong.ok, false);
console.log(`  -> ${'failure' in wrong ? wrong.failure.message : ''}`);

await timed('DELETE /v1/connection', async () => {
  const r = await fetch(`${server.origin}/v1/connection`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${credential}` },
  });
  assert.equal(r.status, 204);
});
const after = await timed('upload after disconnect', () => upload(credential, complete));
assert.equal(after.ok, false);
assert.equal('failure' in after && after.failure.fix.kind, 'signin');
console.log(`  -> ${'failure' in after ? after.failure.message : ''}`);
console.log('staging myself.md protocol: ok');
