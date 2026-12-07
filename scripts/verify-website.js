import assert from 'node:assert/strict';
// Imported by URL so the root type check leaves website/worker.js to website/jsconfig.json.
const { default: worker, isTimeMdLegacyPath } = await import(
  new URL('../website/worker.js', import.meta.url).href
);

// Checks website/worker.js routing: legacy time.md paths, canonical host, real 404s.
const assets = new Set(['/', '/privacy/', '/styles.css', '/robots.txt']);
const env = {
  ASSETS: {
    fetch: async (/** @type {Request} */ r) =>
      assets.has(new URL(r.url).pathname)
        ? new Response('asset', { status: 200 })
        : new Response('nf', { status: 404 }),
  },
};
/** @type {string[]} */
const proxied = [];
// defineProperty, not assignment: assigning globalThis.fetch would redefine fetch's type for the whole check.
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  writable: true,
  value: async (/** @type {Request} */ req) => {
    proxied.push(req.url);
    return new Response('time.md', { status: 200 });
  },
});
const go = (/** @type {string} */ u, method = 'GET') =>
  worker.fetch(new Request(u, { method }), env);
let r;
r = await go('https://screentime.md/');
assert.equal(r.status, 200);
r = await go('https://screentime.md/privacy/');
assert.equal(r.status, 200);
for (const u of [
  'http://screentime.md/privacy/?a=1',
  'https://www.screentime.md/privacy/?a=1',
  'http://www.screentime.md/privacy/?a=1',
]) {
  r = await go(u);
  assert.equal(r.status, 301, u);
  assert.equal(r.headers.get('location'), 'https://screentime.md/privacy/?a=1');
}
r = await go('https://screentime.md/index.md');
assert.equal(r.status, 404);
assert.equal(r.headers.get('x-robots-tag'), 'noindex');
assert.match(await r.text(), /noindex/);
r = await go('https://screentime.md/nope', 'HEAD');
assert.equal(r.status, 404);
for (const p of ['/appcast.xml', '/api/activate', '/api/verify-trial', '/myself-claim.html']) {
  for (const o of ['https://screentime.md', 'http://www.screentime.md']) {
    r = await go(o + p + '?x=1');
    assert.equal(r.status, 200, o + p);
  }
}
assert.deepEqual([...new Set(proxied)].sort(), [
  'https://timemd.app/api/activate?x=1',
  'https://timemd.app/api/verify-trial?x=1',
  'https://timemd.app/appcast.xml?x=1',
  'https://timemd.app/myself-claim.html?x=1',
]);
r = await go('https://screentime.md/google51d51e96503b10f8.html');
assert.equal(r.status, 200);
assert.equal(isTimeMdLegacyPath('/apix'), false);
console.log('website worker: ok');
