/** A stand-in for the screentime.md Cloud server inside the app, used only while sample data is
 * showing (client/env.js: QA builds with EXPO_PUBLIC_SAMPLE_DATA=1). It keeps groups in memory and
 * speaks the few endpoints cloud/worker.js does, so Start, Sync and Change key can be tried and
 * tested on a simulator without a network or a real purchase. Nothing leaves the phone. */

/** @typedef {{token:string,files:Map<string,{meta:string,body:Uint8Array,version:number,deleted:boolean}>,seq:number}} Group */

const groups = /** @type {Map<string,Group>} */ (new Map());
/** Groups whose key was changed: they answer 410. */
const moved = new Set();

/** @param {number} status @param {unknown} [body] @param {Uint8Array} [bytes] */
function reply(status, body = {}, bytes = new Uint8Array()) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    arrayBuffer: async () =>
      /** @type {ArrayBuffer} */ (
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
      ),
  };
}

/** @param {Uint8Array|string|undefined} body @returns {Record<string,string>} */
function parse(body) {
  try {
    return JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
  } catch {
    return {};
  }
}

/** @type {import('../core/cloud.js').FetchLike} */
export async function sampleCloudFetch(url, init) {
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  const route = path.split('?')[0] ?? '';
  const body = parse(init.body);
  const newGroup = () => ({ token: body.token ?? '', files: new Map(), seq: 0 });
  if (init.method === 'POST' && route === '/v1/groups') {
    const id = body.group ?? '';
    if (moved.has(id)) return reply(410, { error: 'The sync key was changed.' });
    const have = groups.get(id);
    if (have) return reply(have.token === body.token ? 200 : 409);
    groups.set(id, newGroup());
    return reply(201);
  }
  if (route.startsWith('/v1/pairings/')) return reply(404);
  const [id, token] = (init.headers['authorization'] ?? '').replace('Bearer ', '').split('.');
  if (id && moved.has(id))
    return reply(410, { error: 'The sync key was changed on another device.' });
  const group = id ? groups.get(id) : undefined;
  if (!id || !group || group.token !== token) return reply(401, { error: 'Unauthorized.' });
  if (init.method === 'POST' && route === '/v1/group/rotate') {
    const next = body.group ?? '';
    if (groups.has(next)) return reply(409);
    groups.set(next, newGroup());
    groups.delete(id);
    moved.add(id);
    return reply(201);
  }
  if (init.method === 'POST') return reply(route === '/v1/pairings' ? 201 : 200, {});
  if (init.method === 'DELETE' && route === '/v1/group') {
    groups.delete(id);
    return reply(200);
  }
  if (route === '/v1/files' && init.method === 'GET') {
    const since = Number(new URLSearchParams(path.split('?')[1] ?? '').get('since')) || 0;
    const files = [...group.files]
      .filter(([, f]) => f.version > since)
      .map(([hid, f]) => ({
        hid,
        meta: f.meta,
        size: f.body.length,
        version: f.version,
        deleted: f.deleted,
      }));
    return reply(200, { files, cursor: group.seq });
  }
  const hid = route.replace('/v1/files/', '');
  if (init.method === 'PUT') {
    const version = ++group.seq;
    const raw = init.body;
    const bytes =
      typeof raw === 'string' ? new TextEncoder().encode(raw) : (raw ?? new Uint8Array());
    group.files.set(hid, {
      meta: init.headers['x-meta'] ?? '',
      body: bytes,
      version,
      deleted: false,
    });
    return reply(200, { version });
  }
  const file = group.files.get(hid);
  if (!file) return reply(404);
  if (init.method === 'DELETE') {
    file.deleted = true;
    file.version = ++group.seq;
    file.body = new Uint8Array();
    return reply(200);
  }
  return reply(200, {}, file.body);
}
