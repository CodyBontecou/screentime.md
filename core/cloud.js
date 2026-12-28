/** screentime.md Cloud: end-to-end encrypted sync (docs/cloud-sync.md).
 *
 * Every device in a sync group holds the same 32-byte sync key. Everything the server sees is
 * derived from it or sealed with it: the group id, the auth token, opaque file names and
 * AES-256-GCM blobs. The server never sees a device name, a date, an app or a minute of usage.
 *
 * The files are the same ones a sync folder holds (`devices/<id>/<date>.json`,
 * `settings/<id>.json`, see core/sync.js). Each device keeps a local mirror folder, pushes its
 * own files and pulls everyone else's, so a device still writes only its own files.
 *
 * Pure: hashing, AES-GCM, randomness, HTTP and file access come from the host. */
import { assertNoDemoText } from './demo.js';

/** Host primitives. `seal` returns ciphertext followed by the 16-byte GCM tag; `open` takes the
 * same and throws when the tag does not verify.
 * @typedef {{
 *   sha256:(data:Uint8Array)=>Promise<Uint8Array>,
 *   random:(length:number)=>Uint8Array,
 *   seal:(key:Uint8Array,nonce:Uint8Array,plain:Uint8Array,aad:Uint8Array)=>Promise<Uint8Array>,
 *   open:(key:Uint8Array,nonce:Uint8Array,sealed:Uint8Array,aad:Uint8Array)=>Promise<Uint8Array>,
 *   encode:(text:string)=>Uint8Array,
 *   decode:(bytes:Uint8Array)=>string,
 * }} CloudCrypto */
/** @typedef {{group:string,token:string,data:Uint8Array,name:Uint8Array}} CloudKeys */
/** @typedef {{hid:string,meta:string,size:number,version:number,deleted:boolean}} RemoteFile */
/** `pushed`: own path → hash of the text last uploaded. `pulled`: other path → server version.
 * @typedef {{cursor:number,pushed:Record<string,string>,pulled:Record<string,number>}} MirrorIndex */
/** @typedef {{
 *   list:(since:number)=>Promise<{files:RemoteFile[],cursor:number}>,
 *   put:(hid:string,meta:string,body:Uint8Array)=>Promise<number>,
 *   get:(hid:string)=>Promise<Uint8Array>,
 *   remove:(hid:string)=>Promise<void>,
 * }} CloudFiles */
/** @typedef {{
 *   own:()=>Promise<{path:string,text:string}[]>,
 *   write:(path:string,text:string)=>Promise<void>,
 *   remove:(path:string)=>Promise<void>,
 * }} MirrorFolder */
/** @typedef {{pushed:number,pulled:number,removed:number,failed:number}} MirrorResult */
/** Proof of a Pro purchase, checked by the server with the store that sold it. Apple: any
 * transaction id of the purchase. Google: the purchase token. `dev` works only on a local test
 * server.
 * @typedef {{store:'apple',transactionId:string}|{store:'google',productId:string,purchaseToken:string}|{store:'dev'}} PurchaseProof */
/** Minimal fetch, so core needs no environment types.
 * @typedef {(url:string,init:{method:string,headers:Record<string,string>,body?:Uint8Array|string})=>Promise<{ok:boolean,status:number,json:()=>Promise<unknown>,arrayBuffer:()=>Promise<ArrayBuffer>}>} FetchLike */

export const cloudBase = 'https://sync.screentime.md';
/** Same limits as cloud/worker.js. */
export const cloudLimits = { fileBytes: 8 * 1024 * 1024, groupBytes: 256 * 1024 * 1024 };
export const pairingMinutes = 15;

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const keyBytes = 32;
const checkBytes = 2;
const codeBytes = 10;
const nonceBytes = 12;
const formatByte = 1;

/** Crockford base32, upper case, no padding. @param {Uint8Array} bytes */
export function base32(bytes) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += alphabet.charAt((value << (5 - bits)) & 31);
  return out;
}

/** Reads what `base32` writes, forgiving case, dashes, spaces and I/L/O typed for 1/1/0.
 * @param {string} text @returns {Uint8Array|null} */
export function fromBase32(text) {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  /** @type {number[]} */
  const out = [];
  let bits = 0;
  let value = 0;
  for (const c of clean) {
    const i = alphabet.indexOf(c);
    if (i < 0) return null;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Uint8Array.from(out);
}

/** UTF-8 to text, for hosts without TextDecoder (Hermes). Invalid sequences become U+FFFD.
 * @param {Uint8Array} bytes */
export function fromUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i] ?? 0;
    const n = b < 0x80 ? 0 : b >= 0xf0 && b < 0xf8 ? 3 : b >= 0xe0 ? 2 : b >= 0xc2 ? 1 : -1;
    let cp = n === 0 ? b : n === 1 ? b & 0x1f : n === 2 ? b & 0x0f : b & 0x07;
    let ok = n >= 0 && i + n < bytes.length + (n === 0 ? 1 : 0);
    for (let k = 1; ok && k <= n; k++) {
      const c = bytes[i + k] ?? 0;
      if ((c & 0xc0) !== 0x80) ok = false;
      else cp = (cp << 6) | (c & 0x3f);
    }
    if (ok && n === 2 && (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff))) ok = false;
    if (ok && n === 3 && (cp < 0x10000 || cp > 0x10ffff)) ok = false;
    if (!ok) {
      out += '\ufffd';
      i++;
      continue;
    }
    out += String.fromCodePoint(cp);
    i += n + 1;
  }
  return out;
}

/** @param {Uint8Array} bytes */
export function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {Uint8Array[]} parts */
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** HMAC-SHA256 (RFC 2104) on the host's SHA-256.
 * @param {CloudCrypto} c @param {Uint8Array} key @param {Uint8Array} data */
export async function hmac(c, key, data) {
  const k = key.length > 64 ? await c.sha256(key) : key;
  const inner = new Uint8Array(64);
  const outer = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    inner[i] = (k[i] ?? 0) ^ 0x36;
    outer[i] = (k[i] ?? 0) ^ 0x5c;
  }
  return c.sha256(concat(outer, await c.sha256(concat(inner, data))));
}

/** Subkeys of the sync key: HKDF-Expand (RFC 5869) for one 32-byte block, with the sync key
 * (already uniform) as the pseudorandom key.
 * @param {CloudCrypto} c @param {Uint8Array} syncKey @returns {Promise<CloudKeys>} */
export async function cloudKeys(c, syncKey) {
  if (syncKey.length !== keyBytes) throw new Error('A sync key has 32 bytes.');
  /** @param {string} label */
  const expand = (label) =>
    hmac(c, syncKey, concat(c.encode(`screentime.md cloud v1 ${label}`), Uint8Array.of(1)));
  return {
    group: base32(await expand('group'))
      .slice(0, 26)
      .toLowerCase(),
    token: base32(await expand('auth')).toLowerCase(),
    data: await expand('data'),
    name: await expand('name'),
  };
}

/** @param {CloudCrypto} c */
export function newSyncKey(c) {
  const key = c.random(keyBytes);
  if (key.length !== keyBytes) throw new Error('No random bytes.');
  return key;
}

/** @param {string} text @param {number} size */
const groups = (text, size) => text.match(new RegExp(`.{1,${size}}`, 'g'))?.join('-') ?? '';

/** The sync key as a recovery key: 55 characters in groups of five, with a 2-byte checksum so a
 * typo is caught instead of joining a group that does not exist.
 * @param {CloudCrypto} c @param {Uint8Array} syncKey */
export async function recoveryKey(c, syncKey) {
  const check = (await c.sha256(syncKey)).subarray(0, checkBytes);
  return groups(base32(concat(syncKey, check)), 5);
}

/** @param {CloudCrypto} c @param {string} text @returns {Promise<Uint8Array|null>} */
export async function parseRecoveryKey(c, text) {
  const bytes = fromBase32(text);
  if (!bytes || bytes.length !== keyBytes + checkBytes) return null;
  const key = bytes.slice(0, keyBytes);
  const check = (await c.sha256(key)).subarray(0, checkBytes);
  return check.every((b, i) => b === bytes[keyBytes + i]) ? key : null;
}

/** A one-time code for adding a device: 16 characters (80 bits), shown as XXXX-XXXX-XXXX-XXXX.
 * @param {CloudCrypto} c */
export function newPairingCode(c) {
  return groups(base32(c.random(codeBytes)), 4);
}

/** Where a pairing code's sealed sync key is stored and the key that seals it. The server only
 * learns the lookup id; 80 bits make guessing the code from the sealed copy impractical.
 * @param {CloudCrypto} c @param {string} code @returns {Promise<{id:string,key:Uint8Array}|null>} */
export async function pairingSecrets(c, code) {
  const bytes = fromBase32(code);
  if (!bytes || bytes.length !== codeBytes) return null;
  const norm = base32(bytes);
  return {
    id: base32(await c.sha256(c.encode(`screentime.md pair id ${norm}`)))
      .slice(0, 26)
      .toLowerCase(),
    key: await c.sha256(c.encode(`screentime.md pair key ${norm}`)),
  };
}

/** @param {CloudCrypto} c @param {Uint8Array} key @param {Uint8Array} plain @param {string} aad */
async function sealBytes(c, key, plain, aad) {
  const nonce = c.random(nonceBytes);
  const sealed = await c.seal(key, nonce, plain, c.encode(aad));
  return concat(Uint8Array.of(formatByte), nonce, sealed);
}

/** @param {CloudCrypto} c @param {Uint8Array} key @param {Uint8Array} blob @param {string} aad */
async function openBytes(c, key, blob, aad) {
  if (blob.length < 1 + nonceBytes + 16 || blob[0] !== formatByte)
    throw new Error('Unknown cloud file format.');
  return c.open(
    key,
    blob.subarray(1, 1 + nonceBytes),
    blob.subarray(1 + nonceBytes),
    c.encode(aad),
  );
}

/** @param {CloudCrypto} c @param {string} code @param {Uint8Array} syncKey */
export async function sealPairing(c, code, syncKey) {
  const s = await pairingSecrets(c, code);
  if (!s) throw new Error('Invalid pairing code.');
  return { id: s.id, blob: base32(await sealBytes(c, s.key, syncKey, `pair:${s.id}`)) };
}

/** @param {CloudCrypto} c @param {string} code @param {string} blob @returns {Promise<Uint8Array>} */
export async function openPairing(c, code, blob) {
  const s = await pairingSecrets(c, code);
  const bytes = fromBase32(blob);
  if (!s || !bytes) throw new Error('Invalid pairing code.');
  const key = await openBytes(c, s.key, bytes, `pair:${s.id}`);
  if (key.length !== keyBytes) throw new Error('Invalid pairing code.');
  return key;
}

const pathPattern =
  /^(?:devices\/([a-z0-9-]{1,64})\/\d{4}-\d{2}-\d{2}\.json|settings\/([a-z0-9-]{1,64})\.json)$/;

/** The device a synced path belongs to, or null for anything that is not a sync file.
 * @param {string} path */
export function pathOwner(path) {
  const m = pathPattern.exec(path);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/** Opaque server name of a path: the same for every device in the group, meaningless to the
 * server. @param {CloudCrypto} c @param {CloudKeys} keys @param {string} path */
export async function cloudName(c, keys, path) {
  return base32(await hmac(c, keys.name, c.encode(path)))
    .slice(0, 26)
    .toLowerCase();
}

/** @param {CloudCrypto} c @param {CloudKeys} keys @param {string} path @param {string} text */
export async function sealFile(c, keys, path, text) {
  assertNoDemoText(text, 'uploaded to screentime.md Cloud');
  const hid = await cloudName(c, keys, path);
  return {
    hid,
    meta: base32(await sealBytes(c, keys.data, c.encode(path), `meta:${hid}`)).toLowerCase(),
    body: await sealBytes(c, keys.data, c.encode(text), `data:${hid}`),
  };
}

/** The path inside a listing entry, or null when it does not decrypt, is not a sync file, or
 * does not match its name (a server cannot relabel one device's file as another's).
 * @param {CloudCrypto} c @param {CloudKeys} keys @param {string} hid @param {string} meta */
export async function openMeta(c, keys, hid, meta) {
  try {
    const bytes = fromBase32(meta);
    if (!bytes) return null;
    const path = c.decode(await openBytes(c, keys.data, bytes, `meta:${hid}`));
    return pathOwner(path) && (await cloudName(c, keys, path)) === hid ? path : null;
  } catch {
    return null;
  }
}

/** @param {CloudCrypto} c @param {CloudKeys} keys @param {string} hid @param {Uint8Array} body */
export async function openFile(c, keys, hid, body) {
  return c.decode(await openBytes(c, keys.data, body, `data:${hid}`));
}

/** @returns {MirrorIndex} */
export function emptyIndex() {
  return { cursor: 0, pushed: {}, pulled: {} };
}

/** @param {unknown} value @returns {MirrorIndex} */
export function parseIndex(value) {
  const v = /** @type {Partial<MirrorIndex>|null} */ (
    value && typeof value === 'object' ? value : null
  );
  return {
    cursor: typeof v?.cursor === 'number' && v.cursor >= 0 ? v.cursor : 0,
    pushed: v?.pushed && typeof v.pushed === 'object' ? { ...v.pushed } : {},
    pulled: v?.pulled && typeof v.pulled === 'object' ? { ...v.pulled } : {},
  };
}

/** One mirror pass: upload this device's files that changed since the last upload, then fetch
 * every other device's files that changed on the server since the last pass. A file that fails
 * to download keeps the cursor where it was, so the next pass tries it again.
 * @param {{crypto:CloudCrypto,keys:CloudKeys,cloud:CloudFiles,folder:MirrorFolder,ownId:string,index:MirrorIndex}} o
 * @returns {Promise<{index:MirrorIndex,result:MirrorResult}>} */
export async function runMirror(o) {
  const { crypto: c, keys } = o;
  const index = parseIndex(o.index);
  /** @type {MirrorResult} */
  const result = { pushed: 0, pulled: 0, removed: 0, failed: 0 };
  for (const file of await o.folder.own()) {
    if (pathOwner(file.path) !== o.ownId) continue;
    const hash = hex(await c.sha256(c.encode(file.text)));
    if (index.pushed[file.path] === hash) continue;
    const sealed = await sealFile(c, keys, file.path, file.text);
    if (sealed.body.length > cloudLimits.fileBytes) {
      result.failed++;
      continue;
    }
    await o.cloud.put(sealed.hid, sealed.meta, sealed.body);
    index.pushed[file.path] = hash;
    result.pushed++;
  }
  const listing = await o.cloud.list(index.cursor);
  let retry = false;
  for (const entry of listing.files) {
    const path = await openMeta(c, keys, entry.hid, entry.meta);
    // Unreadable entries never become readable: skip them for good.
    if (!path) continue;
    const owner = pathOwner(path);
    if (!owner || owner === o.ownId) continue;
    if (entry.deleted) {
      if (path in index.pulled) {
        await o.folder.remove(path);
        delete index.pulled[path];
        result.removed++;
      }
      continue;
    }
    if (index.pulled[path] === entry.version) continue;
    try {
      const text = await openFile(c, keys, entry.hid, await o.cloud.get(entry.hid));
      await o.folder.write(path, text);
      index.pulled[path] = entry.version;
      result.pulled++;
    } catch {
      result.failed++;
      retry = true;
    }
  }
  if (!retry) index.cursor = listing.cursor;
  return { index, result };
}

/** Delete this device's files from the server (others keep theirs).
 * @param {CloudCrypto} c @param {CloudKeys} keys @param {CloudFiles} cloud @param {MirrorIndex} index */
export async function removeOwn(c, keys, cloud, index) {
  for (const path of Object.keys(index.pushed)) await cloud.remove(await cloudName(c, keys, path));
  return { ...index, pushed: {} };
}

/** After a key rotation the mirror starts over: every own file goes up again under the new key,
 * and the other devices' copies leave the mirror until those devices join the new group.
 * Returns the fresh index and the paths to remove from the mirror. @param {MirrorIndex} index */
export function rotatedMirror(index) {
  return { index: emptyIndex(), drop: Object.keys(parseIndex(index).pulled) };
}

/** True when the server turned a request down for good (400, 401, 409, 410…), so sending it
 * again can't help. A lost connection, a rate limit (429) or a server error (5xx) is not that:
 * the server may have done part of the work. @param {unknown} error */
export function refused(error) {
  return (
    error instanceof CloudError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

/** True when the server no longer knows this key's group: removed (401) or rotated (410). Leaving
 * then only has to forget the key. @param {unknown} error */
export function groupGone(error) {
  return error instanceof CloudError && (error.status === 401 || error.status === 410);
}

/** Delete another device's day files from the server (Devices › Delete files); every device then
 * drops its copies on its next pass. Its settings file stays: it holds the names it gave apps.
 * Returns the index without those files; the caller removes them from its mirror.
 * @param {CloudCrypto} c @param {CloudKeys} keys @param {CloudFiles} cloud @param {MirrorIndex} index
 * @param {string} id */
export async function removeDeviceDays(c, keys, cloud, index, id) {
  const pulled = { ...index.pulled };
  for (const path of Object.keys(pulled)) {
    if (pathOwner(path) !== id || !path.startsWith('devices/')) continue;
    await cloud.remove(await cloudName(c, keys, path));
    delete pulled[path];
  }
  return { ...index, pulled };
}

/** HTTP client for cloud/worker.js.
 * @param {FetchLike} fetch @param {string} base @param {CloudKeys} keys */
export function cloudClient(fetch, base, keys) {
  const auth = { authorization: `Bearer ${keys.group}.${keys.token}` };
  /** @param {string} method @param {string} path @param {{body?:Uint8Array|string,headers?:Record<string,string>,auth?:boolean}} [o] */
  const call = async (method, path, o = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(o.auth === false ? {} : auth), ...o.headers },
      ...(o.body === undefined ? {} : { body: o.body }),
    });
    if (!res.ok) {
      const body = /** @type {{error?:unknown}|null} */ (await res.json().catch(() => null));
      throw new CloudError(
        res.status,
        typeof body?.error === 'string'
          ? body.error
          : `screentime.md Cloud answered ${res.status}.`,
      );
    }
    return res;
  };
  const json = { 'content-type': 'application/json' };
  return {
    /** Create the group, or confirm it exists with this key. Creating one takes proof of Pro;
     * joining an existing group doesn't. @param {PurchaseProof|null} [proof] */
    async join(proof) {
      await call('POST', '/v1/groups', {
        body: JSON.stringify({ group: keys.group, token: keys.token, proof: proof ?? null }),
        headers: json,
        auth: false,
      });
    },
    /** Move the group to the keys of a new sync key (rotation): the server makes the new group
     * and deletes everything of this one. When an earlier try already went through but its
     * answer was lost, this group answers 410; the new one then exists, which ends it too.
     * @param {CloudKeys} next */
    async rotate(next) {
      try {
        await call('POST', '/v1/group/rotate', {
          body: JSON.stringify({ group: next.group, token: next.token }),
          headers: json,
        });
      } catch (error) {
        if (!(error instanceof CloudError) || error.status !== 410) throw error;
        await cloudClient(fetch, base, next)
          .join(null)
          .catch((joinError) => {
            // A new group that doesn't exist means the 410 stands; anything else is retried.
            throw refused(joinError) ? error : joinError;
          });
      }
    },
    /** Renew the group's Pro with a current purchase. @param {PurchaseProof} proof */
    async prove(proof) {
      await call('POST', '/v1/group/proof', { body: JSON.stringify({ proof }), headers: json });
    },
    /** @type {CloudFiles} */
    files: {
      async list(since) {
        const res = await call('GET', `/v1/files?since=${since}`);
        const body = /** @type {{files:RemoteFile[],cursor:number}} */ (await res.json());
        return { files: Array.isArray(body.files) ? body.files : [], cursor: body.cursor };
      },
      async put(hid, meta, body) {
        const res = await call('PUT', `/v1/files/${hid}`, {
          body,
          headers: { 'content-type': 'application/octet-stream', 'x-meta': meta },
        });
        return /** @type {{version:number}} */ (await res.json()).version;
      },
      async get(hid) {
        return new Uint8Array(await (await call('GET', `/v1/files/${hid}`)).arrayBuffer());
      },
      async remove(hid) {
        await call('DELETE', `/v1/files/${hid}`);
      },
    },
    /** @param {{id:string,blob:string}} pairing */
    async offer(pairing) {
      await call('POST', '/v1/pairings', { body: JSON.stringify(pairing), headers: json });
    },
    async destroy() {
      // A big group is deleted over several requests; ask again until the server says done.
      for (;;) {
        const body = /** @type {{done?:boolean}|null} */ (
          await (await call('DELETE', '/v1/group')).json().catch(() => null)
        );
        if (body?.done !== false) return;
      }
    },
  };
}

/** Claim a pairing code and return the sync key it carries.
 * @param {CloudCrypto} c @param {FetchLike} fetch @param {string} base @param {string} code */
export async function joinWithCode(c, fetch, base, code) {
  const s = await pairingSecrets(c, code);
  if (!s) throw new Error('That code is not 16 letters and digits. Check it and try again.');
  const res = await fetch(`${base}/v1/pairings/${s.id}/claim`, { method: 'POST', headers: {} });
  if (res.status === 404)
    throw new Error('That code has expired or was already used. Make a new one.');
  if (!res.ok) throw new CloudError(res.status, `screentime.md Cloud answered ${res.status}.`);
  const body = /** @type {{blob?:unknown}} */ (await res.json());
  if (typeof body.blob !== 'string') throw new Error('Invalid pairing code.');
  return openPairing(c, code, body.blob);
}

/** Run `fn`; when the server answers that the group's Pro has lapsed (402), renew it with a
 * current purchase and run `fn` once more.
 * @template T
 * @param {{prove:(proof:PurchaseProof)=>Promise<void>}} client
 * @param {()=>Promise<PurchaseProof|null>} proof
 * @param {()=>Promise<T>} fn
 * @returns {Promise<T>} */
export async function renewing(client, proof, fn) {
  try {
    return await fn();
  } catch (error) {
    if (!(error instanceof CloudError) || error.status !== 402) throw error;
    const current = await proof();
    if (!current) throw error;
    await client.prove(current);
    return fn();
  }
}

export class CloudError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
