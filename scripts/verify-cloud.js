import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomBytes, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  CloudError,
  base32,
  cloudClient,
  cloudKeys,
  cloudName,
  emptyIndex,
  fromBase32,
  fromUtf8,
  groupGone,
  hmac,
  joinWithCode,
  newPairingCode,
  newSyncKey,
  openMeta,
  parseRecoveryKey,
  pathOwner,
  recoveryKey,
  refused,
  removeDeviceDays,
  removeOwn,
  renewing,
  rotatedMirror,
  runMirror,
  sealFile,
  sealPairing,
} from '../core/cloud.js';
import { productIds } from '../core/plans.js';
import worker from '../cloud/worker.js';
import { schemaColumns, wranglerColumns } from './check-cloud-schema.js';

/** End-to-end check of screentime.md Cloud: core/cloud.js against the real cloud/worker.js,
 * with node:sqlite standing in for D1 and a Map for R2. */

/** @type {any} */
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
sqlite.exec(
  readFileSync(fileURLToPath(new URL('../cloud/schema.sql', import.meta.url).href), 'utf8'),
);
/** @param {string} sql @param {unknown[]} values @returns {any} */
const statement = (sql, values = []) => ({
  bind: (/** @type {unknown[]} */ ...v) => {
    // D1 allows at most 100 bound values per statement.
    if (v.length > 100) throw new Error('too many SQL variables');
    return statement(sql, v);
  },
  first: async () => sqlite.prepare(sql).get(.../** @type {any[]} */ (values)) ?? null,
  all: async () => ({ results: sqlite.prepare(sql).all(.../** @type {any[]} */ (values)) }),
  run: async () => sqlite.prepare(sql).run(.../** @type {any[]} */ (values)),
  sql,
  values,
});
// The deploy's schema check (scripts/check-cloud-schema.js) reads the same columns D1 has.
const schemaSql = readFileSync(
  fileURLToPath(new URL('../cloud/schema.sql', import.meta.url).href),
  'utf8',
);
const expectedColumns = schemaColumns(schemaSql);
assert.deepEqual(Object.keys(expectedColumns), ['groups', 'files', 'pairings', 'moved']);
assert.ok(
  expectedColumns.groups?.includes('paid_until') && expectedColumns.groups.includes('purchase'),
);
for (const [table, columns] of Object.entries(expectedColumns)) {
  const rows = sqlite.prepare(`pragma table_info(${table})`).all();
  // As `wrangler d1 execute --json` prints them.
  assert.deepEqual(wranglerColumns([{ results: rows, success: true }]), columns, table);
}
assert.deepEqual(wranglerColumns([{ results: [{ name: 'id' }] }]), ['id']);
assert.deepEqual(wranglerColumns({ error: 'x' }), []);

/** @type {Map<string,ArrayBuffer>} */
const blobs = new Map();
/** @type {Record<string,any>} */
const env = {
  // Test proofs (`{store:'dev'}`) are accepted only where this is set: local test servers.
  ALLOW_DEV_PROOF: '1',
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

const dev = /** @type {const} */ ({ store: 'dev' });
const client = cloudClient(fetch, base, keys);
await assert.rejects(client.files.list(0), /no longer in the sync group/, 'Unknown group is 401');
await assert.rejects(client.join(), /part of Pro/, 'Starting a group takes a purchase');
await client.join(dev);
await client.join();
await assert.rejects(
  cloudClient(fetch, base, { ...keys, token: other.token }).join(dev),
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

// Another device deletes the Mac's day files (Devices › Delete files); its settings file stays,
// a new device never gets the days, and the Mac doesn't upload them again unchanged.
phone.index = await removeDeviceDays(c, phoneKeys, client.files, phone.index, 'mac-1');
phone.files.delete('devices/mac-1/2026-11-26.json');
assert.deepEqual(Object.keys(phone.index.pulled), ['settings/mac-1.json']);
const ipad = device('ipad-3');
await pass(ipad, keys);
assert.deepEqual([...ipad.files.keys()].sort(), [
  'devices/phone-2/2026-11-26.json',
  'settings/mac-1.json',
]);
assert.equal((await pass(mac, keys)).pushed, 0);

// Removing its files leaves tombstones; the other device drops its copies.
mac.index = await removeOwn(c, keys, client.files, mac.index);
assert.deepEqual(await pass(phone, phoneKeys), { pushed: 0, pulled: 0, removed: 1, failed: 0 });
assert.deepEqual([...phone.files.keys()], ['devices/phone-2/2026-11-26.json']);

// Deleting the group removes everything it stored.
await client.destroy();
assert.equal(blobs.size, 0);
assert.equal(sqlite.prepare('select count(*) as n from files').get()?.n, 0);
await assert.rejects(client.files.list(0), /no longer in the sync group/);

// Key rotation --------------------------------------------------------------------------------
// Three devices share a group; the old phone stops cloud sync but someone kept its key (or the
// recovery key). The Mac changes the key, the iPad joins again with a code from the Mac. Nothing
// uploaded afterwards is readable with the old key, and the old group is gone from the server.
{
  const oldKey = newSyncKey(c);
  const oldKeys = await cloudKeys(c, oldKey);
  const oldClient = cloudClient(fetch, base, oldKeys);
  await oldClient.join(dev);
  const rMac = device('mac-1');
  const rPad = device('ipad-3');
  const rGone = device('phone-2');
  rMac.files.set('devices/mac-1/2026-12-01.json', '{"before":1}');
  rPad.files.set('devices/ipad-3/2026-12-01.json', '{"before":2}');
  rGone.files.set('devices/phone-2/2026-12-01.json', '{"before":3}');
  for (const d of [rMac, rPad, rGone, rMac, rPad]) await pass(d, oldKeys);
  assert.equal(rMac.files.size, 3, 'Everyone synced under the old key');
  await oldClient.offer(await sealPairing(c, newPairingCode(c), oldKey));
  // The phone leaves; whoever copied its key keeps it.
  rGone.index = await removeOwn(c, oldKeys, oldClient.files, rGone.index);
  const stolen = await recoveryKey(c, oldKey);
  const groupsBefore = sqlite.prepare('select count(*) as n from groups').get()?.n;

  // The Mac changes the key. Deleting the old blobs breaks off, but the old key is refused
  // already; the new group exists and the purge deletes what is left.
  const newKey = newSyncKey(c);
  const newKeys = await cloudKeys(c, newKey);
  const r2Delete = env.BLOBS.delete;
  env.BLOBS.delete = async () => {
    throw new Error('R2 is down');
  };
  await oldClient.rotate(newKeys);
  env.BLOBS.delete = r2Delete;
  assert.ok(sqlite.prepare('select 1 from groups where id = ?').get(newKeys.group));
  assert.ok(sqlite.prepare('select 1 from groups where id = ?').get(oldKeys.group), 'Cut off');
  await assert.rejects(oldClient.files.list(0), /key was changed/, 'Old key refused at once');
  // The answer was lost: the client sends the same new key again with the old one, which is
  // refused (410), and carries on with the new group instead.
  await oldClient.rotate(newKeys);
  await cloudClient(fetch, base, newKeys).files.list(0);
  await worker.scheduled({ scheduledTime: Date.now() }, /** @type {any} */ (env));
  assert.equal(
    sqlite.prepare('select count(*) as n from groups').get()?.n,
    groupsBefore,
    'The new group replaces the old one',
  );
  assert.equal(
    sqlite.prepare('select count(*) as n from files where group_id = ?').get(oldKeys.group)?.n,
    0,
    "The old group's files are gone",
  );
  assert.equal(
    sqlite.prepare('select count(*) as n from pairings where group_id = ?').get(oldKeys.group)?.n,
    0,
    "The old group's pairings are gone",
  );
  assert.ok(
    ![...blobs.keys()].some((k) => k.startsWith(`${oldKeys.group}/`)),
    "The old group's blobs are gone",
  );
  // Sending it again (an answer that got lost) finishes without harm.
  await oldClient.rotate(newKeys);
  for (const status of [400, 401, 409, 410]) assert.ok(refused(new CloudError(status, '')));
  for (const status of [408, 429, 500, 503]) assert.ok(!refused(new CloudError(status, '')));
  assert.ok(!refused(new TypeError('Network request failed')), 'A lost connection is retried');
  await assert.rejects(
    oldClient.rotate(await cloudKeys(c, newSyncKey(c))),
    (e) => groupGone(e) && /key was changed/.test(String(e)),
    'Rotating from the old key again fails',
  );

  const reset = rotatedMirror(rMac.index);
  for (const p of reset.drop) await rMac.folder.remove(p);
  rMac.index = reset.index;
  assert.deepEqual([...rMac.files.keys()], ['devices/mac-1/2026-12-01.json'], 'Only own files');
  rMac.files.set('devices/mac-1/2026-12-02.json', '{"after":1}');
  assert.equal((await pass(rMac, newKeys)).pushed, 2, 'The Mac uploads again under the new key');

  // The iPad, offline during the change, learns it on its next pass and joins with a new code.
  await assert.rejects(pass(rPad, oldKeys), /key was changed on another device/);
  const padCode = newPairingCode(c);
  const newClient = cloudClient(fetch, base, newKeys);
  await newClient.offer(await sealPairing(c, padCode, newKey));
  const padKey = await joinWithCode(c, fetch, base, padCode);
  await cloudClient(fetch, base, await cloudKeys(c, padKey)).join(null);
  rPad.index = emptyIndex();
  for (const p of [...rPad.files.keys()]) if (pathOwner(p) !== 'ipad-3') rPad.files.delete(p);
  rPad.files.set('devices/ipad-3/2026-12-02.json', '{"after":2}');
  assert.deepEqual(await pass(rPad, newKeys), { pushed: 2, pulled: 2, removed: 0, failed: 0 });
  assert.equal((await pass(rMac, newKeys)).pulled, 2);

  // Whoever kept the old key or recovery key reads nothing uploaded after the change.
  const keptKeys = await cloudKeys(
    c,
    /** @type {Uint8Array} */ (await parseRecoveryKey(c, stolen)),
  );
  assert.deepEqual(keptKeys, oldKeys);
  const kept = cloudClient(fetch, base, keptKeys);
  await assert.rejects(kept.files.list(0), /key was changed/, 'The old key lists nothing');
  await assert.rejects(kept.files.get(newKeys.group), /key was changed/);
  await assert.rejects(kept.offer({ id: newKeys.group, blob: 'X' }), /key was changed/);
  await assert.rejects(kept.join(dev), /key was changed/, 'The old group cannot be started again');
  await assert.rejects(pass(rGone, oldKeys), /key was changed/);
  const after = newClient.files;
  const listing = await after.list(0);
  assert.equal(listing.files.length, 4);
  for (const f of listing.files) {
    assert.equal(await openMeta(c, keptKeys, f.hid, f.meta), null, 'Old key: no path');
    const body = await after.get(f.hid);
    await assert.rejects(
      c.open(keptKeys.data, body.subarray(1, 13), body.subarray(13), c.encode(`data:${f.hid}`)),
      'Old key: no file text',
    );
    assert.ok(await openMeta(c, newKeys, f.hid, f.meta), 'New key reads it');
  }
  // Old-key names don't point at the new files either.
  for (const p of ['devices/mac-1/2026-12-02.json', 'devices/ipad-3/2026-12-02.json'])
    assert.equal(blobs.get(`${newKeys.group}/${await cloudName(c, keptKeys, p)}`), undefined);
  // The pending pairing of the old group was deleted with it; a guessed new id gives nothing.
  assert.ok(!sqlite.prepare('select 1 from pairings where group_id = ?').get(oldKeys.group));

  // Leaving with the old key works (nothing left to delete); a moved id can't be taken.
  assert.ok(groupGone(await kept.files.remove(newKeys.group).catch((e) => e)));
  const another = await cloudKeys(c, newSyncKey(c));
  await cloudClient(fetch, base, another).join(dev);
  await assert.rejects(
    cloudClient(fetch, base, another).rotate({ ...another, group: oldKeys.group }),
    /Taken/,
  );
  await cloudClient(fetch, base, another).destroy();
  await newClient.destroy();
}

// Purchases -----------------------------------------------------------------------------------
// The real store checks (cloud/stores.js) against stand-ins for the App Store Server API and the
// Play Developer API, with keys made here.

/** @param {string|Uint8Array} v */
const b64url = (v) => Buffer.from(v).toString('base64url');
/** An unsigned JWS like the ones the stores return. @param {object} payload */
const jws = (payload) => `${b64url('{"alg":"ES256"}')}.${b64url(JSON.stringify(payload))}.sig`;
/** @param {string} token */
const jwtParts = (token) => {
  const [h, p, sig] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(String(h), 'base64url').toString()),
    payload: JSON.parse(Buffer.from(String(p), 'base64url').toString()),
    input: `${h}.${p}`,
    sig: Buffer.from(String(sig), 'base64url'),
  };
};

const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const now = Date.now();
const day = 86400000;
/** Transactions the App Store stand-in knows, by id; `sandbox` ones only in the sandbox. */
/** @type {Record<string,{tx:Record<string,unknown>,sandbox?:boolean,renewals?:Record<string,unknown>[],status?:number}>} */
const appleTx = {
  1000: { tx: { productId: productIds.lifetime, originalTransactionId: '1000' } },
  2000: {
    tx: { productId: productIds.yearly, originalTransactionId: '2000', expiresDate: now - day },
    renewals: [{ productId: productIds.yearly, expiresDate: now + 300 * day }],
  },
  3000: {
    tx: { productId: productIds.weekly, originalTransactionId: '3000', expiresDate: now - day },
    renewals: [{ productId: productIds.weekly, expiresDate: now - 2 * day }],
  },
  // Sandbox (TestFlight, App Review): counts for 7 days from the purchase.
  4000: {
    tx: { productId: productIds.lifetime, originalTransactionId: '4000', purchaseDate: now - day },
    sandbox: true,
  },
  4100: {
    tx: {
      productId: productIds.lifetime,
      originalTransactionId: '4100',
      originalPurchaseDate: now - 8 * day,
    },
    sandbox: true,
  },
  5000: {
    tx: { productId: productIds.lifetime, originalTransactionId: '5000', revocationDate: now },
  },
  6000: { tx: { productId: 'com.other.app.pro', originalTransactionId: '6000' } },
  // Before the app is on the App Store, production answers 401 and the sandbox has the purchase.
  8000: {
    tx: { productId: productIds.lifetime, originalTransactionId: '8000', purchaseDate: now },
    sandbox: true,
  },
};
/** @type {Record<string,{kind:'sub'|'product',body:Record<string,unknown>}>} */
const playTokens = {
  'token-sub-active-1': {
    kind: 'sub',
    body: {
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      latestOrderId: 'GPA.1111-2222-3333-44444..3',
      lineItems: [
        { productId: productIds.yearly, expiryTime: new Date(now + 100 * day).toISOString() },
      ],
    },
  },
  'token-sub-expired-1': {
    kind: 'sub',
    body: {
      subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED',
      latestOrderId: 'GPA.5555-6666-7777-88888',
      lineItems: [{ productId: productIds.yearly, expiryTime: new Date(now - day).toISOString() }],
    },
  },
  'token-lifetime-1': {
    kind: 'product',
    body: { purchaseState: 0, orderId: 'GPA.9999-0000-1111-22222' },
  },
  // License testers' purchases: free, so they count for 7 days from the purchase.
  'token-lifetime-test-1': {
    kind: 'product',
    body: {
      purchaseState: 0,
      purchaseType: 0,
      purchaseTimeMillis: String(now - day),
      orderId: 'GPA.3333-0000-1111-22222',
    },
  },
  'token-sub-test-1': {
    kind: 'sub',
    body: {
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      latestOrderId: 'GPA.4444-2222-3333-44444',
      startTime: new Date(now - 2 * day).toISOString(),
      testPurchase: {},
      lineItems: [
        { productId: productIds.yearly, expiryTime: new Date(now + 100 * day).toISOString() },
      ],
    },
  },
  'token-sub-test-old-1': {
    kind: 'sub',
    body: {
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      latestOrderId: 'GPA.5555-2222-3333-44444',
      startTime: new Date(now - 10 * day).toISOString(),
      testPurchase: {},
      lineItems: [
        { productId: productIds.yearly, expiryTime: new Date(now + 100 * day).toISOString() },
      ],
    },
  },
};
/** @type {string[]} */
const storeCalls = [];
/** @param {unknown} body @param {number} [status] */
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

env.storeFetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
  storeCalls.push(url);
  const auth = String(new Headers(init.headers).get('authorization') ?? '').replace('Bearer ', '');
  const u = new URL(url);
  if (u.hostname.startsWith('api.storekit')) {
    // The request is signed with the In-App Purchase key, for this app.
    const t = jwtParts(auth);
    assert.equal(t.header.alg, 'ES256');
    assert.equal(t.header.kid, 'KEYID12345');
    assert.equal(t.payload.iss, 'issuer-uuid');
    assert.equal(t.payload.aud, 'appstoreconnect-v1');
    assert.equal(t.payload.bid, 'tech.isolated.screentime');
    const verifier = await subtle.importKey(
      'spki',
      apple.publicKey.export({ type: 'spki', format: 'der' }),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    assert.ok(
      await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verifier,
        t.sig,
        Buffer.from(t.input),
      ),
      'The App Store request is signed with the key',
    );
    const sandbox = u.hostname.includes('sandbox');
    if (!sandbox && u.pathname.endsWith('/8000')) return reply({}, 401);
    const m = /^\/inApps\/v1\/(transactions|subscriptions)\/(\d+)$/.exec(u.pathname);
    const known = m ? appleTx[Number(m[2])] : undefined;
    if (!m || !known || !!known.sandbox !== sandbox) return reply({ errorCode: 4040010 }, 404);
    const tx = {
      bundleId: 'tech.isolated.screentime',
      environment: sandbox ? 'Sandbox' : 'Production',
      ...known.tx,
    };
    if (m[1] === 'transactions') return reply({ signedTransactionInfo: jws(tx) });
    return reply({
      data: [
        {
          lastTransactions: (known.renewals ?? []).map((r) => ({
            status: known.status ?? 1,
            signedTransactionInfo: jws({ ...tx, ...r }),
          })),
        },
      ],
    });
  }
  if (u.hostname === 'oauth2.googleapis.com') {
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const t = jwtParts(String(form.get('assertion')));
    assert.equal(t.payload.iss, 'play@screentime-qa.iam.gserviceaccount.com');
    assert.equal(t.payload.scope, 'https://www.googleapis.com/auth/androidpublisher');
    const verifier = await subtle.importKey(
      'spki',
      google.publicKey.export({ type: 'spki', format: 'der' }),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    assert.ok(
      await subtle.verify('RSASSA-PKCS1-v1_5', verifier, t.sig, Buffer.from(t.input)),
      'The Google sign-in assertion is signed with the service account key',
    );
    return reply({ access_token: 'play-access', expires_in: 3600 });
  }
  if (u.hostname === 'androidpublisher.googleapis.com') {
    assert.equal(auth, 'play-access');
    const m =
      /\/applications\/tech\.isolated\.screentime\/purchases\/(?:subscriptionsv2|products\/[\w.]+)\/tokens\/([\w.-]+)$/.exec(
        u.pathname,
      );
    const known = m ? playTokens[String(m[1])] : undefined;
    if (!known || (known.kind === 'sub') !== u.pathname.includes('subscriptionsv2'))
      return reply({ error: { code: 400 } }, 400);
    return reply(known.body);
  }
  throw new Error(`Unexpected store call ${url}`);
};

/** A fresh group's client. */
async function freshGroup() {
  return cloudClient(fetch, base, await cloudKeys(c, newSyncKey(c)));
}
/** @param {string} id */
const applePurchase = (id) => ({ store: /** @type {const} */ ('apple'), transactionId: id });
/** Start a group with this proof; the raw response and the group id. @param {unknown} proof */
async function startGroup(proof) {
  const k = await cloudKeys(c, newSyncKey(c));
  const res = await worker.fetch(
    new Request(`${base}/v1/groups`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ group: k.group, token: k.token, proof }),
    }),
    /** @type {any} */ (env),
  );
  return { res, group: k.group, keys: k };
}
/** @param {string} group @returns {number|null} */
const paidUntilOf = (group) =>
  /** @type {any} */ (sqlite.prepare('select paid_until from groups where id = ?').get(group))
    ?.paid_until;

// Without the server's secrets a real purchase can't be checked.
await assert.rejects((await freshGroup()).join(applePurchase('1000')), /not set up/);
env.APPLE_ISSUER_ID = 'issuer-uuid';
env.APPLE_KEY_ID = 'KEYID12345';
// As `wrangler secret put` stores a pasted .p8 file.
env.APPLE_PRIVATE_KEY = String(apple.privateKey.export({ type: 'pkcs8', format: 'pem' }));
env.GOOGLE_SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account',
  client_email: 'play@screentime-qa.iam.gserviceaccount.com',
  private_key: google.privateKey.export({ type: 'pkcs8', format: 'pem' }),
});
await assert.rejects(
  (await freshGroup()).join(applePurchase('1000')),
  /not set up/,
  'Needs PURCHASE_SECRET',
);
env.PURCHASE_SECRET = 'test-secret-for-purchase-hashes';
delete env.ALLOW_DEV_PROOF;
await assert.rejects(
  (await freshGroup()).join(dev),
  /part of Pro/,
  'Test proofs only on test servers',
);
await assert.rejects(
  (await freshGroup()).join(/** @type {any} */ ({ store: 'apple', transactionId: '12; drop' })),
  /part of Pro/,
);

// Apple: lifetime, a renewed subscription (an old transaction id still finds the renewal), a
// sandbox purchase; not an ended subscription, a refund or another app's purchase.
await (await freshGroup()).join(applePurchase('1000'));
const yearly = await freshGroup();
await yearly.join(applePurchase('2000'));
const sandboxGroup = await startGroup(applePurchase('4000'));
assert.equal(sandboxGroup.res.status, 201);
assert.ok(
  storeCalls.some((u) => u.includes('sandbox') && u.endsWith('/4000')),
  'Sandbox fallback',
);
assert.equal(
  paidUntilOf(sandboxGroup.group),
  now + 6 * day,
  'A sandbox lifetime counts for 7 days from its purchase, not forever',
);
assert.equal(sandboxGroup.res.headers.get('x-store-warning'), null);
await assert.rejects(
  (await freshGroup()).join(applePurchase('4100')),
  /Test purchases count for 7 days/,
  'A sandbox purchase older than 7 days does not count',
);
// Production's 401 falls back to the sandbox, but is reported (the deploy smoke test reads it).
const fallback = await startGroup(applePurchase('8000'));
assert.equal(fallback.res.status, 201);
assert.equal(fallback.res.headers.get('x-store-warning'), 'apple-production-401');
assert.equal(paidUntilOf(fallback.group), now + 7 * day, 'Capped after the fallback too');
const bogus = await startGroup(applePurchase('98765432101'));
assert.equal(bogus.res.status, 402, 'An unknown transaction is 402 (the smoke test sends one)');
assert.equal(bogus.res.headers.get('x-store-warning'), null);
// A test server can let sandbox purchases count in full.
env.ALLOW_SANDBOX = '1';
const allowed = await startGroup(applePurchase('4100'));
assert.equal(allowed.res.status, 201);
assert.equal(
  paidUntilOf(allowed.group),
  null,
  'With ALLOW_SANDBOX, a sandbox lifetime is lifetime',
);
delete env.ALLOW_SANDBOX;
await assert.rejects((await freshGroup()).join(applePurchase('3000')), /subscription has ended/);
await assert.rejects((await freshGroup()).join(applePurchase('5000')), /refunded/);
await assert.rejects((await freshGroup()).join(applePurchase('6000')), /not screentime\.md Pro/);
await assert.rejects((await freshGroup()).join(applePurchase('7777')), /does not know/);

// Google: an active subscription and a lifetime purchase; not an expired one.
/** @param {string} token @param {string} productId */
const play = (token, productId) => ({
  store: /** @type {const} */ ('google'),
  productId,
  purchaseToken: token,
});
await (await freshGroup()).join(play('token-sub-active-1', productIds.yearly));
await (await freshGroup()).join(play('token-lifetime-1', productIds.lifetime));
await assert.rejects(
  (await freshGroup()).join(play('token-sub-expired-1', productIds.yearly)),
  /subscription has ended/,
);
await assert.rejects(
  (await freshGroup()).join(play('token-unknown-1', productIds.yearly)),
  /does not know/,
);
// Play test purchases (license testers) count for 7 days from the purchase.
const playTest = await startGroup(play('token-lifetime-test-1', productIds.lifetime));
assert.equal(playTest.res.status, 201);
assert.equal(paidUntilOf(playTest.group), now + 6 * day, 'A Play test lifetime is capped');
const playTestSub = await startGroup(play('token-sub-test-1', productIds.yearly));
assert.equal(playTestSub.res.status, 201);
assert.equal(paidUntilOf(playTestSub.group), now + 5 * day, 'A Play test subscription is capped');
await assert.rejects(
  (await freshGroup()).join(play('token-sub-test-old-1', productIds.yearly)),
  /Test purchases count for 7 days/,
);

// The server keeps when Pro ends and a keyed hash, never the purchase id itself.
const groupRows = JSON.stringify(sqlite.prepare('select * from groups').all());
for (const raw of ['1000', '2000', 'GPA.', 'token-'])
  assert.ok(!groupRows.includes(`"${raw}`) && !groupRows.includes(raw + '"'), `No ${raw} stored`);
assert.equal(
  sqlite.prepare('select count(distinct purchase) as n from groups where purchase != ?').get('dev')
    ?.n,
  9,
);

// Three groups per purchase; a renewed Google subscription (order id `..N`) is the same purchase.
const third = await freshGroup();
await third.join(applePurchase('1000'));
await (await freshGroup()).join(applePurchase('1000'));
await assert.rejects((await freshGroup()).join(applePurchase('1000')), /already has 3 sync groups/);
// Changing the key of a group at the cap keeps its purchase and needs no new one.
const thirdNext = await cloudKeys(c, newSyncKey(c));
await third.rotate(thirdNext);
const rotatedRow = sqlite
  .prepare('select paid_until, purchase from groups where id = ?')
  .get(thirdNext.group);
assert.ok(rotatedRow && rotatedRow.purchase !== 'dev' && rotatedRow.purchase !== '');
await assert.rejects((await freshGroup()).join(applePurchase('1000')), /already has 3 sync groups/);
await cloudClient(fetch, base, thirdNext).destroy();
await (await freshGroup()).join(applePurchase('1000'));
playTokens['token-sub-renewed-2'] = {
  kind: 'sub',
  body: { ...playTokens['token-sub-active-1']?.body, latestOrderId: 'GPA.1111-2222-3333-44444..4' },
};
await (await freshGroup()).join(play('token-sub-renewed-2', productIds.yearly));
await (await freshGroup()).join(play('token-sub-renewed-2', productIds.yearly));
await assert.rejects(
  (await freshGroup()).join(play('token-sub-active-1', productIds.yearly)),
  /already has 3/,
  'Renewals of one subscription share the cap',
);

// Joining an existing group needs no purchase.
const yearlyKeys = await cloudKeys(c, newSyncKey(c));
const owner = cloudClient(fetch, base, yearlyKeys);
await owner.join(applePurchase('2000'));
await cloudClient(fetch, base, yearlyKeys).join(null);

// After Pro ends (plus 3 days' grace), uploads and pairings stop; reading still works. A device
// renews with a current purchase and carries on.
const lapsedDevice = device('mac-9');
lapsedDevice.files.set('devices/mac-9/2026-11-30.json', '{"m":1}');
/** @param {number} until */
const setPaid = (until) =>
  sqlite.prepare('update groups set paid_until = ? where id = ?').run(until, yearlyKeys.group);
setPaid(now - 2 * day);
assert.equal((await pass(lapsedDevice, yearlyKeys)).pushed, 1, 'Within the grace period');
setPaid(now - 4 * day);
lapsedDevice.files.set('devices/mac-9/2026-11-30.json', '{"m":2}');
await assert.rejects(pass(lapsedDevice, yearlyKeys), /Pro has ended/);
await assert.rejects(
  owner.offer(await sealPairing(c, newPairingCode(c), newSyncKey(c))),
  /Pro has ended/,
);
assert.equal((await owner.files.list(0)).files.length, 1, 'Reading works after Pro ends');
let asked = 0;
const renewed = await renewing(
  owner,
  async () => (asked++, applePurchase('2000')),
  () => pass(lapsedDevice, yearlyKeys),
);
assert.equal(renewed.pushed, 1);
assert.equal(asked, 1, 'Renewed once, then the upload went through');
const paidUntil = sqlite
  .prepare('select paid_until from groups where id = ?')
  .get(yearlyKeys.group);
assert.equal(paidUntil?.paid_until, now + 300 * day, 'Paid until the renewal ends');
setPaid(now - 4 * day);
lapsedDevice.files.set('devices/mac-9/2026-11-30.json', '{"m":3}');
await assert.rejects(
  renewing(
    owner,
    async () => applePurchase('3000'),
    () => pass(lapsedDevice, { ...yearlyKeys }),
  ),
  /subscription has ended/,
  'An ended subscription cannot renew',
);
await assert.rejects(
  renewing(
    owner,
    async () => null,
    () => owner.offer({ id: 'x', blob: 'X' }),
  ),
  /Pro has ended/,
);

// Pairing codes: a few open ones per group, then 429 until one is used or expires. Offering the
// same code again replaces it.
setPaid(now + 300 * day);
const pairingCount = () =>
  /** @type {any} */ (
    sqlite.prepare('select count(*) as n from pairings where group_id = ?').get(yearlyKeys.group)
  ).n;
const codes = [];
for (let i = 0; i < 5; i++) {
  const offer = await sealPairing(c, newPairingCode(c), newSyncKey(c));
  codes.push(offer);
  await owner.offer(offer);
}
await assert.rejects(
  owner.offer(await sealPairing(c, newPairingCode(c), newSyncKey(c))),
  /Too many open pairing codes/,
  'Per-group cap on open pairing codes',
);
await owner.offer(/** @type {any} */ (codes[0]));
assert.equal(pairingCount(), 5);
sqlite
  .prepare('update pairings set expires_at = ? where id = ?')
  .run(now - 1, String(codes[0]?.id));
await owner.offer(await sealPairing(c, newPairingCode(c), newSyncKey(c)));
assert.equal(pairingCount(), 5, 'An expired code makes room (and is cleared)');

// Test groups for the rest (not counted against a purchase's cap).
env.ALLOW_DEV_PROOF = '1';

// Another group offering an id that is open in a different group can't overwrite it.
const thief = await cloudKeys(c, newSyncKey(c));
await cloudClient(fetch, base, thief).join(dev);
const stolen = await sealPairing(c, newPairingCode(c), newSyncKey(c));
const target = /** @type {any} */ (codes[1]);
const blobBefore = /** @type {any} */ (
  sqlite.prepare('select blob from pairings where id = ?').get(target.id)
).blob;
await assert.rejects(
  cloudClient(fetch, base, thief).offer({ ...stolen, id: target.id }),
  /409|already in use/,
  "Another group's pairing id is never overwritten",
);
const kept = /** @type {any} */ (
  sqlite.prepare('select blob, group_id from pairings where id = ?').get(target.id)
);
assert.equal(kept.blob, blobBefore);
assert.equal(kept.group_id, yearlyKeys.group);

// The group storage cap holds under concurrent uploads: totals move in the same statement that
// checks them.
const quotaKeys = await cloudKeys(c, newSyncKey(c));
await cloudClient(fetch, base, quotaKeys).join(dev);
sqlite
  .prepare('update groups set bytes = ? where id = ?')
  .run(256 * 1024 * 1024 - 10, quotaKeys.group);
// A slow R2 put lets every upload pass the quick check before any of them commits.
const put = env.BLOBS.put;
env.BLOBS.put = async (/** @type {string} */ k, /** @type {ArrayBuffer} */ v) => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  return put(k, v);
};
const uploads = await Promise.all(
  Array.from({ length: 6 }, (_, i) =>
    worker.fetch(
      new Request(`${base}/v1/files/${String(i).padStart(26, 'q')}`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${quotaKeys.group}.${quotaKeys.token}`, 'x-meta': 'm' },
        body: new Uint8Array(4),
      }),
      /** @type {any} */ (env),
    ),
  ),
);
env.BLOBS.put = put;
assert.deepEqual(
  uploads.map((r) => r.status).sort(),
  [200, 200, 507, 507, 507, 507],
  'Only the uploads that fit go through',
);
const quotaRow = /** @type {any} */ (
  sqlite.prepare('select bytes, files from groups where id = ?').get(quotaKeys.group)
);
assert.equal(quotaRow.bytes, 256 * 1024 * 1024 - 2, 'Never over the cap');
assert.equal(quotaRow.files, 2);
assert.equal(
  [...blobs.keys()].filter((k) => k.startsWith(`${quotaKeys.group}/`)).length,
  2,
  'Refused uploads leave no blob behind',
);
// Replacing a file counts only the difference.
const replace = await worker.fetch(
  new Request(`${base}/v1/files/${'0'.padStart(26, 'q')}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${quotaKeys.group}.${quotaKeys.token}`, 'x-meta': 'm' },
    body: new Uint8Array(6),
  }),
  /** @type {any} */ (env),
);
assert.equal(replace.status, 200);
assert.equal(
  /** @type {any} */ (sqlite.prepare('select bytes from groups where id = ?').get(quotaKeys.group))
    .bytes,
  256 * 1024 * 1024,
);

// Retention: the hourly run deletes groups whose Pro ended more than 30 days ago, with their
// files and blobs, and expired pairings. Lifetime groups and recent lapses stay.
const oldLapse = await cloudKeys(c, newSyncKey(c));
const recentLapse = await cloudKeys(c, newSyncKey(c));
await cloudClient(fetch, base, oldLapse).join(dev);
await cloudClient(fetch, base, recentLapse).join(dev);
const oldDevice = device('mac-7');
oldDevice.files.set('devices/mac-7/2026-11-30.json', '{"m":7}');
await pass(oldDevice, oldLapse);
await cloudClient(fetch, base, oldLapse).offer(
  await sealPairing(c, newPairingCode(c), newSyncKey(c)),
);
assert.ok([...blobs.keys()].some((k) => k.startsWith(`${oldLapse.group}/`)));
const setPaidOf = (/** @type {string} */ group, /** @type {number} */ until) =>
  sqlite.prepare('update groups set paid_until = ? where id = ?').run(until, group);
setPaidOf(oldLapse.group, now - 31 * day);
setPaidOf(recentLapse.group, now - 29 * day);
const expiredPairing = /** @type {any} */ (codes[1]);
sqlite.prepare('update pairings set expires_at = ? where id = ?').run(now - 1, expiredPairing.id);
const livePairings = pairingCount() - 1;
const groupsBefore = /** @type {any} */ (sqlite.prepare('select count(*) as n from groups').get())
  .n;
await worker.scheduled({ scheduledTime: now }, /** @type {any} */ (env));
const exists = (/** @type {string} */ group) =>
  !!sqlite.prepare('select 1 from groups where id = ?').get(group);
assert.ok(!exists(oldLapse.group), 'A group lapsed over 30 days ago is deleted');
assert.ok(![...blobs.keys()].some((k) => k.startsWith(`${oldLapse.group}/`)), 'With its blobs');
assert.equal(
  /** @type {any} */ (
    sqlite.prepare('select count(*) as n from files where group_id = ?').get(oldLapse.group)
  ).n,
  0,
);
assert.equal(
  /** @type {any} */ (
    sqlite.prepare('select count(*) as n from pairings where group_id = ?').get(oldLapse.group)
  ).n,
  0,
);
assert.ok(exists(recentLapse.group), 'A group lapsed 29 days ago stays');
assert.ok(exists(sandboxGroup.group) && exists(allowed.group), 'Current and lifetime groups stay');
assert.ok(
  !sqlite.prepare('select 1 from pairings where id = ?').get(expiredPairing.id),
  'Expired pairings are deleted',
);
assert.equal(pairingCount(), livePairings, 'Open pairings stay');
assert.equal(
  /** @type {any} */ (sqlite.prepare('select count(*) as n from groups').get()).n,
  groupsBefore - 1,
);

// A group with more files than one request deletes: the first DELETE answers `done:false` and
// leaves the group, destroy() asks again until it is gone, and a purge run takes one budget.
{
  const bigKeys = await cloudKeys(c, newSyncKey(c));
  const big = cloudClient(fetch, base, bigKeys);
  await big.join(dev);
  const total = 10 * 500 + 1;
  const insert = sqlite.prepare(
    "insert into files (group_id, hid, meta, size, seq, deleted, updated_at) values (?, ?, 'm', 1, 1, 0, 0)",
  );
  for (let i = 0; i < total; i++) {
    insert.run(bigKeys.group, `h${i}`);
    blobs.set(`${bigKeys.group}/h${i}`, new ArrayBuffer(1));
  }
  const bigBlobs = () => [...blobs.keys()].filter((k) => k.startsWith(`${bigKeys.group}/`)).length;
  const first = await worker.fetch(
    new Request(`${base}/v1/group`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bigKeys.group}.${bigKeys.token}` },
    }),
    /** @type {any} */ (env),
  );
  assert.deepEqual(await first.json(), { ok: true, done: false });
  assert.equal(bigBlobs(), 1, 'One request deletes a bounded number of blobs');
  assert.ok(exists(bigKeys.group), 'The group stays until the last request');

  // Purge: the same bounded budget for the whole run, finished by the next one.
  for (let i = 0; i < total - 1; i++) blobs.set(`${bigKeys.group}/h${i}`, new ArrayBuffer(1));
  sqlite.prepare('update files set deleted = 0 where group_id = ?').run(bigKeys.group);
  setPaidOf(bigKeys.group, now - 31 * day);
  await worker.scheduled({ scheduledTime: now }, /** @type {any} */ (env));
  assert.equal(bigBlobs(), 1, 'A purge run deletes a bounded number of blobs');
  assert.ok(exists(bigKeys.group));
  await worker.scheduled({ scheduledTime: now }, /** @type {any} */ (env));
  assert.ok(!exists(bigKeys.group) && bigBlobs() === 0, 'The next run finishes the group');

  // destroy() loops until done.
  const again = await cloudKeys(c, newSyncKey(c));
  const bigAgain = cloudClient(fetch, base, again);
  await bigAgain.join(dev);
  for (let i = 0; i < total; i++) {
    insert.run(again.group, `h${i}`);
    blobs.set(`${again.group}/h${i}`, new ArrayBuffer(1));
  }
  await bigAgain.destroy();
  assert.ok(!exists(again.group));
  assert.equal([...blobs.keys()].filter((k) => k.startsWith(`${again.group}/`)).length, 0);
}

// Rotating a group over one request's deletion budget: the old key is refused at once, and the
// purge finishes the old group's data.
{
  const oldK = await cloudKeys(c, newSyncKey(c));
  const newK = await cloudKeys(c, newSyncKey(c));
  const old = cloudClient(fetch, base, oldK);
  await old.join(dev);
  const insert = sqlite.prepare(
    "insert into files (group_id, hid, meta, size, seq, deleted, updated_at) values (?, ?, 'm', 1, 1, 0, 0)",
  );
  for (let i = 0; i < 10 * 500 + 150; i++) {
    insert.run(oldK.group, `h${i}`);
    blobs.set(`${oldK.group}/h${i}`, new ArrayBuffer(1));
  }
  await old.rotate(newK);
  assert.ok(exists(oldK.group), 'Deletion was cut off');
  await assert.rejects(old.files.list(0), /key was changed/, 'The old key gets 410 at once');
  await worker.scheduled({ scheduledTime: now }, /** @type {any} */ (env));
  await worker.scheduled({ scheduledTime: now }, /** @type {any} */ (env));
  assert.ok(!exists(oldK.group), 'The purge finishes the old group');
  await cloudClient(fetch, base, newK).destroy();
}

delete env.ALLOW_DEV_PROOF;

// Rate limits on group creation and pairing claims.
env.RATE = { limit: async () => ({ success: false }) };
await assert.rejects((await freshGroup()).join(applePurchase('4000')), /Too many requests/);
await assert.rejects(joinWithCode(c, fetch, base, newPairingCode(c)), /429/);
await assert.rejects(
  owner.offer(await sealPairing(c, newPairingCode(c), newSyncKey(c))),
  /Too many requests/,
);
await cloudClient(fetch, base, yearlyKeys).join(null);
delete env.RATE;

console.log('cloud sync verified');
