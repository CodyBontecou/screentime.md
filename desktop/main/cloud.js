import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CloudError,
  cloudBase,
  groupGone,
  refused,
  cloudClient,
  cloudKeys,
  emptyIndex,
  fromBase32,
  base32,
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
} from '../shared/core/cloud.js';
import { syncRoot } from '../shared/core/sync.js';
import { readText, writeAtomic } from './store.js';

/** screentime.md Cloud on the Mac (docs/cloud-sync.md). While it is on, the sync folder is a
 * private mirror in the app's data folder; each pass uploads this Mac's files, sealed, and
 * downloads the other devices' files into the mirror, where the usual readers find them. */

/** `next`: the sealed new key while a key change is under way (see rotate).
 * @typedef {{key:string,next?:string,lastAt:number,error:string,pushed:number,pulled:number}} CloudSettings */
/** @typedef {import('./store.js').Folder} Folder */

const subtle = webcrypto.subtle;
/** Copy into an ArrayBuffer-backed array, which is what WebCrypto's types accept. @param {Uint8Array} b */
const buf = (b) => new Uint8Array(b);
/** @type {import('../shared/core/cloud.js').CloudCrypto} */
export const nodeCrypto = {
  sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
  random: (n) => new Uint8Array(randomBytes(n)),
  async seal(key, nonce, plain, aad) {
    const k = await subtle.importKey('raw', buf(key), 'AES-GCM', false, ['encrypt']);
    return new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv: buf(nonce), additionalData: buf(aad) },
        k,
        buf(plain),
      ),
    );
  },
  async open(key, nonce, sealed, aad) {
    const k = await subtle.importKey('raw', buf(key), 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv: buf(nonce), additionalData: buf(aad) },
        k,
        buf(sealed),
      ),
    );
  },
  encode: (t) => new TextEncoder().encode(t),
  decode: (b) => new TextDecoder().decode(b),
};

/** @type {import('../shared/core/cloud.js').FetchLike} */
const fetchBytes = (url, init) =>
  fetch(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body === undefined ? {} : { body: /** @type {BodyInit} */ (init.body) }),
  });

/** Keeps the sync key in the Keychain-backed safe storage when the system offers it.
 * @typedef {{isEncryptionAvailable:()=>boolean,encryptString:(s:string)=>Buffer,decryptString:(b:Buffer)=>string}} SafeStorage */

export class Cloud {
  /** @param {{
   *   dir:string,
   *   base?:string,
   *   ownId:()=>string,
   *   pro:()=>boolean,
   *   proof:()=>import('../shared/core/cloud.js').PurchaseProof|null,
   *   settings:()=>CloudSettings,
   *   save:(change:(c:CloudSettings)=>void)=>Promise<void>,
   *   safe:SafeStorage|null,
   * }} options */
  constructor(options) {
    this.options = options;
    this.base = options.base ?? cloudBase;
    this.mirrorDir = join(options.dir, 'cloud-sync');
    this.indexFile = join(options.dir, 'cloud-index.json');
    /** @type {Promise<unknown>|null} */
    this.running = null;
    /** Passes and key changes run one after another (see serial). */
    this.queue = /** @type {Promise<unknown>} */ (Promise.resolve());
  }

  get on() {
    return !!this.options.settings().key;
  }

  /** The sync folder while cloud sync is on. @returns {Folder} */
  folder() {
    return { path: this.mirrorDir, bookmark: null, internal: true };
  }

  /** @param {Uint8Array} key */
  seal(key) {
    const text = base32(key);
    const safe = this.options.safe;
    return safe?.isEncryptionAvailable()
      ? `safe:${safe.encryptString(text).toString('base64')}`
      : `plain:${text}`;
  }

  /** @param {string} [stored] the sealed key, by default the current one
   * @returns {Uint8Array|null} */
  syncKey(stored = this.options.settings().key) {
    if (!stored) return null;
    try {
      const text = stored.startsWith('safe:')
        ? (this.options.safe?.decryptString(Buffer.from(stored.slice(5), 'base64')) ?? '')
        : stored.slice('plain:'.length);
      const key = fromBase32(text);
      return key?.length === 32 ? key : null;
    } catch {
      return null;
    }
  }

  async keys() {
    const key = this.syncKey();
    if (!key) throw new Error('Cloud sync lost its key on this Mac. Join again with a code.');
    return cloudKeys(nodeCrypto, key);
  }

  /** Proof for renewing the group's Pro on the server. */
  renewal = async () => this.options.proof();

  requirePro() {
    if (!this.options.pro()) throw new Error('screentime.md Cloud is part of Pro.');
  }

  /** Start a new sync group with this Mac. `history` holds this Mac's local day files, copied
   * into the mirror so the first pass uploads them. @param {string} history */
  async start(history) {
    this.requirePro();
    const key = newSyncKey(nodeCrypto);
    await this.use(key, history);
    return { recovery: await recoveryKey(nodeCrypto, key) };
  }

  /** Join a group with a pairing code from another device, or the recovery key.
   * @param {string} code @param {string} history */
  async join(code, history) {
    this.requirePro();
    const trimmed = code.trim();
    const key =
      trimmed.replace(/[\s-]/g, '').length > 20
        ? await parseRecoveryKey(nodeCrypto, trimmed)
        : await joinWithCode(nodeCrypto, fetchBytes, this.base, trimmed);
    if (!key) throw new Error("That recovery key isn't right. Check it and try again.");
    await this.use(key, history);
  }

  /** Starting a group sends proof of Pro, which the server checks with the App Store.
   * @param {Uint8Array} key @param {string} history */
  async use(key, history) {
    try {
      await cloudClient(fetchBytes, this.base, await cloudKeys(nodeCrypto, key)).join(
        this.options.proof(),
      );
    } catch (error) {
      if (error instanceof CloudError && error.status === 402 && !this.options.proof())
        throw new Error(
          'screentime.md Cloud needs your App Store purchase. Choose Restore purchases, then try again.',
        );
      throw error;
    }
    await rm(this.mirrorDir, { recursive: true, force: true });
    const own = join(this.mirrorDir, syncRoot, 'devices', this.options.ownId());
    await mkdir(own, { recursive: true });
    // This Mac's history goes up on the first pass.
    await cp(history, own, { recursive: true, filter: (src) => !src.endsWith('.tmp') }).catch(
      () => {},
    );
    await writeAtomic(this.indexFile, JSON.stringify(emptyIndex()));
    await this.options.save((c) => {
      c.key = this.seal(key);
      c.next = '';
      c.error = '';
      c.lastAt = 0;
      c.pushed = 0;
      c.pulled = 0;
    });
  }

  /** A one-time code another device types to join. */
  async link() {
    this.requirePro();
    const key = this.syncKey();
    if (!key) throw new Error('Cloud sync lost its key on this Mac. Join again with a code.');
    const code = newPairingCode(nodeCrypto);
    const client = cloudClient(fetchBytes, this.base, await this.keys());
    const pairing = await sealPairing(nodeCrypto, code, key);
    await renewing(client, this.renewal, () => client.offer(pairing));
    return { code, expiresAt: Date.now() + pairingMinutes * 60000 };
  }

  async recovery() {
    const key = this.syncKey();
    return key ? recoveryKey(nodeCrypto, key) : null;
  }

  /** Change the sync key (docs/cloud-sync.md, "Changing the key"): the group moves to a new key,
   * so a removed device, or anyone with the old key or recovery key, can't read what is synced
   * afterwards. The other devices join again with a code. Returns the new recovery key. */
  rotate() {
    return this.serial(() => this.rotateNow());
  }

  async rotateNow() {
    this.requirePro();
    if (!this.syncKey())
      throw new Error('Cloud sync lost its key on this Mac. Join again with a code.');
    // Kept before the server hears of it, so a change cut off halfway finishes on the next pass.
    if (!this.syncKey(this.options.settings().next)) {
      const sealed = this.seal(newSyncKey(nodeCrypto));
      await this.options.save((c) => void (c.next = sealed));
    }
    await this.finishRotation();
    return { recovery: await this.recovery() };
  }

  /** Move the group to the pending new key, then use it here: this Mac's files go up again and
   * the other devices' copies leave the mirror until they join again. */
  async finishRotation() {
    const next = this.syncKey(this.options.settings().next);
    if (!next) return;
    const keys = await cloudKeys(nodeCrypto, next);
    try {
      await cloudClient(fetchBytes, this.base, await this.keys()).rotate(keys);
    } catch (error) {
      // Only a definite no drops the pending key. After a lost connection, a rate limit or a
      // server error the server may have done part of it: the next pass sends the same key again.
      if (refused(error)) await this.options.save((c) => void (c.next = ''));
      throw error;
    }
    const root = join(this.mirrorDir, syncRoot);
    const reset = rotatedMirror(await this.index());
    for (const path of reset.drop) await rm(join(root, path), { force: true });
    await writeAtomic(this.indexFile, JSON.stringify(reset.index));
    await this.options.save((c) => {
      c.key = c.next ?? '';
      c.next = '';
      c.error = '';
    });
  }

  /** Runs `fn` after every pass or key change started before it, so a key change never meets a
   * pass that read the index under the old key. @template T @param {()=>Promise<T>} fn */
  serial(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  /** One mirror pass; concurrent calls share it. Returns how many files came in. */
  mirror() {
    this.running ??= this.serial(() => this.pass()).finally(() => (this.running = null));
    return /** @type {Promise<number>} */ (this.running);
  }

  async pass() {
    if (!this.on) return 0;
    try {
      this.requirePro();
      await this.finishRotation();
      const keys = await this.keys();
      const root = join(this.mirrorDir, syncRoot);
      const ownId = this.options.ownId();
      const client = cloudClient(fetchBytes, this.base, keys);
      const index = await this.index();
      const out = await renewing(client, this.renewal, () =>
        runMirror({
          crypto: nodeCrypto,
          keys,
          cloud: client.files,
          folder: {
            own: () => ownFiles(root, ownId),
            write: (path, text) => writeAtomic(join(root, path), text),
            remove: (path) => rm(join(root, path), { force: true }),
          },
          ownId,
          index,
        }),
      );
      await writeAtomic(this.indexFile, JSON.stringify(out.index));
      await this.options.save((c) => {
        c.lastAt = Date.now();
        c.error = out.result.failed ? `${out.result.failed} files didn't sync; retrying.` : '';
        c.pushed += out.result.pushed;
        c.pulled += out.result.pulled;
      });
      return out.result.pulled + out.result.removed;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cloud sync failed.';
      await this.options.save((c) => void (c.error = message));
      return 0;
    }
  }

  async index() {
    try {
      return parseIndex(JSON.parse((await readText(this.indexFile)) ?? '{}'));
    } catch {
      return emptyIndex();
    }
  }

  /** Remove this Mac's files from the server; the other devices drop their copies. */
  async removeOwn() {
    if (!this.on) return;
    const keys = await this.keys();
    const index = await removeOwn(
      nodeCrypto,
      keys,
      cloudClient(fetchBytes, this.base, keys).files,
      await this.index(),
    );
    await writeAtomic(this.indexFile, JSON.stringify(index));
  }

  /** Delete another device's day files from the server and this Mac's mirror; the other devices
   * drop theirs on their next pass. @param {string} id */
  async removeDevice(id) {
    if (!this.on) return;
    const keys = await this.keys();
    const index = await removeDeviceDays(
      nodeCrypto,
      keys,
      cloudClient(fetchBytes, this.base, keys).files,
      await this.index(),
      id,
    );
    await writeAtomic(this.indexFile, JSON.stringify(index));
  }

  /** Stop cloud sync on this Mac. With `everything`, delete the whole group from the server
   * (every device's files); otherwise only this Mac's files go. @param {boolean} everything */
  async leave(everything) {
    if (this.on) {
      const keys = await this.keys().catch(() => null);
      if (keys) {
        const client = cloudClient(fetchBytes, this.base, keys);
        // A group that is gone (deleted, or moved to a new key) leaves nothing to delete.
        await (everything ? client.destroy() : this.removeOwn()).catch((error) => {
          if (!groupGone(error)) throw error;
        });
      }
    }
    await rm(this.mirrorDir, { recursive: true, force: true });
    await rm(this.indexFile, { force: true });
    await this.options.save((c) => {
      c.key = '';
      c.next = '';
      c.error = '';
      c.lastAt = 0;
    });
  }

  view() {
    const c = this.options.settings();
    return { on: this.on, lastAt: c.lastAt || null, error: c.error, pro: this.options.pro() };
  }
}

/** This device's day files and settings file inside a mirror root.
 * @param {string} root @param {string} ownId */
async function ownFiles(root, ownId) {
  /** @type {{path:string,text:string}[]} */
  const out = [];
  const days = join(root, 'devices', ownId);
  const names = await readdir(days).catch(() => /** @type {string[]} */ ([]));
  for (const name of names.filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort()) {
    const text = await readText(join(days, name));
    if (text !== null) out.push({ path: `devices/${ownId}/${name}`, text });
  }
  const settings = await readText(join(root, 'settings', `${ownId}.json`));
  if (settings !== null) out.push({ path: `settings/${ownId}.json`, text: settings });
  return out;
}
