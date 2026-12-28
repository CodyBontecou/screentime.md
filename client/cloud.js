import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import { getJSON, setJSON } from './db.js';
import { currentEntitlement, purchaseProof } from './purchases.js';
import { devCloudBase, sampleMode } from './env.js';
import { sampleCloudFetch } from './sample-cloud.js';
import { syncState } from './sync-state.js';
import {
  base32,
  cloudBase,
  cloudClient,
  cloudKeys,
  emptyIndex,
  fromBase32,
  fromUtf8,
  groupGone,
  refused,
  joinWithCode,
  newPairingCode,
  newSyncKey,
  pairingMinutes,
  parseIndex,
  parseRecoveryKey,
  recoveryKey,
  removeDeviceDays,
  removeOwn,
  renewing,
  rotatedMirror,
  runMirror,
  sealPairing,
} from '../core/cloud.js';
import { syncRoot } from '../core/sync.js';

/** screentime.md Cloud on the phone (docs/cloud-sync.md). The sync folder is a private mirror
 * in the app's Documents (hidden from Files); each pass uploads this phone's files, sealed, and
 * downloads the other devices' files into the mirror, where client/devices.js reads them. The
 * sync key lives in the Keychain / Keystore. */

/** The sync state's folder id while cloud sync is on. */
export const cloudFolderId = 'cloud';
export const cloudFolderName = 'screentime.md Cloud';
const keyName = 'cloud-sync-key';
/** The new key while a key change is under way (see rotateCloud). */
const nextKeyName = 'cloud-sync-key-next';
const keyOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const base = devCloudBase || cloudBase;
const indexName = 'cloud-index';
const statusName = 'cloud-status';

/** @typedef {{lastAt:number|null,error:string}} CloudStatus */

/** @type {import('../core/cloud.js').CloudCrypto} */
const expoCrypto = {
  sha256: async (d) => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, d)),
  random: (n) => Crypto.getRandomBytes(n),
  async seal(key, nonce, plain, aad) {
    const k = await Crypto.AESEncryptionKey.import(key);
    const sealed = await Crypto.aesEncryptAsync(plain, k, {
      nonce: { bytes: nonce },
      additionalData: aad,
    });
    return sealed.ciphertext({ includeTag: true });
  },
  async open(key, nonce, sealed, aad) {
    const k = await Crypto.AESEncryptionKey.import(key);
    return Crypto.aesDecryptAsync(Crypto.AESSealedData.fromParts(nonce, sealed, 16), k, {
      additionalData: aad,
      output: 'bytes',
    });
  },
  encode: (t) => new TextEncoder().encode(t),
  decode: fromUtf8,
};

/** @type {import('../core/cloud.js').FetchLike} */
const fetchBytes = (url, init) =>
  sampleMode
    ? sampleCloudFetch(url, init)
    : expoFetch(url, {
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined
          ? {}
          : { body: /** @type {import('expo/fetch').FetchRequestInit['body']} */ (init.body) }),
      });

export function cloudOn() {
  return syncState().folderId === cloudFolderId;
}

/** @returns {CloudStatus} */
export function cloudStatus() {
  return { lastAt: null, error: '', ...getJSON(statusName, {}) };
}
/** @param {Partial<CloudStatus>} patch */
function saveStatus(patch) {
  setJSON(statusName, { ...cloudStatus(), ...patch });
}

/** The mirror folder, created on first use. */
export function cloudDirectory() {
  const dir = new Directory(Paths.document, '.cloud-sync');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** @param {string} name */
async function storedKey(name) {
  const text = await SecureStore.getItemAsync(name);
  const key = text ? fromBase32(text) : null;
  return key?.length === 32 ? key : null;
}

async function syncKey() {
  const key = await storedKey(keyName);
  if (!key) throw new Error('Cloud sync lost its key on this phone. Join again with a code.');
  return key;
}

async function requirePro() {
  if (!(await currentEntitlement()).pro) throw new Error('screentime.md Cloud is part of Pro.');
}

/** The purchase for the server, or null when the store can't say right now. */
const proof = () => purchaseProof().catch(() => null);

/** Store the key after the server knows the group, and start from an empty mirror. Starting a
 * group sends proof of Pro, which the server checks with the store.
 * @param {Uint8Array} key */
async function use(key) {
  await cloudClient(fetchBytes, base, await cloudKeys(expoCrypto, key)).join(await proof());
  await SecureStore.setItemAsync(keyName, base32(key), keyOptions);
  await SecureStore.deleteItemAsync(nextKeyName);
  const dir = new Directory(Paths.document, '.cloud-sync');
  if (dir.exists) dir.delete();
  cloudDirectory();
  setJSON(indexName, emptyIndex());
  saveStatus({ lastAt: null, error: '' });
}

/** Start a new sync group with this phone. Returns the recovery key to show once. */
export async function startCloud() {
  await requirePro();
  const key = newSyncKey(expoCrypto);
  await use(key);
  return recoveryKey(expoCrypto, key);
}

/** Join with a pairing code from another device, or the recovery key. @param {string} code */
export async function joinCloud(code) {
  await requirePro();
  const trimmed = code.trim();
  const key =
    trimmed.replace(/[\s-]/g, '').length > 20
      ? await parseRecoveryKey(expoCrypto, trimmed)
      : await joinWithCode(expoCrypto, fetchBytes, base, trimmed);
  if (!key) throw new Error("That recovery key isn't right. Check it and try again.");
  await use(key);
}

/** A one-time code another device types to join. */
export async function linkDevice() {
  await requirePro();
  const key = await syncKey();
  const code = newPairingCode(expoCrypto);
  const client = cloudClient(fetchBytes, base, await cloudKeys(expoCrypto, key));
  const pairing = await sealPairing(expoCrypto, code, key);
  await renewing(client, proof, () => client.offer(pairing));
  return { code, expiresAt: Date.now() + pairingMinutes * 60000 };
}

export async function cloudRecoveryKey() {
  return recoveryKey(expoCrypto, await syncKey());
}

/** Change the sync key (docs/cloud-sync.md, "Changing the key"): the group moves to a new key,
 * so a removed device, or anyone with the old key or recovery key, can't read what is synced
 * afterwards. The other devices join again with a code. Returns the new recovery key. */
export function rotateCloud() {
  return serial(rotateNow);
}

async function rotateNow() {
  await requirePro();
  await syncKey();
  // Kept before the server hears of it, so a change cut off halfway finishes on the next pass.
  if (!(await storedKey(nextKeyName)))
    await SecureStore.setItemAsync(nextKeyName, base32(newSyncKey(expoCrypto)), keyOptions);
  await finishRotation();
  return cloudRecoveryKey();
}

/** Move the group to the pending new key, then use it here: this phone's files go up again and
 * the other devices' copies leave the mirror until they join again. */
async function finishRotation() {
  const next = await storedKey(nextKeyName);
  if (!next) return;
  const keys = await cloudKeys(expoCrypto, next);
  try {
    await cloudClient(fetchBytes, base, await cloudKeys(expoCrypto, await syncKey())).rotate(keys);
  } catch (error) {
    // Only a definite no drops the pending key. After a lost connection, a rate limit or a
    // server error the server may have done part of it: the next pass sends the same key again.
    if (refused(error)) await SecureStore.deleteItemAsync(nextKeyName);
    throw error;
  }
  const root = new Directory(cloudDirectory(), syncRoot);
  const reset = rotatedMirror(parseIndex(getJSON(indexName, null)));
  for (const path of reset.drop) {
    const f = new File(root, ...path.split('/'));
    if (f.exists) f.delete();
  }
  setJSON(indexName, reset.index);
  await SecureStore.setItemAsync(keyName, base32(next), keyOptions);
  await SecureStore.deleteItemAsync(nextKeyName);
  saveStatus({ error: '' });
}

/** @param {Directory} root @param {string} path */
function fileAt(root, path) {
  const parts = path.split('/');
  const name = /** @type {string} */ (parts.pop());
  let dir = root;
  for (const p of parts) {
    dir = new Directory(dir, p);
    dir.create({ intermediates: true, idempotent: true });
  }
  return new File(dir, name);
}

/** @param {Directory} root @param {string} ownId */
async function ownFiles(root, ownId) {
  /** @type {{path:string,text:string}[]} */
  const out = [];
  const days = new Directory(root, 'devices', ownId);
  if (days.exists)
    for (const f of days.list())
      if (f instanceof File && /^\d{4}-\d{2}-\d{2}\.json$/.test(f.name))
        // oxlint-disable-next-line eslint/no-await-in-loop
        out.push({ path: `devices/${ownId}/${f.name}`, text: await f.text() });
  const settings = new File(root, 'settings', `${ownId}.json`);
  if (settings.exists) out.push({ path: `settings/${ownId}.json`, text: await settings.text() });
  return out;
}

let running = /** @type {Promise<number>|null} */ (null);
let queue = /** @type {Promise<unknown>} */ (Promise.resolve());

/** Runs `fn` after every pass or key change started before it, so a key change never meets a
 * pass that read the index under the old key. @template T @param {()=>Promise<T>} fn */
function serial(fn) {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

/** One mirror pass; concurrent calls share it. Returns how many files came in or went. */
export function mirrorCloud() {
  running ??= serial(pass).finally(() => (running = null));
  return running;
}

async function pass() {
  const ownId = syncState().deviceId;
  if (!cloudOn() || !ownId) return 0;
  try {
    await requirePro();
    await finishRotation();
    const keys = await cloudKeys(expoCrypto, await syncKey());
    const root = new Directory(cloudDirectory(), syncRoot);
    root.create({ intermediates: true, idempotent: true });
    const client = cloudClient(fetchBytes, base, keys);
    const mirror = () =>
      runMirror({
        crypto: expoCrypto,
        keys,
        cloud: client.files,
        folder: {
          own: () => ownFiles(root, ownId),
          write: async (path, text) => fileAt(root, path).write(text),
          remove: async (path) => {
            const f = fileAt(root, path);
            if (f.exists) f.delete();
          },
        },
        ownId,
        index: parseIndex(getJSON(indexName, null)),
      });
    const out = await renewing(client, proof, mirror);
    setJSON(indexName, out.index);
    saveStatus({
      lastAt: Date.now(),
      error: out.result.failed ? `${out.result.failed} files didn't sync; retrying.` : '',
    });
    return out.result.pulled + out.result.removed;
  } catch (error) {
    saveStatus({ error: error instanceof Error ? error.message : 'Cloud sync failed.' });
    return 0;
  }
}

/** Stop cloud sync on this phone. With `everything`, delete the whole group from the server
 * (every device's files); otherwise only this phone's files go. @param {boolean} everything */
export async function leaveCloud(everything) {
  const key = await syncKey().catch(() => null);
  if (key) {
    const keys = await cloudKeys(expoCrypto, key);
    const client = cloudClient(fetchBytes, base, keys);
    // A group that is gone (deleted, or moved to a new key) leaves nothing to delete.
    await (
      everything
        ? client.destroy()
        : removeOwn(expoCrypto, keys, client.files, parseIndex(getJSON(indexName, null)))
    ).catch((error) => {
      if (!groupGone(error)) throw error;
    });
  }
  await SecureStore.deleteItemAsync(keyName);
  await SecureStore.deleteItemAsync(nextKeyName);
  const dir = new Directory(Paths.document, '.cloud-sync');
  if (dir.exists) dir.delete();
  setJSON(indexName, null);
  saveStatus({ lastAt: null, error: '' });
}

/** Delete another device's day files from screentime.md Cloud (Devices › Delete files); the
 * caller removes them from the mirror. @param {string} id */
export async function removeCloudDevice(id) {
  if (!cloudOn()) return;
  const keys = await cloudKeys(expoCrypto, await syncKey());
  const client = cloudClient(fetchBytes, base, keys);
  const index = await removeDeviceDays(
    expoCrypto,
    keys,
    client.files,
    parseIndex(getJSON(indexName, null)),
    id,
  );
  setJSON(indexName, index);
}
