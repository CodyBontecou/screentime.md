/** Client for the desktop app's localhost bridge (docs/sync-and-bridge.md). Every call
 * resolves; failures come back as values so callers can keep sessions queued. */

export const BRIDGE_URL = 'http://127.0.0.1:47615';
export const MAX_SESSIONS_PER_REQUEST = 5000;

/** @typedef {{id:string,domain:string,startMs:number,endMs:number,durationMs:number,endReason:string}} BridgeSession */
/** @typedef {{ok:true,version:string,pairing:boolean}|{ok:false}} BridgeStatus */
/** @typedef {'ok'|'unauthorized'|'unreachable'|'rejected'} SendResult */

/** @param {{fetch:typeof fetch,baseUrl?:string,timeoutMs?:number}} deps */
export function createBridge(deps) {
  const base = deps.baseUrl ?? BRIDGE_URL;
  const timeoutMs = deps.timeoutMs ?? 3000;

  /** @param {string} path @param {RequestInit} init
   * @returns {Promise<{status:number,body:unknown}|null>} null when the app is not reachable */
  async function call(path, init) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await deps.fetch(`${base}${path}`, {
        ...init,
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
      });
      /** @type {unknown} */
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { status: response.status, body };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** @param {string} token @param {unknown} [body] @returns {RequestInit} */
  const authed = (token, body) => ({
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  return {
    /** @returns {Promise<BridgeStatus>} */
    async status() {
      const res = await call('/v1/status', { method: 'GET' });
      const body = /** @type {{app?:unknown,version?:unknown,pairing?:unknown}|null} */ (res?.body);
      if (!res || res.status !== 200 || !body || body.app !== 'screentime.md') return { ok: false };
      return {
        ok: true,
        version: typeof body.version === 'string' ? body.version : '',
        pairing: body.pairing === true,
      };
    },

    /** @param {string} code @param {string} browser @param {string} name
     * @returns {Promise<{token:string}|{error:'rejected'|'unreachable'}>} */
    async pair(code, browser, name) {
      const res = await call('/v1/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, browser, name }),
      });
      if (!res) return { error: 'unreachable' };
      const token = /** @type {{token?:unknown}|null} */ (res.body)?.token;
      if (res.status === 200 && typeof token === 'string' && token) return { token };
      return { error: 'rejected' };
    },

    /** Send sessions in requests of at most 5,000. Returns the ids the app accepted and the
     * first failure, if any.
     * @param {string} token @param {string} browser @param {BridgeSession[]} sessions
     * @returns {Promise<{result:SendResult,sent:BridgeSession[]}>} */
    async sendSites(token, browser, sessions) {
      /** @type {BridgeSession[]} */
      const sent = [];
      for (let i = 0; i < sessions.length; i += MAX_SESSIONS_PER_REQUEST) {
        const chunk = sessions.slice(i, i + MAX_SESSIONS_PER_REQUEST);
        const res = await call('/v1/sites', authed(token, { browser, sessions: chunk }));
        if (!res) return { result: 'unreachable', sent };
        if (res.status === 401 || res.status === 403) return { result: 'unauthorized', sent };
        if (res.status !== 200) return { result: 'rejected', sent };
        sent.push(...chunk);
      }
      return { result: 'ok', sent };
    },

    /** @param {string} token
     * @returns {Promise<{result:'ok',domains:string[]}|{result:'unauthorized'|'unreachable'}>} */
    async excluded(token) {
      const res = await call('/v1/excluded', authed(token));
      if (!res) return { result: 'unreachable' };
      if (res.status === 401 || res.status === 403) return { result: 'unauthorized' };
      const domains = /** @type {{domains?:unknown}|null} */ (res.body)?.domains;
      if (res.status !== 200 || !Array.isArray(domains)) return { result: 'unreachable' };
      return { result: 'ok', domains: domains.filter((d) => typeof d === 'string') };
    },
  };
}

/** @typedef {ReturnType<typeof createBridge>} Bridge */
