import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// Imported by URL so the root type check leaves website/worker.js to website/jsconfig.json.
const { default: worker } = await import(new URL('../website/worker.js', import.meta.url).href);

// Checks website/worker.js routing: canonical host, real 404s, nothing passed through to time.md.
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
    return new Response('upstream', { status: 200 });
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
// Former time.md paths are plain 404s now; nothing is fetched from another origin.
for (const p of ['/appcast.xml', '/api/activate', '/myself-claim.html']) {
  r = await go('https://screentime.md' + p);
  assert.equal(r.status, 404, p);
}
assert.deepEqual(proxied, []);
r = await go('https://screentime.md/google51d51e96503b10f8.html');
assert.equal(r.status, 200);
// The mock above stands in for env.ASSETS; in production it only exists if wrangler.jsonc
// names the binding (without it every asset request threw and the site answered 500).
const wrangler = readFileSync(
  fileURLToPath(new URL('../website/wrangler.jsonc', import.meta.url).href),
  'utf8',
);
assert.match(
  wrangler,
  /"binding":\s*"ASSETS"/,
  'website/wrangler.jsonc must set assets.binding to "ASSETS"',
);

console.log('website worker: ok');
