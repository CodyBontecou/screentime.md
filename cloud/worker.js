/**
 * screentime.md Cloud: the sync server (docs/cloud-sync.md).
 *
 * It stores sealed blobs for sync groups and never holds a key. A group is created by a device
 * that knows the group's sync key; the server keeps only a SHA-256 hash of the auth token
 * derived from it. File names are opaque HMACs, file metadata and bodies are AES-GCM sealed.
 *
 * D1 keeps groups, the file index and pairings; R2 keeps the blobs under `<group>/<hid>`.
 *
 * Starting a group takes a current Pro purchase, checked with the store (cloud/stores.js). The
 * server keeps only when that purchase ends and a keyed hash of its id (to cap groups per
 * purchase). Once it has ended, uploads and pairings stop until a device sends new proof.
 *
 * A cron trigger (wrangler.jsonc) runs `scheduled`: it deletes groups whose Pro ended more than
 * 30 days ago, with everything they stored, and expired pairings.
 */
import { ProofError, parseProof, verifyProof } from './stores.js';

/** @typedef {{prepare(sql:string):D1Statement,batch(statements:D1Statement[]):Promise<{results:unknown[]}[]>}} D1 */
/** @typedef {{bind(...values:unknown[]):D1Statement,first():Promise<any>,all():Promise<{results:any[]}>,run():Promise<unknown>}} D1Statement */
/** @typedef {{put(key:string,value:ArrayBuffer):Promise<unknown>,get(key:string):Promise<{arrayBuffer():Promise<ArrayBuffer>}|null>,delete(keys:string|string[]):Promise<void>}} R2 */
/** @typedef {{limit(options:{key:string}):Promise<{success:boolean}>}} RateLimit */
/** `PURCHASE_SECRET` keys the purchase hashes. `RATE` limits the unauthenticated and store-calling
 * requests per IP. `storeFetch` replaces fetch for the store APIs in tests.
 * @typedef {import('./stores.js').StoreEnv & {DB:D1,BLOBS:R2,PURCHASE_SECRET?:string,RATE?:RateLimit,storeFetch?:import('./stores.js').Fetch}} Env */
/** @typedef {{id:string,paidUntil:number|null,purchase:string}} Group */

const limits = {
  fileBytes: 8 * 1024 * 1024,
  groupBytes: 256 * 1024 * 1024,
  groupFiles: 20000,
  metaChars: 400,
  pairingChars: 400,
  pairingMs: 15 * 60000,
  listPage: 2000,
  groupsPerPurchase: 3,
  // Open pairing codes per group at a time.
  pairingsPerGroup: 5,
  // Matches the apps' grace for a missed store check.
  graceMs: 3 * 86400000,
  // A group whose Pro ended this long ago is deleted (docs/cloud-sync.md).
  retentionMs: 30 * 86400000,
  // Groups deleted per scheduled run, to stay within a run's subrequests; the next run goes on.
  purgePerRun: 5,
  // Batches of 500 blobs one delete request or whole purge run handles (2 subrequests each, so
  // about 20 plus a few: within the Workers free plan's 50 subrequests).
  deleteBatches: 10,
};
const idPattern = /^[0-9a-z]{26}$/;
const tokenPattern = /^[0-9a-z]{52}$/;
const metaPattern = /^[0-9a-z]+$/;

/** @param {unknown} body @param {number} [status] */
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
/** @param {number} status @param {string} error */
const fail = (status, error) => json({ error }, status);

/** @param {string} text */
async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {string} a @param {string} b */
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The group a request is authorized for; `moved` when its key was replaced (rotation); null
 * otherwise. @param {Request} request @param {Env} env @returns {Promise<Group|'moved'|null>} */
async function authorize(request, env) {
  const m = /^Bearer ([0-9a-z]{26})\.([0-9a-z]{52})$/.exec(
    request.headers.get('authorization') ?? '',
  );
  if (!m?.[1] || !m[2]) return null;
  // A replaced key stops working at once, even while its group's data is still being deleted.
  /** @type {{ auth_hash: string, paid_until: number|null, purchase: string, replaced: number }|null} */
  const row = await env.DB.prepare(
    `select auth_hash, paid_until, purchase,
       exists (select 1 from moved where id = ?1) as replaced from groups where id = ?1`,
  )
    .bind(m[1])
    .first();
  if (row?.replaced) return 'moved';
  if (!row) return (await moved(m[1], env)) ? 'moved' : null;
  return same(row.auth_hash, await sha256(m[2]))
    ? { id: m[1], paidUntil: row.paid_until, purchase: row.purchase }
    : null;
}

/** Whether a group id was replaced by a key rotation. @param {string} id @param {Env} env */
async function moved(id, env) {
  return !!(await env.DB.prepare('select 1 as x from moved where id = ?').bind(id).first());
}
const movedError = () =>
  fail(
    410,
    'The sync key was changed on another device. Stop cloud sync here, then join again with a code from one of your devices.',
  );

/** @param {Group} group */
const lapsed = (group) => group.paidUntil !== null && group.paidUntil + limits.graceMs < Date.now();
const lapsedError = () =>
  fail(402, 'Pro has ended for this sync group. Open screentime.md with Pro to renew it.');

/** False when this IP made too many such requests lately. @param {Request} request
 * @param {Env} env @param {string} kind */
async function allowed(request, env, kind) {
  if (!env.RATE) return true;
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  return (await env.RATE.limit({ key: `${kind}:${ip}` })).success;
}
const slowDown = () => fail(429, 'Too many requests. Try again in a minute.');

/** The response, with what the store check noticed in `x-store-warning` (read by the deploy
 * smoke test). @param {Response} response @param {string[]} warnings */
function warned(response, warnings) {
  if (warnings.length) response.headers.set('x-store-warning', warnings.join(' '));
  return response;
}

/** Check a purchase with its store. Returns its end and the keyed hash the group keeps, or an
 * error response. @param {unknown} value @param {Env} env @param {string[]} warnings
 * @returns {Promise<{paidUntil:number|null,purchase:string}|Response>} */
async function checkPurchase(value, env, warnings) {
  const proof = parseProof(value);
  if (!proof) return fail(402, 'screentime.md Cloud is part of Pro.');
  try {
    const p = await verifyProof(proof, env, env.storeFetch ?? ((u, i) => fetch(u, i)), warnings);
    if (p.id === 'dev') return { paidUntil: p.expiresAt, purchase: 'dev' };
    if (!env.PURCHASE_SECRET)
      return fail(503, 'Purchase checks are not set up on this server yet.');
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.PURCHASE_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(p.id));
    const purchase = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    );
    return { paidUntil: p.expiresAt, purchase };
  } catch (error) {
    if (error instanceof ProofError) return fail(error.status, error.message);
    throw error;
  }
}

/** A purchase may back a few groups at once; test groups (`dev`) aren't counted.
 * @param {string} purchase @param {string} group @param {Env} env */
async function overCap(purchase, group, env) {
  if (purchase === 'dev') return false;
  /** @type {{ n: number }|null} */
  const row = await env.DB.prepare(
    'select count(*) as n from groups where purchase = ? and id != ?',
  )
    .bind(purchase, group)
    .first();
  return (row?.n ?? 0) >= limits.groupsPerPurchase;
}
const capError = () =>
  fail(
    403,
    `This purchase already has ${limits.groupsPerPurchase} sync groups. Delete one (Delete cloud data) first.`,
  );

/** @param {Request} request */
async function body(request) {
  try {
    return /** @type {Record<string,unknown>} */ (await request.json());
  } catch {
    return {};
  }
}

/** @param {Request} request @param {Env} env */
async function createGroup(request, env) {
  const { group, token, proof } = await body(request);
  if (typeof group !== 'string' || !idPattern.test(group)) return fail(400, 'Invalid group.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) return fail(400, 'Invalid token.');
  const hash = await sha256(token);
  /** @type {{ auth_hash: string }|null} */
  const existing = await env.DB.prepare('select auth_hash from groups where id = ?')
    .bind(group)
    .first();
  // An old key (or its recovery key) can't bring a rotated group back.
  if (!existing && (await moved(group, env))) return movedError();
  // Joining a group needs only its key: the purchase that started it covers it.
  if (existing) return same(existing.auth_hash, hash) ? json({ ok: true }) : fail(409, 'Taken.');
  if (!(await allowed(request, env, 'create'))) return slowDown();
  /** @type {string[]} */
  const warnings = [];
  const paid = await checkPurchase(proof, env, warnings);
  if (paid instanceof Response) return warned(paid, warnings);
  if (await overCap(paid.purchase, group, env)) return warned(capError(), warnings);
  await env.DB.prepare(
    `insert into groups (id, auth_hash, seq, bytes, files, created_at, paid_until, purchase)
     values (?, ?, 0, 0, 0, ?, ?, ?)`,
  )
    .bind(group, hash, Date.now(), paid.paidUntil, paid.purchase)
    .run();
  return warned(json({ ok: true, paidUntil: paid.paidUntil }, 201), warnings);
}

/** Renew a group with a current purchase (a renewed subscription, or another device's Pro).
 * @param {Request} request @param {Group} group @param {Env} env */
async function renewGroup(request, group, env) {
  if (!(await allowed(request, env, 'proof'))) return slowDown();
  /** @type {string[]} */
  const warnings = [];
  const paid = await checkPurchase((await body(request)).proof, env, warnings);
  if (paid instanceof Response) return warned(paid, warnings);
  if (await overCap(paid.purchase, group.id, env)) return warned(capError(), warnings);
  await env.DB.prepare('update groups set paid_until = ?, purchase = ? where id = ?')
    .bind(paid.paidUntil, paid.purchase, group.id)
    .run();
  return warned(json({ ok: true, paidUntil: paid.paidUntil }), warnings);
}

/** Move the group to a new sync key (docs/cloud-sync.md, "Changing the key"): create the new
 * group with the same purchase and paid-until, remember the old id, then delete everything the
 * old group stored. Devices still on the old key then get 410 instead of reading on. The new
 * group replaces the old one, so it takes no purchase check and doesn't count against the cap.
 * Sending the same new key again finishes a rotation that was cut off.
 * @param {Request} request @param {Group} group @param {Env} env */
async function rotateGroup(request, group, env) {
  const { group: next, token } = await body(request);
  if (typeof next !== 'string' || !idPattern.test(next) || next === group.id)
    return fail(400, 'Invalid group.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) return fail(400, 'Invalid token.');
  if (!(await allowed(request, env, 'create'))) return slowDown();
  const hash = await sha256(token);
  /** @type {{ auth_hash: string }|null} */
  const existing = await env.DB.prepare('select auth_hash from groups where id = ?')
    .bind(next)
    .first();
  if (existing ? !same(existing.auth_hash, hash) : await moved(next, env))
    return fail(409, 'Taken.');
  await env.DB.batch([
    env.DB.prepare(
      `insert into groups (id, auth_hash, seq, bytes, files, created_at, paid_until, purchase)
       values (?, ?, 0, 0, 0, ?, ?, ?) on conflict (id) do nothing`,
    ).bind(next, hash, Date.now(), group.paidUntil, group.purchase),
    env.DB.prepare(
      'insert into moved (id, moved_at) values (?, ?) on conflict (id) do nothing',
    ).bind(group.id, Date.now()),
  ]);
  // The old key is already refused. Deleting its data may stop halfway (or take several steps);
  // the scheduled purge finishes it.
  let done = false;
  try {
    done = await deleteGroupStep(group.id, env);
  } catch {
    // Left for the purge.
  }
  return json({ ok: true, paidUntil: group.paidUntil, done }, 201);
}

/** @param {URL} url @param {string} group @param {Env} env */
async function listFiles(url, group, env) {
  const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
  /** @type {{results:{ hid: string, meta: string, size: number, seq: number, deleted: number }[]}} */
  const { results } = await env.DB.prepare(
    'select hid, meta, size, seq, deleted from files where group_id = ? and seq > ? order by seq limit ?',
  )
    .bind(group, since, limits.listPage)
    .all();
  const last = results.at(-1)?.seq;
  // A full page means more may follow: the client lists again from the cursor next pass.
  return json({
    files: results.map((r) => ({
      hid: r.hid,
      meta: r.meta,
      size: r.size,
      version: r.seq,
      deleted: r.deleted === 1,
    })),
    cursor: last ?? since,
  });
}

/** @param {Request} request @param {string} group @param {string} hid @param {Env} env */
async function putFile(request, group, hid, env) {
  const meta = request.headers.get('x-meta') ?? '';
  if (!metaPattern.test(meta) || meta.length > limits.metaChars) return fail(400, 'Invalid meta.');
  const data = await request.arrayBuffer();
  if (data.byteLength > limits.fileBytes) return fail(413, 'File too large.');
  /** @type {{ bytes: number, files: number, old: number, deleted: number | null }|null} */
  const usage = await env.DB.prepare(
    `select g.bytes as bytes, g.files as files, coalesce(f.size, 0) as old, f.deleted as deleted
     from groups g left join files f on f.group_id = g.id and f.hid = ? where g.id = ?`,
  )
    .bind(hid, group)
    .first();
  if (!usage) return fail(401, 'Unknown group.');
  const isNew = usage.deleted === null || usage.deleted === 1;
  const full = () => fail(507, 'This sync group is full.');
  // A quick check first, so a full group gets no blob; the update below enforces it for real.
  if (usage.bytes - usage.old + data.byteLength > limits.groupBytes) return full();
  if (isNew && usage.files >= limits.groupFiles) return full();
  await env.BLOBS.put(`${group}/${hid}`, data);
  // One transaction: the group's totals move only if the file still fits, measured against
  // the totals and the old size at that moment, so concurrent uploads can't overshoot the cap.
  // The file row is written only when that update was (changes()).
  const live = 'from files where group_id = ?1 and hid = ?2 and deleted = 0';
  const old = `coalesce((select size ${live}), 0)`;
  const added = `(case when exists (select 1 ${live}) then 0 else 1 end)`;
  const [bumped] = await env.DB.batch([
    env.DB.prepare(
      `update groups set seq = seq + 1, bytes = bytes - ${old} + ?3, files = files + ${added}
       where id = ?1 and bytes - ${old} + ?3 <= ?4 and files + ${added} <= ?5 returning seq`,
    ).bind(group, hid, data.byteLength, limits.groupBytes, limits.groupFiles),
    env.DB.prepare(
      `insert into files (group_id, hid, meta, size, seq, deleted, updated_at)
       select ?1, ?2, ?3, ?4, seq, 0, ?5 from groups where id = ?1 and changes() > 0
       on conflict (group_id, hid) do update set meta = excluded.meta, size = excluded.size,
         seq = excluded.seq, deleted = 0, updated_at = excluded.updated_at`,
    ).bind(group, hid, meta, data.byteLength, Date.now()),
  ]);
  const seq = /** @type {{seq:number}|undefined} */ (bumped?.results[0])?.seq;
  if (seq === undefined) {
    // Another upload took the space meanwhile. A new file's blob has no row: drop it.
    if (isNew) await env.BLOBS.delete(`${group}/${hid}`);
    return full();
  }
  return json({ version: seq });
}

/** @param {string} group @param {string} hid @param {Env} env */
async function getFile(group, hid, env) {
  /** @type {{ deleted: number }|null} */
  const row = await env.DB.prepare('select deleted from files where group_id = ? and hid = ?')
    .bind(group, hid)
    .first();
  const blob = row && row.deleted === 0 ? await env.BLOBS.get(`${group}/${hid}`) : null;
  if (!blob) return fail(404, 'Not found.');
  return new Response(await blob.arrayBuffer(), {
    headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
  });
}

/** Deleting keeps a tombstone row so other devices drop their copy on their next pass.
 * @param {string} group @param {string} hid @param {Env} env */
async function deleteFile(group, hid, env) {
  /** @type {{ size: number, deleted: number }|null} */
  const row = await env.DB.prepare('select size, deleted from files where group_id = ? and hid = ?')
    .bind(group, hid)
    .first();
  if (!row || row.deleted === 1) return json({ ok: true });
  await env.BLOBS.delete(`${group}/${hid}`);
  await env.DB.batch([
    env.DB.prepare(
      'update groups set seq = seq + 1, bytes = bytes - ?, files = files - 1 where id = ?',
    ).bind(row.size, group),
    env.DB.prepare(
      `update files set deleted = 1, size = 0, seq = (select seq from groups where id = ?),
       updated_at = ? where group_id = ? and hid = ?`,
    ).bind(group, Date.now(), group, hid),
  ]);
  return json({ ok: true });
}

/** Everything of the group: blobs, index, pairings, the group itself. A request deletes at most
 * `limits.deleteBatches` batches of blobs, to stay within the Worker's subrequest limit; when
 * files remain it answers `{done:false}` and the caller asks again.
 * @param {string} group @param {Env} env
 * @param {{batches:number}} [budget] batches left, shared by the groups of one run
 * @returns {Promise<boolean>} whether the group is gone */
async function deleteGroupStep(group, env, budget = { batches: limits.deleteBatches }) {
  for (;;) {
    if (budget.batches <= 0) return false;
    budget.batches--;
    /** @type {{results:{ hid: string }[]}} */
    const { results } = await env.DB.prepare(
      'select hid from files where group_id = ? and deleted = 0 limit 500',
    )
      .bind(group)
      .all();
    if (!results.length) break;
    await env.BLOBS.delete(results.map((r) => `${group}/${r.hid}`));
    // One bound value however many files: D1 allows only 100 per statement.
    await env.DB.prepare(
      `update files set deleted = 1 where group_id = ?1
         and hid in (select value from json_each(?2))`,
    )
      .bind(group, JSON.stringify(results.map((r) => r.hid)))
      .run();
  }
  await env.DB.batch([
    env.DB.prepare('delete from files where group_id = ?').bind(group),
    env.DB.prepare('delete from pairings where group_id = ?').bind(group),
    env.DB.prepare('delete from groups where id = ?').bind(group),
  ]);
  return true;
}

/** @param {string} group @param {Env} env */
async function deleteGroup(group, env) {
  return json({ ok: true, done: await deleteGroupStep(group, env) });
}

/** @param {Request} request @param {string} group @param {Env} env */
async function offerPairing(request, group, env) {
  const { id, blob } = await body(request);
  if (typeof id !== 'string' || !idPattern.test(id)) return fail(400, 'Invalid pairing.');
  if (typeof blob !== 'string' || !/^[0-9A-Z]+$/.test(blob) || blob.length > limits.pairingChars)
    return fail(400, 'Invalid pairing.');
  if (!(await allowed(request, env, 'offer'))) return slowDown();
  const now = Date.now();
  // At most a few open codes per group, counted in the same statement that adds one.
  const [, added] = await env.DB.batch([
    env.DB.prepare('delete from pairings where expires_at < ?').bind(now),
    env.DB.prepare(
      `insert into pairings (id, group_id, blob, expires_at)
       select ?1, ?2, ?3, ?4 where (select count(*) from pairings
         where group_id = ?2 and id != ?1 and expires_at >= ?5) < ?6
       on conflict (id) do update set blob = excluded.blob, expires_at = excluded.expires_at
         where pairings.group_id = excluded.group_id
       returning id`,
    ).bind(id, group, blob, now + limits.pairingMs, now, limits.pairingsPerGroup),
  ]);
  if (!added?.results.length) {
    // The id may belong to another group's open pairing, which is never overwritten.
    const taken = await env.DB.prepare(
      'select 1 as taken from pairings where id = ? and group_id != ?',
    )
      .bind(id, group)
      .first();
    if (taken) return fail(409, 'Pairing code already in use.');
  }
  if (!added?.results.length)
    return fail(429, 'Too many open pairing codes. Use one or wait 15 minutes.');
  return json({ ok: true }, 201);
}

/** Retention: delete groups whose Pro ended more than 30 days ago (a few per run, oldest
 * first) and expired pairings. Lifetime groups (`paid_until` null) stay.
 * @param {Env} env @param {number} now @returns {Promise<{groups:number}>} */
export async function purge(env, now) {
  await env.DB.prepare('delete from pairings where expires_at < ?').bind(now).run();
  /** @type {{results:{ id: string }[]}} */
  const { results } = await env.DB.prepare(
    `select id from groups where id in (select id from moved)
       or (paid_until is not null and paid_until < ?)
     order by (id in (select id from moved)) desc, paid_until limit ?`,
  )
    .bind(now - limits.retentionMs, limits.purgePerRun)
    .all();
  // One budget for the whole run, so it stays within the subrequest limit however many groups.
  const budget = { batches: limits.deleteBatches };
  for (const { id } of results) {
    if (budget.batches <= 0) break;
    await deleteGroupStep(id, env, budget);
  }
  return { groups: results.length };
}

/** Single use: the pairing is gone once claimed. @param {string} id @param {Env} env */
async function claimPairing(id, env) {
  /** @type {{ blob: string }|null} */
  const row = await env.DB.prepare(
    'delete from pairings where id = ? and expires_at >= ? returning blob',
  )
    .bind(id, Date.now())
    .first();
  return row ? json({ blob: row.blob }) : fail(404, 'Expired or already used.');
}

export default {
  /** @param {Request} request @param {Env} env @returns {Promise<Response>} */
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    try {
      if (path === '/v1/status' && method === 'GET') return json({ app: 'screentime.md cloud' });
      if (path === '/v1/groups' && method === 'POST') return await createGroup(request, env);
      const claim = /^\/v1\/pairings\/([0-9a-z]{26})\/claim$/.exec(path);
      if (claim?.[1] && method === 'POST')
        return (await allowed(request, env, 'claim'))
          ? await claimPairing(claim[1], env)
          : slowDown();

      const group = await authorize(request, env);
      if (group === 'moved') return movedError();
      if (!group) return fail(401, 'This device is no longer in the sync group.');
      const id = group.id;
      // Reading and deleting keep working after Pro ends; adding data doesn't.
      if (path === '/v1/files' && method === 'GET') return await listFiles(url, id, env);
      if (path === '/v1/group' && method === 'DELETE') return await deleteGroup(id, env);
      if (path === '/v1/group/proof' && method === 'POST')
        return await renewGroup(request, group, env);
      if (path === '/v1/group/rotate' && method === 'POST')
        return await rotateGroup(request, group, env);
      if (path === '/v1/pairings' && method === 'POST')
        return lapsed(group) ? lapsedError() : await offerPairing(request, id, env);
      const file = /^\/v1\/files\/([0-9a-z]{26})$/.exec(path);
      if (file?.[1]) {
        if (method === 'PUT')
          return lapsed(group) ? lapsedError() : await putFile(request, id, file[1], env);
        if (method === 'GET') return await getFile(id, file[1], env);
        if (method === 'DELETE') return await deleteFile(id, file[1], env);
      }
      return fail(404, 'Not found.');
    } catch {
      return fail(500, 'Something went wrong. Try again later.');
    }
  },

  /** The cron trigger. @param {{scheduledTime:number}} controller @param {Env} env */
  async scheduled(controller, env) {
    await purge(env, controller.scheduledTime);
  },
};
