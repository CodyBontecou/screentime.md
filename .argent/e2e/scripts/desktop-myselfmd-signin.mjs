// Plays the browser for the desktop app's myself.md sign-in against the staging server: reads
// the sign-in address the app wrote (`--browser-log`), signs in as the staging reviewer
// (password from the REVIEWER_PASSWORD env, an Argent secret; never printed), accepts consent,
// and opens the app's 127.0.0.1 callback with the code. Checks the request on the way.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const profile = '/tmp/screentime-md-e2e/desktop-myselfmd';
const password = process.env.REVIEWER_PASSWORD ?? '';
if (!password || password.includes('{{'))
  throw new Error('Set the MYSELFMD_STAGING_REVIEWER secret.');

/** @returns {Promise<URL>} */
async function signInUrl() {
  for (let i = 0; i < 40; i++) {
    let text = '';
    try {
      text = readFileSync(join(profile, 'browser.log'), 'utf8');
    } catch {}
    const last = text.trim().split('\n').at(-1);
    if (last) return new URL(last);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the app did not open a sign-in page');
}

const authorize = await signInUrl();
const q = authorize.searchParams;
assert.equal(authorize.origin, 'https://myself-md-staging.costream.workers.dev');
assert.equal(q.get('client_id'), 'screentime-desktop');
assert.equal(q.get('code_challenge_method'), 'S256');
assert.equal(q.get('kc_idp_hint'), null, '"Sign in with the same account" has no provider');
const redirect = q.get('redirect_uri') ?? '';
assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/oauth$/);
const origin = authorize.origin;
const issuer = `${origin}/auth/realms/myselfmd`;
/** fetch, waiting once when staging rate-limits (429): as long as Retry-After says, at most
 * two minutes, or a minute without one. @param {string|URL} url @param {RequestInit} [init] */
async function call(url, init) {
  const r = await fetch(url, init);
  if (r.status !== 429) return r;
  const wait = Math.min(Number(r.headers.get('retry-after')) || 60, 120);
  console.log(`staging asked to wait (${wait} s)`);
  await new Promise((done) => setTimeout(done, wait * 1000));
  return fetch(url, init);
}
/** @param {Response} r */
const cookiesOf = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0] ?? '');

const start = await call(authorize, { redirect: 'manual' });
assert.ok(start.status >= 300 && start.status < 400, `authorize ${start.status}`);
const login = new URL(start.headers.get('location') ?? '', origin);
const cookies = cookiesOf(start);
const signIn = () =>
  call(`${issuer}/reviewer-login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: origin,
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(cookies.length ? { Cookie: cookies.join('; ') } : {}),
    },
    body: new URLSearchParams({
      username: 'reviewer',
      password,
      oauth_query: login.search.slice(1),
    }),
  });
let current = await signIn();
for (let hop = 0; hop < 6; hop++) {
  assert.ok(current.status >= 300 && current.status < 400, `sign-in hop ${current.status}`);
  cookies.push(...cookiesOf(current));
  const next = new URL(current.headers.get('location') ?? '', origin);
  if (`${next.origin}${next.pathname}` === redirect) {
    // The app's own listener: it shows the done page and connects.
    const page = await fetch(next);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Connected to myself\.md/);
    console.log('signed in; the app got its code');
    process.exit(0);
  }
  const consent = next.pathname.endsWith('/consent');
  current = await call(consent ? `${issuer}/consent` : next, {
    method: consent ? 'POST' : 'GET',
    redirect: 'manual',
    headers: {
      ...(cookies.length ? { Cookie: cookies.join('; ') } : {}),
      ...(consent ? { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(consent
      ? { body: new URLSearchParams({ accept: 'true', oauth_query: next.search.slice(1) }) }
      : {}),
  });
}
throw new Error('sign-in did not reach the app');
