import { join } from 'node:path';
import { dateKey } from '../shared/core/days.js';
import { list, readText, writeAtomic } from './store.js';

/** @typedef {{id:string,browser:string,domain:string,startMs:number,endMs:number,durationMs:number,endReason:string}} SiteSession */

const domainPattern = /^[a-z0-9.-]{1,253}$/;
const dayMs = 24 * 3600000;

/** Validate one session from a browser extension (see docs/sync-and-bridge.md).
 * @param {unknown} value @param {string} browser @returns {SiteSession|null} */
export function parseSiteSession(value, browser) {
  if (!value || typeof value !== 'object') return null;
  const v = /** @type {Record<string,unknown>} */ (value);
  const startMs = Number(v.startMs),
    endMs = Number(v.endMs);
  const domain = typeof v.domain === 'string' ? v.domain.toLowerCase() : '';
  if (
    typeof v.id !== 'string' ||
    v.id.length < 1 ||
    v.id.length > 128 ||
    !domainPattern.test(domain) ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs ||
    endMs - startMs > dayMs
  )
    return null;
  return {
    id: v.id,
    browser,
    domain,
    startMs,
    endMs,
    durationMs: endMs - startMs,
    endReason: typeof v.endReason === 'string' ? v.endReason.slice(0, 40) : 'unknown',
  };
}

/** Browser site sessions received over the bridge, one file per local day, keyed by session
 * id so re-sent sessions replace the earlier copy. */
export class SiteStore {
  /** @param {string} dir */
  constructor(dir) {
    this.dir = join(dir, 'sites');
  }
  /** @param {string} date */
  file(date) {
    return join(this.dir, `${date}.json`);
  }
  /** @param {string} date @returns {Promise<Record<string,SiteSession>>} */
  async day(date) {
    try {
      return JSON.parse((await readText(this.file(date))) ?? '{}');
    } catch {
      return {};
    }
  }
  /** @param {SiteSession[]} sessions @returns {Promise<string[]>} dates touched */
  async add(sessions) {
    /** @type {Map<string,SiteSession[]>} */
    const byDate = new Map();
    for (const s of sessions) {
      const date = dateKey(new Date(s.startMs));
      byDate.set(date, [...(byDate.get(date) ?? []), s]);
    }
    for (const [date, items] of byDate) {
      const current = await this.day(date);
      for (const s of items) current[s.id] = s;
      await writeAtomic(this.file(date), JSON.stringify(current));
    }
    return [...byDate.keys()];
  }
  /** Sessions for one day grouped by browser, as focus sessions, without excluded domains.
   * @param {string} date @param {Set<string>} excluded */
  async sessions(date, excluded) {
    /** @type {Map<string,import('../shared/core/focus-sessions.js').FocusSession[]>} */
    const byBrowser = new Map();
    for (const s of Object.values(await this.day(date))) {
      if (excluded.has(s.domain) || [...excluded].some((d) => s.domain.endsWith(`.${d}`))) continue;
      const out = byBrowser.get(s.browser) ?? [];
      out.push({
        identifier: s.domain,
        name: s.domain,
        startMs: s.startMs,
        endMs: s.endMs,
        durationMs: s.durationMs,
        endReason: s.endReason,
        granularity: 'tab-session',
      });
      byBrowser.set(s.browser, out);
    }
    return [...byBrowser].map(([browser, sessions]) => ({
      browser,
      sessions: sessions.sort((a, b) => a.startMs - b.startMs),
    }));
  }
  /** Remove a browser's sessions everywhere (when it is unpaired and the user asks). @param {string} browser */
  async forget(browser) {
    for (const f of await list(this.dir)) {
      const date = f.replace(/\.json$/, '');
      const current = await this.day(date);
      for (const [id, s] of Object.entries(current)) if (s.browser === browser) delete current[id];
      await writeAtomic(this.file(date), JSON.stringify(current));
    }
  }
}

/** Keep only the parts of site sessions that overlap times the computer was in use.
 * @param {import('../shared/core/focus-sessions.js').FocusSession[]} sites
 * @param {{startMs:number,endMs:number}[]} active Non-overlapping, sorted. */
export function clipToActive(sites, active) {
  /** @type {import('../shared/core/focus-sessions.js').FocusSession[]} */
  const out = [];
  for (const s of sites)
    for (const a of active) {
      if (a.endMs <= s.startMs) continue;
      if (a.startMs >= s.endMs) break;
      const startMs = Math.max(s.startMs, a.startMs),
        endMs = Math.min(s.endMs, a.endMs);
      if (endMs - startMs >= 1000) out.push({ ...s, startMs, endMs, durationMs: endMs - startMs });
    }
  return out;
}
