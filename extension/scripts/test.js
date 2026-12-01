// Background logic against a fake `chrome` API and a fake desktop app behind `fetch`.
// Runs the built dist/chrome output, so the copied core modules are exercised too.
process.env.TZ = 'America/Los_Angeles';

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build, manifest } from './build.js';

const [out] = build(['chrome']);
if (!out) throw new Error('build produced nothing');
/** @param {string} path */
const load = (path) => import(pathToFileURL(`${out}/${path}`).href);
/** @type {typeof import('../src/lib/runtime.js')} */
const { startExtension } = await load('lib/runtime.js');
/** @type {typeof import('../src/lib/ids.js')} */
const { sessionId } = await load('lib/ids.js');
/** @type {typeof import('../src/lib/domain.js')} */
const { domainOf, normalizeDomain } = await load('lib/domain.js');
/** @type {typeof import('../src/lib/bridge.js')} */
const { createBridge } = await load('lib/bridge.js');
/** @type {typeof import('../src/lib/onboarding.js')} */
const { APP_STORE_URL, WELCOME_PAGE, installedBrowserName, isLinked } =
  await load('lib/onboarding.js');
/** @type {typeof import('../src/lib/popup-state.js')} */
const { popupState } = await load('lib/popup-state.js');

const MIN = 60_000;
const NONE = -1;

/** @typedef {import('../src/lib/bridge.js').BridgeSession} BridgeSession */

function emitter() {
  /** @type {((...args: any[]) => unknown)[]} */
  const listeners = [];
  return {
    /** @param {(...args: any[]) => unknown} fn */
    addListener: (fn) => void listeners.push(fn),
    /** @param {...unknown} args */
    emit: (...args) => listeners.map((fn) => fn(...args)),
  };
}

/** A browser with windows, tabs, idle state, storage and alarms. Private windows behave like
 * Chrome with incognito "not_allowed": the extension cannot read them. */
function fakeBrowser() {
  /** @type {Map<number, {id:number,incognito:boolean}>} */
  const windows = new Map([[1, { id: 1, incognito: false }]]);
  /** @type {{id:number,windowId:number,active:boolean,url:string,incognito:boolean}[]} */
  const tabs = [];
  /** @type {Record<string, unknown>} */
  const store = {};
  /** @type {{url?:string}[]} tabs the extension opened */
  const created = [];
  const env = { focused: 1, idle: 'active', windows, tabs, store, nextTab: 1, created };
  const api = {
    runtime: {
      id: 'ext-id',
      /** @param {string} path */
      getURL: (path) => `chrome-extension://ext-id/${path}`,
      onMessage: emitter(),
      onInstalled: emitter(),
      onStartup: emitter(),
    },
    storage: {
      local: {
        /** @param {string} key */
        get: async (key) => ({ [key]: structuredClone(store[key]) }),
        /** @param {Record<string, unknown>} items */
        set: async (items) => void Object.assign(store, structuredClone(items)),
      },
    },
    idle: {
      setDetectionInterval: () => {},
      queryState: async () => env.idle,
      onStateChanged: emitter(),
    },
    alarms: {
      /** @type {Map<string, unknown>} */
      list: new Map(),
      /** @param {string} name */
      get: async (name) => api.alarms.list.get(name),
      /** @param {string} name @param {unknown} info */
      create: async (name, info) => void api.alarms.list.set(name, info),
      onAlarm: emitter(),
    },
    windows: {
      WINDOW_ID_NONE: NONE,
      /** @param {number} id */
      get: async (id) => {
        const w = windows.get(id);
        if (!w || w.incognito) throw new Error(`No window with id: ${id}.`);
        return { ...w, focused: env.focused === id };
      },
      getLastFocused: async () => {
        const visible = [...windows.values()].filter((w) => !w.incognito);
        const w = visible.find((v) => v.id === env.focused) ?? visible[0];
        if (!w) throw new Error('No windows');
        return { ...w, focused: env.focused === w.id };
      },
      onFocusChanged: emitter(),
    },
    tabs: {
      /** @param {{windowId:number}} q */
      query: async (q) => tabs.filter((t) => t.active && t.windowId === q.windowId),
      /** @param {{url?:string}} props */
      create: async (props) => void created.push(props),
      onActivated: emitter(),
      onUpdated: emitter(),
    },
  };

  return {
    api,
    env,
    /** Open and activate a tab. @param {string} url @param {number} [windowId] */
    open(url, windowId = 1) {
      const incognito = windows.get(windowId)?.incognito ?? false;
      for (const t of tabs) if (t.windowId === windowId) t.active = false;
      const tab = { id: env.nextTab++, windowId, active: true, url, incognito };
      tabs.push(tab);
      api.tabs.onActivated.emit({ tabId: tab.id, windowId });
      return tab;
    },
    /** Navigate the active tab. @param {string} url @param {number} [windowId] */
    navigate(url, windowId = 1) {
      const tab = tabs.find((t) => t.active && t.windowId === windowId);
      if (!tab) throw new Error('no active tab');
      tab.url = url;
      api.tabs.onUpdated.emit(tab.id, { url }, { ...tab });
    },
    /** @param {number} windowId */
    focus(windowId) {
      env.focused = windowId;
      // Chrome reports focus moving to a window the extension cannot see as that window's id
      // or as WINDOW_ID_NONE; both must stop tracking.
      api.windows.onFocusChanged.emit(windowId);
    },
    /** @param {'active'|'idle'|'locked'} state */
    setIdle(state) {
      env.idle = state;
      api.idle.onStateChanged.emit(state);
    },
  };
}

/** The desktop app's bridge: pairing, token auth, idempotent session store, exclusions. */
function fakeDesktop() {
  const app = {
    running: true,
    pairing: true,
    code: '482913',
    token: 'token-1',
    revoked: false,
    /** @type {string[]} */
    excluded: [],
    /** @type {Map<string, BridgeSession>} */
    sessions: new Map(),
    /** @type {string[]} */
    log: [],
    /** @param {string} url @param {RequestInit} [init] @returns {Promise<Response>} */
    fetch: async (url, init = {}) => {
      if (!app.running) throw new TypeError('Failed to fetch');
      const path = new URL(url).pathname;
      const method = init.method ?? 'GET';
      app.log.push(`${method} ${path}`);
      const json = (/** @type {number} */ status, /** @type {unknown} */ body) =>
        new Response(JSON.stringify(body), { status });
      const auth = new Headers(init.headers).get('Authorization');
      const authed = auth === `Bearer ${app.token}` && !app.revoked;
      if (path === '/v1/status') {
        return json(200, { app: 'screentime.md', version: '1.0.0', pairing: app.pairing });
      }
      if (path === '/v1/pair' && method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (!app.pairing || body.code !== app.code) return json(403, { error: 'bad code' });
        return json(200, { token: app.token });
      }
      if (!authed) return json(401, { error: 'unauthorized' });
      if (path === '/v1/excluded') return json(200, { domains: app.excluded });
      if (path === '/v1/sites' && method === 'POST') {
        const body = JSON.parse(String(init.body));
        assert.ok(body.sessions.length <= 5000);
        for (const s of body.sessions) {
          assert.match(s.domain, /^[a-z0-9.-]{1,253}$/);
          assert.ok(s.durationMs <= 24 * 60 * MIN && s.durationMs === s.endMs - s.startMs);
          app.sessions.set(s.id, s);
        }
        return json(200, { accepted: body.sessions.length });
      }
      return json(404, {});
    },
  };
  return app;
}

/** @param {{start?:string, paired?:boolean, running?:boolean}} [options] */
async function setup(options = {}) {
  const start = Date.parse(options.start ?? '2026-11-26T10:00:00-08:00');
  const clock = { now: start };
  const b = fakeBrowser();
  const desktop = fakeDesktop();
  desktop.running = options.running ?? true;
  if (options.paired) {
    b.env.store.state = undefined;
  }
  const ext = startExtension(/** @type {any} */ (b.api), {
    fetch: /** @type {typeof fetch} */ (/** @type {unknown} */ (desktop.fetch)),
    now: () => clock.now,
    browser: { id: 'chrome', name: 'Chrome' },
  });
  await ext.ready;
  /** Let listener promises run, then wait for the tracker queue. */
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    await ext.tracker.state();
  };
  /** Advance the clock, firing the 1-minute alarm like a running browser does.
   * @param {number} minutes since start */
  const at = async (minutes) => {
    const target = start + minutes * MIN;
    while (clock.now + MIN <= target) {
      clock.now += MIN;
      await ext.refresh();
      await ext.tracker.checkpoint();
    }
    clock.now = target;
  };
  /** Advance the clock with no alarms (browser closed or machine asleep).
   * @param {number} minutes since start */
  const jump = (minutes) => {
    clock.now = start + minutes * MIN;
  };
  if (options.paired) {
    const res = await ext.tracker.pair(desktop.code);
    assert.deepEqual(res, { ok: true });
  }
  return { ...b, desktop, ext, clock, start, settle, at, jump };
}

/** Minutes per domain for today, from the popup view. @param {{ext:{tracker:{view():Promise<{top:{domain:string,ms:number}[]}>}}}} t */
async function minutes(t) {
  const view = await t.ext.tracker.view();
  return Object.fromEntries(view.top.map((s) => [s.domain, s.ms / MIN]));
}

test('tab switches and navigation create back-to-back sessions per domain', async () => {
  const t = await setup();
  t.open('https://github.com/org/repo?tab=x');
  await t.settle();
  await t.at(10);
  t.open('https://docs.expo.dev/versions/');
  await t.settle();
  await t.at(15);
  t.navigate('https://www.github.com/other');
  await t.settle();
  await t.at(18);
  assert.deepEqual(await minutes(t), { 'github.com': 13, 'docs.expo.dev': 5 });
  const data = await t.ext.tracker.exportData();
  assert.deepEqual(
    data.sessions.map((s) => [s.domain, s.endReason, s.durationMs / MIN]),
    [
      ['github.com', 'switch', 10],
      ['docs.expo.dev', 'switch', 5],
      ['github.com', 'open', 3],
    ],
  );
  const json = JSON.stringify(data);
  assert.ok(!json.includes('/org/repo') && !json.includes('versions'), 'only domains are kept');
});

test('window blur pauses and refocus resumes', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(5);
  t.focus(NONE);
  await t.settle();
  await t.at(30);
  t.focus(1);
  await t.settle();
  await t.at(32);
  assert.deepEqual(await minutes(t), { 'github.com': 7 });
});

test('idle pauses from when input stopped; lock pauses; active resumes', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(10);
  t.setIdle('idle'); // fires 2 minutes after the last input
  await t.settle();
  await t.at(20);
  t.setIdle('active');
  await t.settle();
  await t.at(25);
  t.setIdle('locked');
  await t.settle();
  await t.at(40);
  t.setIdle('active');
  await t.settle();
  await t.at(41);
  assert.deepEqual(await minutes(t), { 'github.com': 8 + 5 + 1 });
  const view = await t.ext.tracker.view();
  assert.equal(view.current.status, 'tracking');
});

test('private windows and incognito tabs are never tracked', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(5);
  t.env.windows.set(2, { id: 2, incognito: true });
  t.focus(2);
  await t.settle();
  await t.at(20);
  // A tab that reports incognito (e.g. a browser that ignores "not_allowed").
  t.focus(1);
  t.env.tabs.push({
    id: 99,
    windowId: 1,
    active: false,
    url: 'https://secret.example',
    incognito: true,
  });
  for (const tab of t.env.tabs) tab.active = tab.id === 99;
  t.api.tabs.onActivated.emit({ tabId: 99, windowId: 1 });
  await t.settle();
  await t.at(30);
  assert.deepEqual(await minutes(t), { 'github.com': 5 });
  const state = await t.ext.tracker.state();
  assert.ok(!JSON.stringify(state).includes('secret.example'));
});

test('non-web pages pause tracking', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  let minute = 0;
  for (const url of [
    'chrome://newtab/',
    'about:blank',
    'file:///Users/me/notes.txt',
    'chrome-extension://abc/popup.html',
    'moz-extension://abc/x',
    'view-source:https://github.com',
  ]) {
    minute += 5;
    await t.at(minute);
    t.navigate(url);
    await t.settle();
    const view = await t.ext.tracker.view();
    assert.equal(view.current.status, 'not-web', url);
  }
  await t.at(60);
  assert.deepEqual(await minutes(t), { 'github.com': 5 });
});

test('an open session splits at local midnight', async () => {
  const t = await setup({ start: '2026-11-26T23:50:00-08:00' });
  t.open('https://github.com');
  await t.settle();
  await t.at(15); // 00:05 next day: the 1-minute alarm fires
  t.api.alarms.onAlarm.emit({ name: 'checkpoint' });
  await t.settle();
  const data = await t.ext.tracker.exportData();
  const midnight = Date.parse('2026-11-27T00:00:00-08:00');
  assert.deepEqual(
    data.sessions.map((s) => [s.startMs - midnight, s.endMs - midnight, s.endReason]),
    [
      [-10 * MIN, 0, 'midnight'],
      [0, 5 * MIN, 'open'],
    ],
  );
  assert.deepEqual(await minutes(t), { 'github.com': 5 });
});

test('a closed or sleeping browser adds no time', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(1);
  await t.ext.tracker.checkpoint();
  t.jump(90); // no alarm for 89 minutes: the machine slept
  t.api.alarms.onAlarm.emit({ name: 'checkpoint' });
  await t.settle();
  await t.at(95);
  assert.deepEqual(await minutes(t), { 'github.com': 6 });

  await t.at(100);
  await t.ext.tracker.checkpoint();
  t.jump(102);
  t.api.runtime.onStartup.emit(); // browser quit at 100 and relaunched at 102
  await t.settle();
  await t.at(110);
  assert.deepEqual(await minutes(t), { 'github.com': 6 + 5 + 8 });
});

test('"Pause on this site for 1 hour" stops counting that site, then expires', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(10);
  assert.equal(await t.ext.handle({ type: 'pause-site', domain: 'github.com' }), true);
  await t.at(20);
  let view = await t.ext.tracker.view();
  assert.equal(view.current.status, 'paused');
  t.open('https://docs.expo.dev');
  await t.settle();
  await t.at(25);
  t.open('https://github.com/x');
  await t.settle();
  await t.at(80); // the pause expires at 70; the next alarm resumes counting
  view = await t.ext.tracker.view();
  assert.equal(view.current.status, 'tracking');
  assert.deepEqual(await minutes(t), { 'github.com': 10 + 10, 'docs.expo.dev': 5 });

  await t.ext.handle({ type: 'pause-site', domain: 'github.com' });
  await t.at(85);
  await t.ext.handle({ type: 'resume-site', domain: 'github.com' });
  await t.at(90);
  assert.deepEqual(await minutes(t), { 'github.com': 10 + 10 + 5, 'docs.expo.dev': 5 });
});

test('"Never track this site" drops its time, and the app\'s exclusions are honored', async () => {
  const t = await setup({ paired: true });
  t.desktop.running = false; // the app is closed while these sites are visited
  t.open('https://mail.google.com');
  await t.settle();
  await t.at(10);
  t.open('https://bank.example');
  await t.settle();
  await t.at(20);
  t.open('https://github.com');
  await t.settle();
  await t.at(30);
  assert.equal(
    await t.ext.handle({ type: 'never-track', domain: 'https://Mail.Google.com/x' }),
    true,
  );
  assert.equal(await t.ext.handle({ type: 'never-track', domain: 'not a site' }), false);
  t.desktop.excluded = ['bank.example'];
  t.desktop.running = true;
  await t.at(31);
  assert.equal(await t.ext.tracker.checkpoint(), 'ok');
  const sent = [...t.desktop.sessions.values()].map((s) => s.domain);
  assert.deepEqual(sent, ['github.com']);
  assert.deepEqual(await minutes(t), { 'github.com': 11 });
  const view = await t.ext.tracker.view();
  assert.deepEqual(view.excluded, ['mail.google.com']);
  assert.deepEqual(view.remoteExcluded, ['bank.example']);

  // Subdomains of an excluded site are excluded too; the site is not tracked while open.
  t.open('https://online.bank.example');
  await t.settle();
  await t.at(40);
  const after = await t.ext.tracker.view();
  assert.equal(after.current.status, 'excluded');
  assert.equal(after.current.excludedByApp, true);
  assert.deepEqual(await minutes(t), { 'github.com': 11 });

  await t.ext.handle({ type: 'allow-track', domain: 'mail.google.com' });
  assert.deepEqual((await t.ext.tracker.view()).excluded, []);
});

test('offline sessions queue, then flush once the app is back, without duplicates', async () => {
  const t = await setup({ paired: true });
  t.desktop.running = false;
  t.open('https://github.com');
  await t.settle();
  await t.at(10);
  t.open('https://docs.expo.dev');
  await t.settle();
  await t.at(15);
  assert.equal(await t.ext.tracker.checkpoint(), 'unreachable');
  assert.equal((await t.ext.tracker.view()).pending, 2);
  assert.equal(t.desktop.sessions.size, 0);

  t.desktop.running = true;
  const status = await t.ext.handle({ type: 'status' });
  assert.deepEqual(status, {
    status: { ok: true, version: '1.0.0', pairing: true },
    linked: true,
  });
  assert.equal(t.desktop.sessions.size, 2);
  assert.equal((await t.ext.tracker.view()).pending, 0);

  // Nothing changed: nothing is re-sent. The open session grows: it is re-sent with the same id.
  const posts = () => t.desktop.log.filter((l) => l === 'POST /v1/sites').length;
  const before = posts();
  await t.ext.tracker.checkpoint();
  assert.equal(posts(), before);
  await t.at(20);
  assert.equal(posts(), before + 5);
  assert.equal(t.desktop.sessions.size, 2);
  const expo = [...t.desktop.sessions.values()].find((s) => s.domain === 'docs.expo.dev');
  assert.equal(expo?.durationMs, 10 * MIN);
});

test('sessions older than 30 days are dropped from the queue', async () => {
  const t = await setup({ running: false, start: '2026-10-01T10:00:00-07:00' });
  t.open('https://github.com');
  await t.settle();
  await t.at(10);
  t.focus(NONE);
  await t.settle();
  t.jump(60 * 24 * 31);
  await t.ext.tracker.checkpoint();
  assert.equal((await t.ext.tracker.exportData()).sessions.length, 0);
});

test('pairing: bad codes are rejected, the right code links, a revoked token unlinks', async () => {
  const t = await setup();
  t.open('https://github.com');
  await t.settle();
  await t.at(5);
  assert.deepEqual(await t.ext.handle({ type: 'status' }), {
    status: { ok: true, version: '1.0.0', pairing: true },
    linked: false,
  });
  assert.equal(await t.ext.tracker.checkpoint(), 'unpaired');
  assert.equal(t.desktop.sessions.size, 0, 'nothing is sent before pairing');
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '12345' }), {
    ok: false,
    error: 'invalid',
  });
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '111111' }), {
    ok: false,
    error: 'rejected',
  });
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '482 913' }), { ok: true });
  assert.equal(t.desktop.sessions.size, 1, 'queued time is sent right after pairing');
  assert.equal((await t.ext.tracker.state()).token, 'token-1');

  t.desktop.revoked = true;
  assert.equal(await t.ext.tracker.checkpoint(), 'unauthorized');
  await t.at(10);
  const view = await t.ext.tracker.view();
  assert.equal(view.linked, false);

  t.desktop.running = false;
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '482913' }), {
    ok: false,
    error: 'unreachable',
  });
});

test('session ids are stable UUIDs, so re-sending after re-pairing replaces sessions', async () => {
  const id = sessionId('chrome', 'github.com', 1795799520000);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(id, sessionId('chrome', 'github.com', 1795799520000));
  assert.notEqual(id, sessionId('chrome', 'github.com', 1795799520001));
  assert.notEqual(id, sessionId('firefox', 'github.com', 1795799520000));

  const t = await setup({ paired: true });
  t.open('https://github.com');
  await t.settle();
  await t.at(10);
  t.open('https://docs.expo.dev');
  await t.settle();
  await t.at(12);
  await t.ext.tracker.checkpoint();
  const first = [...t.desktop.sessions.keys()].sort();
  await t.ext.handle({ type: 'unlink' });
  assert.equal(await t.ext.tracker.checkpoint(), 'unpaired');
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '482913' }), { ok: true });
  assert.deepEqual([...t.desktop.sessions.keys()].sort(), first);
});

test('the bridge splits large uploads into requests of at most 5,000 sessions', async () => {
  let requests = 0;
  const bridge = createBridge({
    fetch: /** @type {typeof fetch} */ (
      async () => {
        requests++;
        return new Response('{"accepted":1}', { status: 200 });
      }
    ),
  });
  const sessions = Array.from({ length: 12001 }, (_, i) => ({
    id: String(i),
    domain: 'a.example',
    startMs: i,
    endMs: i + 1,
    durationMs: 1,
    endReason: 'switch',
  }));
  const res = await bridge.sendSites('t', 'chrome', sessions);
  assert.equal(res.result, 'ok');
  assert.equal(res.sent.length, 12001);
  assert.equal(requests, 3);
  assert.deepEqual(
    await createBridge({
      fetch: /** @type {typeof fetch} */ (async () => new Response('{"app":"other"}')),
    }).status(),
    { ok: false },
  );
});

test('domains: hostname only, lowercase punycode, no www, http(s) only', () => {
  assert.equal(domainOf('https://WWW.GitHub.com:8443/a?b#c'), 'github.com');
  assert.equal(domainOf('http://bücher.de/'), 'xn--bcher-kva.de');
  assert.equal(domainOf('http://localhost:3000/'), 'localhost');
  assert.equal(domainOf('http://192.168.1.10/x'), '192.168.1.10');
  assert.equal(domainOf('http://[::1]/'), null);
  assert.equal(domainOf('https://example.com./'), 'example.com');
  assert.equal(domainOf('ftp://example.com/'), null);
  assert.equal(domainOf(undefined), null);
  assert.equal(normalizeDomain(' Example.COM '), 'example.com');
  assert.equal(normalizeDomain('nope nope'), null);
});

test('popup messages from other extensions are ignored', async () => {
  const t = await setup();
  /** @type {unknown[]} */
  const replies = [];
  const results = t.api.runtime.onMessage.emit(
    { type: 'view' },
    { id: 'someone-else' },
    (/** @type {unknown} */ r) => replies.push(r),
  );
  assert.deepEqual(results, [false]);
  await t.settle();
  assert.equal(replies.length, 0);
  const own = t.api.runtime.onMessage.emit(
    { type: 'export' },
    { id: 'ext-id' },
    (/** @type {unknown} */ r) => replies.push(r),
  );
  assert.deepEqual(own, [true]);
  await t.settle();
  assert.equal(replies.length, 1);
});

test('the welcome tab opens on first install only, not on updates', async () => {
  const welcome = `chrome-extension://ext-id/${WELCOME_PAGE}`;
  const t = await setup();
  t.api.runtime.onInstalled.emit({ reason: 'update', previousVersion: '0.9.0' });
  t.api.runtime.onInstalled.emit({ reason: 'chrome_update' });
  await t.settle();
  assert.deepEqual(t.env.created, [], 'updates open nothing');
  t.api.runtime.onInstalled.emit({ reason: 'install' });
  await t.settle();
  assert.deepEqual(t.env.created, [{ url: welcome }]);
  assert.ok(t.api.alarms.list.has('checkpoint'), 'install still sets the alarm');
  for (const file of ['welcome.html', 'welcome.css', 'welcome.js']) {
    assert.ok(existsSync(`${out}/${file}`), `${file} is in the build`);
  }
  const html = readFileSync(`${out}/welcome.html`, 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc="welcome\.js")/, 'no inline scripts');
  assert.doesNotMatch(html, /\b(?:src|href)="https?:/, 'no remote resources');
  assert.equal(APP_STORE_URL, 'https://apps.apple.com/app/id6841074668');
});

test('onboarding adds no permissions', () => {
  for (const target of /** @type {const} */ (['chrome', 'firefox', 'safari'])) {
    const m = /** @type {{permissions:string[]}} */ (manifest(target, '1.0.0'));
    assert.ok(!m.permissions.some((p) => !['tabs', 'idle', 'storage', 'alarms'].includes(p)));
    assert.equal(/** @type {Record<string, unknown>} */ (m).web_accessible_resources, undefined);
  }
});

test('welcome tab: browser name, or a neutral one when unsure; linked state from storage', () => {
  const ua = (/** @type {string} */ extra) =>
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36${extra}`;
  const brands = (/** @type {string[]} */ names) => ({
    brands: names.map((brand) => ({ brand, version: '142' })),
  });
  assert.equal(installedBrowserName('firefox', {}), 'Firefox');
  assert.equal(installedBrowserName('safari', {}), 'Safari');
  assert.equal(
    installedBrowserName('chrome', {
      userAgent: ua(''),
      userAgentData: brands(['Chromium', 'Google Chrome', 'Not_A Brand']),
    }),
    'Chrome',
  );
  assert.equal(installedBrowserName('chrome', { userAgent: ua(' Edg/142.0.0.0') }), 'Edge');
  assert.equal(
    installedBrowserName('chrome', { userAgent: ua(''), brave: {}, userAgentData: brands([]) }),
    'Brave',
  );
  assert.equal(installedBrowserName('chrome', { userAgent: ua(' OPR/120.0.0.0') }), 'Opera');
  // Arc, Vivaldi and other Chromium builds only say "Chromium": no guess.
  assert.equal(
    installedBrowserName('chrome', { userAgent: ua(''), userAgentData: brands(['Chromium']) }),
    null,
  );
  assert.equal(installedBrowserName('chrome', undefined), null);

  assert.equal(isLinked(undefined), false);
  assert.equal(isLinked({ token: null }), false);
  assert.equal(isLinked({ token: 'token-1' }), true);
});

test('the welcome page sees linking through stored state', async () => {
  const t = await setup();
  assert.equal(isLinked(t.env.store.state), false);
  assert.deepEqual(await t.ext.handle({ type: 'pair', code: '482913' }), { ok: true });
  assert.equal(isLinked(t.env.store.state), true);
  await t.ext.handle({ type: 'unlink' });
  assert.equal(isLinked(t.env.store.state), false);
});

test('popup states: checking, link first, just linked, linked, app closed', async () => {
  const site = { domain: 'github.com', status: 'tracking' };
  const notWeb = { domain: null, status: 'not-web' };
  const up = { ok: true };
  const down = { ok: false };

  const checking = popupState({ linked: false, current: site }, null, false);
  assert.equal(checking.badge, 'Not linked');
  assert.equal(checking.pairing, false);
  assert.equal(checking.standalone, false);
  assert.equal(checking.siteCard, true);

  // Not linked, app running: the pairing form leads, with the "counting already" card.
  const pair = popupState({ linked: false, current: site }, up, false);
  assert.deepEqual(
    [pair.pairing, pair.counting, pair.siteCard, pair.today, pair.standalone, pair.unlink],
    [true, true, false, false, false, false],
  );
  assert.equal(pair.badge, 'Not linked');
  assert.equal(popupState({ linked: false, current: notWeb }, up, false).counting, false);
  const paused = { domain: 'github.com', status: 'paused' };
  assert.equal(popupState({ linked: false, current: paused }, up, false).counting, false);

  // Right after linking: the one-time green note, then the site card and Today.
  const just = popupState({ linked: true, current: site }, up, true);
  assert.deepEqual(
    [just.justLinked, just.linkedNote, just.pairing, just.siteCard, just.today, just.badge],
    [true, false, false, true, true, 'Linked'],
  );
  assert.equal(just.badgeLinked, true);

  // Opened again later: no confirmation, the usual "Sending to the app" note.
  const linked = popupState({ linked: true, current: site }, up, false);
  assert.deepEqual([linked.justLinked, linked.linkedNote, linked.unlink], [false, true, true]);

  // App not running: standalone, as before.
  const closed = popupState({ linked: true, current: site }, down, false);
  assert.deepEqual(
    [closed.badge, closed.badgeLinked, closed.standalone, closed.downloadFooter, closed.siteCard],
    ['Linked · app closed', false, true, false, true],
  );
  assert.match(closed.standaloneText, /once the app opens/);
  const alone = popupState({ linked: false, current: site }, down, false);
  assert.deepEqual([alone.pairing, alone.standalone, alone.siteCard], [false, true, true]);
  assert.match(alone.standaloneText, /30 days/);
});
