/**
 * screentime.md Cloud: the sync server (docs/cloud-sync.md).
 *
 * It stores sealed blobs for sync groups and never holds a key. A group is created by a device
 * that knows the group's sync key; the server keeps only a SHA-256 hash of the auth token
 * derived from it. File names are opaque HMACs, file metadata and bodies are AES-GCM sealed.
 *
 * D1 keeps groups, the file index and pairings; R2 keeps the blobs under `<group>/<hid>`.
 */

/** @typedef {{prepare(sql:string):D1Statement,batch(statements:D1Statement[]):Promise<{results:unknown[]}[]>}} D1 */
/** @typedef {{bind(...values:unknown[]):D1Statement,first():Promise<any>,all():Promise<{results:any[]}>,run():Promise<unknown>}} D1Statement */
/** @typedef {{put(key:string,value:ArrayBuffer):Promise<unknown>,get(key:string):Promise<{arrayBuffer():Promise<ArrayBuffer>}|null>,delete(keys:string|string[]):Promise<void>}} R2 */
/** @typedef {{DB:D1,BLOBS:R2}} Env */

const limits = {
  fileBytes: 8 * 1024 * 1024,
  groupBytes: 256 * 1024 * 1024,
  groupFiles: 20000,
  metaChars: 400,
  pairingChars: 400,
  pairingMs: 15 * 60000,
  listPage: 2000,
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

/** The group a request is authorized for, or null. @param {Request} request @param {Env} env */
async function authorize(request, env) {
  const m = /^Bearer ([0-9a-z]{26})\.([0-9a-z]{52})$/.exec(
    request.headers.get('authorization') ?? '',
  );
  if (!m?.[1] || !m[2]) return null;
  /** @type {{ auth_hash: string }|null} */
  const row = await env.DB.prepare('select auth_hash from groups where id = ?').bind(m[1]).first();
  return row && same(row.auth_hash, await sha256(m[2])) ? m[1] : null;
}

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
  const { group, token } = await body(request);
  if (typeof group !== 'string' || !idPattern.test(group)) return fail(400, 'Invalid group.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) return fail(400, 'Invalid token.');
  const hash = await sha256(token);
  /** @type {{ auth_hash: string }|null} */
  const existing = await env.DB.prepare('select auth_hash from groups where id = ?')
    .bind(group)
    .first();
  if (existing) return same(existing.auth_hash, hash) ? json({ ok: true }) : fail(409, 'Taken.');
  await env.DB.prepare(
    'insert into groups (id, auth_hash, seq, bytes, files, created_at) values (?, ?, 0, 0, 0, ?)',
  )
    .bind(group, hash, Date.now())
    .run();
  return json({ ok: true }, 201);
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
  if (usage.bytes - usage.old + data.byteLength > limits.groupBytes)
    return fail(507, 'This sync group is full.');
  if (isNew && usage.files >= limits.groupFiles) return fail(507, 'This sync group is full.');
  await env.BLOBS.put(`${group}/${hid}`, data);
  const [bumped] = await env.DB.batch([
    env.DB.prepare(
      'update groups set seq = seq + 1, bytes = bytes - ? + ?, files = files + ? where id = ? returning seq',
    ).bind(usage.old, data.byteLength, isNew ? 1 : 0, group),
    env.DB.prepare(
      `insert into files (group_id, hid, meta, size, seq, deleted, updated_at)
       values (?, ?, ?, ?, (select seq from groups where id = ?), 0, ?)
       on conflict (group_id, hid) do update set meta = excluded.meta, size = excluded.size,
         seq = excluded.seq, deleted = 0, updated_at = excluded.updated_at`,
    ).bind(group, hid, meta, data.byteLength, group, Date.now()),
  ]);
  const seq = /** @type {{seq:number}|undefined} */ (bumped?.results[0])?.seq ?? 0;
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

/** Everything of the group: blobs, index, pairings, the group itself.
 * @param {string} group @param {Env} env */
async function deleteGroup(group, env) {
  for (;;) {
    /** @type {{results:{ hid: string }[]}} */
    const { results } = await env.DB.prepare(
      'select hid from files where group_id = ? and deleted = 0 limit 500',
    )
      .bind(group)
      .all();
    if (!results.length) break;
    await env.BLOBS.delete(results.map((r) => `${group}/${r.hid}`));
    await env.DB.prepare(
      `update files set deleted = 1 where group_id = ? and hid in (${results.map(() => '?').join(',')})`,
    )
      .bind(group, ...results.map((r) => r.hid))
      .run();
  }
  await env.DB.batch([
    env.DB.prepare('delete from files where group_id = ?').bind(group),
    env.DB.prepare('delete from pairings where group_id = ?').bind(group),
    env.DB.prepare('delete from groups where id = ?').bind(group),
  ]);
  return json({ ok: true });
}

/** @param {Request} request @param {string} group @param {Env} env */
async function offerPairing(request, group, env) {
  const { id, blob } = await body(request);
  if (typeof id !== 'string' || !idPattern.test(id)) return fail(400, 'Invalid pairing.');
  if (typeof blob !== 'string' || !/^[0-9A-Z]+$/.test(blob) || blob.length > limits.pairingChars)
    return fail(400, 'Invalid pairing.');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('delete from pairings where expires_at < ?').bind(now),
    env.DB.prepare(
      'insert or replace into pairings (id, group_id, blob, expires_at) values (?, ?, ?, ?)',
    ).bind(id, group, blob, now + limits.pairingMs),
  ]);
  return json({ ok: true }, 201);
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
      if (claim?.[1] && method === 'POST') return await claimPairing(claim[1], env);

      const group = await authorize(request, env);
      if (!group) return fail(401, 'This device is no longer in the sync group.');
      if (path === '/v1/files' && method === 'GET') return await listFiles(url, group, env);
      if (path === '/v1/group' && method === 'DELETE') return await deleteGroup(group, env);
      if (path === '/v1/pairings' && method === 'POST')
        return await offerPairing(request, group, env);
      const file = /^\/v1\/files\/([0-9a-z]{26})$/.exec(path);
      if (file?.[1]) {
        if (method === 'PUT') return await putFile(request, group, file[1], env);
        if (method === 'GET') return await getFile(group, file[1], env);
        if (method === 'DELETE') return await deleteFile(group, file[1], env);
      }
      return fail(404, 'Not found.');
    } catch {
      return fail(500, 'Something went wrong. Try again later.');
    }
  },
};
