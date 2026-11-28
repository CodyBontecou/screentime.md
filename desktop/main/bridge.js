import { createServer } from 'node:http';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { parseSiteSession } from './sites.js';

/** @typedef {import('./store.js').PairedBrowser} PairedBrowser */

export const bridgePort = 47615;
const allowedOrigin = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[A-Za-z0-9._-]+$/;
const maxBody = 4 * 1024 * 1024;
const maxSessions = 5000;
const pairingMs = 5 * 60000;
const browsers = new Set([
  'chrome',
  'edge',
  'brave',
  'firefox',
  'safari',
  'chromium',
  'opera',
  'vivaldi',
  'arc',
]);

/** @param {string} token */
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** Localhost-only HTTP bridge for browser extensions (docs/sync-and-bridge.md). */
export class Bridge {
  /** @param {{version:string,browsers:()=>PairedBrowser[],onPaired:(b:PairedBrowser)=>Promise<void>,onSessions:(browserId:string,sessions:import('./sites.js').SiteSession[])=>Promise<void>,excluded:()=>string[],port?:number,now?:()=>number}} options */
  constructor(options) {
    this.options = options;
    this.now = options.now ?? Date.now;
    /** @type {{code:string,expiresAt:number,attempts:number}|null} */
    this.pairing = null;
    this.server = createServer((req, res) => void this.handle(req, res));
    /** @type {string|null} */
    this.error = null;
  }

  /** @returns {Promise<void>} */
  listen() {
    return new Promise((resolve) => {
      this.server.once('error', (/** @type {NodeJS.ErrnoException} */ error) => {
        this.error =
          error.code === 'EADDRINUSE' ? 'Port 47615 is in use by another app.' : error.message;
        resolve();
      });
      this.server.listen(this.options.port ?? bridgePort, '127.0.0.1', () => resolve());
    });
  }

  close() {
    this.server.close();
  }

  /** Start a 5-minute pairing window with a fresh 6-digit code. */
  startPairing() {
    this.pairing = {
      code: String(randomInt(0, 1000000)).padStart(6, '0'),
      expiresAt: this.now() + pairingMs,
      attempts: 0,
    };
    return { code: this.pairing.code, expiresAt: this.pairing.expiresAt };
  }

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  async handle(req, res) {
    const origin = req.headers.origin ?? '';
    // Only extension origins (or no origin, e.g. Safari's native fetch) may call the bridge;
    // ordinary web pages can't, even though they could reach 127.0.0.1.
    if (origin && !allowedOrigin.test(origin)) return send(res, 403, { error: 'origin' });
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return send(res, 204, null);
    const host = req.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return send(res, 403, { error: 'host' });
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/v1/status')
        return send(res, 200, {
          app: 'screentime.md',
          version: this.options.version,
          pairing: !!this.pairing && this.pairing.expiresAt > this.now(),
        });
      if (req.method === 'POST' && url.pathname === '/v1/pair') return await this.pair(req, res);
      const paired = this.authorize(req);
      if (!paired) return send(res, 401, { error: 'unauthorized' });
      if (req.method === 'GET' && url.pathname === '/v1/excluded')
        return send(res, 200, { domains: this.options.excluded() });
      if (req.method === 'POST' && url.pathname === '/v1/sites') {
        const body = /** @type {any} */ (await readJson(req));
        if (!Array.isArray(body?.sessions) || body.sessions.length > maxSessions)
          return send(res, 400, { error: 'sessions' });
        const sessions = body.sessions
          .map((/** @type {unknown} */ s) => parseSiteSession(s, paired.browser))
          .filter((/** @type {unknown} */ s) => s !== null);
        await this.options.onSessions(paired.id, sessions);
        return send(res, 200, { accepted: sessions.length });
      }
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      return send(res, error instanceof BodyError ? 413 : 400, { error: 'bad request' });
    }
  }

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  async pair(req, res) {
    const body = /** @type {any} */ (await readJson(req));
    const p = this.pairing;
    if (!p || p.expiresAt <= this.now()) return send(res, 403, { error: 'not pairing' });
    // Five wrong guesses end the window.
    if (++p.attempts > 5) {
      this.pairing = null;
      return send(res, 403, { error: 'too many attempts' });
    }
    const code = String(body?.code ?? '');
    if (code.length !== 6 || !timingSafeEqual(Buffer.from(code), Buffer.from(p.code)))
      return send(res, 403, { error: 'wrong code' });
    const browser = browsers.has(String(body?.browser)) ? String(body.browser) : 'chromium';
    const token = randomBytes(32).toString('hex');
    this.pairing = null;
    await this.options.onPaired({
      id: randomBytes(8).toString('hex'),
      browser,
      name: String(body?.name ?? browser).slice(0, 60),
      tokenHash: hashToken(token),
      pairedAt: new Date(this.now()).toISOString(),
      lastSeen: null,
    });
    return send(res, 200, { token });
  }

  /** @param {import('node:http').IncomingMessage} req */
  authorize(req) {
    const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    if (!match?.[1]) return null;
    const hash = Buffer.from(hashToken(match[1]));
    return (
      this.options.browsers().find((b) => {
        const known = Buffer.from(b.tokenHash);
        return known.length === hash.length && timingSafeEqual(known, hash);
      }) ?? null
    );
  }
}

class BodyError extends Error {}

/** @param {import('node:http').IncomingMessage} req */
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (/** @type {Buffer} */ c) => {
      size += c.length;
      if (size > maxBody) {
        reject(new BodyError('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} body */
function send(res, status, body) {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  if (body === null) return void res.end();
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}
