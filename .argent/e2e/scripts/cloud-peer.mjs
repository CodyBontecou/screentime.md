// A second device in a screentime.md Cloud group, for desktop-cloud-rotated-elsewhere.yaml. It uses
// the real core/cloud.js client against the LOCAL test server and only synthetic files (one empty
// day and a settings file for a made-up "QA Peer" phone). Its sync key lives in PEER_DIR.
//
// PEER_ACTION:
//   reset    remove PEER_DIR and the Mac's data folder (DATA_DIR), then mark the Mac onboarded
//   start    make a group (test proof), upload the peer's files, offer a pairing code
//   rotate   change the group's key, as "Change key" does on another device; check that the old
//            key now gets 410; upload the peer's files under the new key; offer a new code
//   check    the Mac uploaded its files under the new key, and the old key still gets 410
//   shut-out after the Mac's own Change key, the peer's key gets 410
//   destroy  delete the group (cleanup; nothing to do when there is none)
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CloudError,
  base32,
  cloudClient,
  cloudKeys,
  fromBase32,
  newPairingCode,
  newSyncKey,
  openMeta,
  sealFile,
  sealPairing,
} from '../../../core/cloud.js';
import { deviceDayFormat } from '../../../core/sync.js';

const base = process.env.CLOUD_BASE || 'http://127.0.0.1:8797';
const peerDir = process.env.PEER_DIR || '/tmp/claude-501/qa/peer-rotate';
const dataDir = process.env.DATA_DIR || '/tmp/claude-501/qa/data-rotated-elsewhere';
const action = process.env.PEER_ACTION;
const subtle = webcrypto.subtle;
/** @type {import('../../../core/cloud.js').CloudCrypto} */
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
const fetchBytes = (url, init) =>
  fetch(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body === undefined ? {} : { body: init.body }),
  });

const peer = { id: 'qa-peer-0e2e', name: 'QA Peer', platform: 'ios', kind: 'phone' };
const today = new Date().toISOString().slice(0, 10);
const keyFile = (name) => join(peerDir, `${name}.key`);
const saveKey = (name, key) => writeFileSync(keyFile(name), base32(key));
const loadKey = (name) => {
  try {
    return fromBase32(readFileSync(keyFile(name), 'utf8').trim());
  } catch {
    return null;
  }
};
const client = async (key) => cloudClient(fetchBytes, base, await cloudKeys(c, key));

/** Upload the peer's synthetic day and settings files under `key`. */
async function upload(key) {
  const keys = await cloudKeys(c, key);
  const files = cloudClient(fetchBytes, base, keys).files;
  const now = new Date().toISOString();
  const day = JSON.stringify({
    format: deviceDayFormat,
    device: peer,
    date: today,
    timezone: 'UTC',
    updatedAt: now,
    partial: true,
    records: [],
  });
  const settings = JSON.stringify({
    format: 'screentime.md.device-settings.v1',
    device: peer.id,
    updatedAt: now,
    aliases: {},
    times: {},
  });
  for (const [path, text] of [
    [`devices/${peer.id}/${today}.json`, day],
    [`settings/${peer.id}.json`, settings],
  ]) {
    const f = await sealFile(c, keys, path, text);
    await files.put(f.hid, f.meta, f.body);
  }
}

/** Offer a pairing code for `key`; the Mac joins with it. */
async function offer(key) {
  const code = newPairingCode(c);
  await (await client(key)).offer(await sealPairing(c, code, key));
  return code;
}

/** The status `key` gets when listing files, or 200. */
async function listStatus(key) {
  try {
    await (await client(key)).files.list(0);
    return 200;
  } catch (error) {
    if (error instanceof CloudError) return error.status;
    throw error;
  }
}

const output = /** @type {Record<string, unknown>} */ (
  globalThis.output ?? (globalThis.output = {})
);

if (action === 'reset') {
  rmSync(peerDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'settings.json'), '{"onboarded":true}');
  output.reset = true;
} else if (action === 'start') {
  mkdirSync(peerDir, { recursive: true });
  const key = newSyncKey(c);
  saveKey('current', key);
  await (await client(key)).join({ store: 'dev' });
  await upload(key);
  output.code = await offer(key);
} else if (action === 'rotate') {
  const old = loadKey('current');
  if (!old) throw new Error('No peer group: run start first.');
  const next = newSyncKey(c);
  await (await client(old)).rotate(await cloudKeys(c, next));
  saveKey('old', old);
  saveKey('current', next);
  const status = await listStatus(old);
  if (status !== 410) throw new Error(`The old key got ${status} after the key change, not 410.`);
  await upload(next);
  output.code = await offer(next);
  output.oldStatus = status;
} else if (action === 'check') {
  const key = loadKey('current');
  const old = loadKey('old');
  if (!key || !old) throw new Error('No rotated peer group: run start and rotate first.');
  const keys = await cloudKeys(c, key);
  const { files } = await cloudClient(fetchBytes, base, keys).files.list(0);
  const paths = [];
  for (const f of files) if (!f.deleted) paths.push(await openMeta(c, keys, f.hid, f.meta));
  const mac = paths.filter((p) => p && !p.includes(peer.id));
  if (!mac.length)
    throw new Error(`The Mac uploaded nothing under the new key: ${JSON.stringify(paths)}`);
  const status = await listStatus(old);
  if (status !== 410) throw new Error(`The old key got ${status}, not 410.`);
  output.macFiles = mac.length;
  output.oldStatus = status;
} else if (action === 'shut-out') {
  const key = loadKey('current');
  if (!key) throw new Error('No peer group: run start first.');
  const status = await listStatus(key);
  if (status !== 410)
    throw new Error(`The peer's key got ${status} after the Mac changed it, not 410.`);
  output.peerStatus = status;
} else if (action === 'destroy') {
  const key = loadKey('current');
  if (key) {
    await (await client(key)).destroy().catch((error) => {
      if (!(error instanceof CloudError && (error.status === 401 || error.status === 410)))
        throw error;
    });
  }
  rmSync(peerDir, { recursive: true, force: true });
  output.destroyed = true;
} else {
  throw new Error(`Unknown PEER_ACTION ${action}`);
}
