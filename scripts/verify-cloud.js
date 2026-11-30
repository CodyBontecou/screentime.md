import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  base32,
  cloudClient,
  cloudKeys,
  emptyIndex,
  fromBase32,
  fromUtf8,
  hmac,
  joinWithCode,
  newPairingCode,
  newSyncKey,
  openMeta,
  parseRecoveryKey,
  pathOwner,
  recoveryKey,
  removeOwn,
  runMirror,
  sealFile,
  sealPairing,
} from '../core/cloud.js';
import worker from '../cloud/worker.js';

/** End-to-end check of screentime.md Cloud: core/cloud.js against the real cloud/worker.js,
 * with node:sqlite standing in for D1 and a Map for R2. */

const subtle = webcrypto.subtle;
/** @type {import('../core/cloud.js').CloudCrypto} */
const c = {
  sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
  random: (n) => new Uint8Array(randomBytes(n)),
  async seal(key, nonce, plain, aad) {
    const k = await subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
    return new Uint8Array(
      await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, k, plain),
    );
  },
  async open(key, nonce, sealed, aad) {
    const k = await subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(
      await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, k, sealed),
    );
  },
  encode: (t) => new TextEncoder().encode(t),
  decode: (b) => new TextDecoder().decode(b),
};

// Encoding and HMAC.
for (const n of [0, 1, 5, 10, 32, 34]) {
  const b = c.random(n);
  assert.deepEqual(fromBase32(base32(b)), b, `base32 round trip of ${n} bytes`);
}
assert.deepEqual(fromBase32('o1-il'), fromBase32('0111'), 'Typed O/I/L read as 0/1/1');
assert.equal(fromBase32('U'), null, 'U is not Crockford base32');
for (const keyLength of [16, 64, 100]) {
  const key = c.random(keyLength);
  const data = c.random(77);
  assert.equal(
    Buffer.from(await hmac(c, key, data)).toString('hex'),
    createHmac('sha256', key).update(data).digest('hex'),
    `HMAC matches node with a ${keyLength}-byte key`,
  );
}

for (const text of ['', 'abc', 'Café ☕ 𝄞 日本', '\u0000\u007f\u0080\u07ff\u0800\uffff'])
  assert.equal(fromUtf8(c.encode(text)), text, `UTF-8 round trip of ${JSON.stringify(text)}`);
// Decoded text is always authenticated UTF-8 a device wrote; invalid bytes only must not throw.
for (const bad of [[0xff], [0xc0, 0x80], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xe2, 0x82]])
  assert.match(fromUtf8(Uint8Array.from(bad)), /^\ufffd+$/, `Invalid UTF-8 ${bad} is replaced`);

// Keys, recovery key and pairing.
const syncKey = newSyncKey(c);
const keys = await cloudKeys(c, syncKey);
assert.match(keys.group, /^[0-9a-z]{26}$/);
assert.match(keys.token, /^[0-9a-z]{52}$/);
assert.deepEqual(await cloudKeys(c, syncKey), keys, 'Keys are deterministic');
const recovery = await recoveryKey(c, syncKey);
assert.match(recovery, /^([0-9A-Z]{5}-){10}[0-9A-Z]{5}$/);
assert.deepEqual(await parseRecoveryKey(c, recovery.toLowerCase()), syncKey);
const typo = recovery.slice(0, 3) + (recovery[3] === 'A' ? 'B' : 'A') + recovery.slice(4);
assert.equal(await parseRecoveryKey(c, typo), null, 'A typo fails the checksum');
assert.equal(pathOwner('devices/mac-1/2026-11-26.json'), 'mac-1');
assert.equal(pathOwner('settings/phone-2.json'), 'phone-2');
assert.equal(pathOwner('devices/../x.json'), null);
assert.equal(pathOwner('notes/today.md'), null);

// The server cannot relabel a file as another path.
const a = await sealFile(c, keys, 'devices/mac-1/2026-11-26.json', '{}');
const b = await sealFile(c, keys, 'devices/phone-2/2026-11-26.json', '{}');
assert.equal(await openMeta(c, keys, a.hid, a.meta), 'devices/mac-1/2026-11-26.json');
assert.equal(await openMeta(c, keys, b.hid, a.meta), null, 'Meta is bound to its name');
const other = await cloudKeys(c, newSyncKey(c));
assert.equal(await openMeta(c, other, a.hid, a.meta), null, 'Another group cannot read it');

// The worker, with D1 and R2 stand-ins.
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../cloud/schema.sql', import.meta.url), 'utf8'));
/** @param {string} sql @param {unknown[]} values @returns {any} */
const statement = (sql, values = []) => ({
  bind: (/** @type {unknown[]} */ ...v) => statement(sql, v),
  first: async () => sqlite.prepare(sql).get(.../** @type {any[]} */ (values)) ?? null,
  all: async () => ({ results: sqlite.prepare(sql).all(.../** @type {any[]} */ (values)) }),
  run: async () => sqlite.prepare(sql).run(.../** @type {any[]} */ (values)),
  sql,
  values,
});
/** @type {Map<string,ArrayBuffer>} */
const blobs = new Map();
const env = {
  DB: {
    prepare: (/** @type {string} */ sql) => statement(sql),
    async batch(/** @type {any[]} */ list) {
      sqlite.exec('begin');
      try {
        const out = list.map((s) => ({ results: sqlite.prepare(s.sql).all(...s.values) }));
        sqlite.exec('commit');
        return out;
      } catch (error) {
        sqlite.exec('rollback');
        throw error;
      }
    },
  },
  BLOBS: {
    put: async (/** @type {string} */ k, /** @type {ArrayBuffer} */ v) => void blobs.set(k, v),
    get: async (/** @type {string} */ k) => {
      const v = blobs.get(k);
      return v ? { arrayBuffer: async () => v } : null;
    },
    delete: async (/** @type {string|string[]} */ k) => {
      for (const x of Array.isArray(k) ? k : [k]) blobs.delete(x);
    },
  },
};
const base = 'https://sync.test';
/** @type {import('../core/cloud.js').FetchLike} */
const fetch = async (url, init) => {
  const res = await worker.fetch(
    new Request(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
    /** @type {any} */ (env),
  );
  return res;
};

/** A device's mirror folder in memory. @param {string} id */
function device(id) {
  /** @type {Map<string,string>} */
  const files = new Map();
  return {
    id,
    files,
    index: emptyIndex(),
    /** @type {import('../core/cloud.js').MirrorFolder} */
    folder: {
      own: async () =>
        [...files].filter(([p]) => pathOwner(p) === id).map(([path, text]) => ({ path, text })),
      write: async (p, t) => void files.set(p, t),
      remove: async (p) => void files.delete(p),
    },
  };
}
/** @param {ReturnType<typeof device>} d @param {import('../core/cloud.js').CloudKeys} k */
async function pass(d, k) {
  const out = await runMirror({
    crypto: c,
    keys: k,
    cloud: cloudClient(fetch, base, k).files,
    folder: d.folder,
    ownId: d.id,
    index: d.index,
  });
  d.index = out.index;
  return out.result;
}

const mac = device('mac-1');
const phone = device('phone-2');
const macDay = JSON.stringify({ device: 'mac-1', minutes: 42 });
mac.files.set('devices/mac-1/2026-11-26.json', macDay);
mac.files.set('settings/mac-1.json', '{"aliases":{}}');

const client = cloudClient(fetch, base, keys);
await assert.rejects(client.files.list(0), /no longer in the sync group/, 'Unknown group is 401');
await client.join();
await client.join();
await assert.rejects(
  cloudClient(fetch, base, { ...keys, token: other.token }).join(),
  /Taken|409/,
  'A group id cannot be taken over with another token',
);
assert.deepEqual(await pass(mac, keys), { pushed: 2, pulled: 0, removed: 0, failed: 0 });
assert.deepEqual(await pass(mac, keys), { pushed: 0, pulled: 0, removed: 0, failed: 0 });

// The phone joins with a one-time code from the Mac.
const code = newPairingCode(c);
assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
await client.offer(await sealPairing(c, code, syncKey));
const joined = await joinWithCode(c, fetch, base, code.toLowerCase().replace(/-/g, ' '));
assert.deepEqual(joined, syncKey, 'The code carries the sync key');
await assert.rejects(joinWithCode(c, fetch, base, code), /expired or was already used/);
const phoneKeys = await cloudKeys(c, joined);

phone.files.set('devices/phone-2/2026-11-26.json', '{"device":"phone-2"}');
assert.deepEqual(await pass(phone, phoneKeys), { pushed: 1, pulled: 2, removed: 0, failed: 0 });
assert.equal(phone.files.get('devices/mac-1/2026-11-26.json'), macDay, 'Phone has the Mac day');
assert.deepEqual(await pass(mac, keys), { pushed: 0, pulled: 1, removed: 0, failed: 0 });
assert.equal(mac.files.size, 3);

// An update moves; a device never takes another's copy of its own file.
const later = JSON.stringify({ device: 'mac-1', minutes: 50 });
mac.files.set('devices/mac-1/2026-11-26.json', later);
assert.equal((await pass(mac, keys)).pushed, 1);
assert.equal((await pass(phone, phoneKeys)).pulled, 1);
assert.equal(phone.files.get('devices/mac-1/2026-11-26.json'), later);
phone.files.set('devices/mac-1/2026-11-26.json', 'tampered locally');
assert.equal((await pass(phone, phoneKeys)).pushed, 0, "The phone never uploads the Mac's file");

// Only sealed bytes reach the server.
for (const [, blob] of blobs) assert.ok(!Buffer.from(blob).toString('latin1').includes('mac-1'));
const rows = sqlite.prepare('select * from files').all();
assert.ok(!JSON.stringify(rows).includes('mac-1'), 'No device id in the index');
assert.ok(!JSON.stringify(rows).includes('2026-11-26'), 'No date in the index');

// Removing its files leaves tombstones; the other device drops its copies.
mac.index = await removeOwn(c, keys, client.files, mac.index);
assert.deepEqual(await pass(phone, phoneKeys), { pushed: 0, pulled: 0, removed: 2, failed: 0 });
assert.deepEqual([...phone.files.keys()], ['devices/phone-2/2026-11-26.json']);

// Deleting the group removes everything it stored.
await client.destroy();
assert.equal(blobs.size, 0);
assert.equal(sqlite.prepare('select count(*) as n from files').get()?.n, 0);
await assert.rejects(client.files.list(0), /no longer in the sync group/);

console.log('cloud sync verified');
