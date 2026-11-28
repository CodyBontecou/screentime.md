import { focusSessions } from '../core/focus-sessions.js';
import { dayEnd, dayKey, dayStart } from './day.js';
import { matchesAny, normalizeDomain } from './domain.js';
import { sessionId } from './ids.js';

/** @typedef {import('../core/focus-sessions.js').FocusEvent} FocusEvent */
/** @typedef {import('./bridge.js').Bridge} Bridge */
/** @typedef {import('./bridge.js').BridgeSession} BridgeSession */

/** What is in front of the user before site rules apply: a domain, or why nothing counts.
 * Reasons: idle, locked, blur, private, not-web, no-tab.
 * @typedef {{domain:string}|{domain:null,reason:string}} RawFront */

/** @typedef {{
 *   version: 1,
 *   day: string,
 *   events: FocusEvent[],
 *   front: string|null,
 *   raw: RawFront,
 *   lastSeenMs: number,
 *   sessions: BridgeSession[],
 *   sent: Record<string, number>,
 *   token: string|null,
 *   pausedSites: Record<string, number>,
 *   excluded: string[],
 *   remoteExcluded: string[],
 *   lastSyncMs: number|null,
 * }} TrackerState */

/** @typedef {{load(): Promise<unknown>, save(state: TrackerState): Promise<void>}} TrackerStorage */
/** @typedef {{id:string,name:string}} BrowserInfo */

export const IDLE_SECONDS = 120;
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const SITE_PAUSE_MS = 60 * 60 * 1000;
/** Without an event or the 1-minute alarm for this long, the browser was closed or asleep. */
export const GAP_MS = 3 * 60 * 1000;
const MAX_SESSION_MS = 24 * 60 * 60 * 1000;
const GRANULARITY = 'tab-session';

/** @param {number} now @returns {TrackerState} */
export function freshState(now) {
  return {
    version: 1,
    day: dayKey(now),
    events: [],
    front: null,
    raw: { domain: null, reason: 'no-tab' },
    lastSeenMs: now,
    sessions: [],
    sent: {},
    token: null,
    pausedSites: {},
    excluded: [],
    remoteExcluded: [],
    lastSyncMs: null,
  };
}

/** @param {unknown} value @param {number} now @returns {TrackerState} */
function revive(value, now) {
  const v = /** @type {Partial<TrackerState>|null} */ (value);
  if (!v || v.version !== 1 || typeof v.day !== 'string' || !Array.isArray(v.events)) {
    return freshState(now);
  }
  return { ...freshState(now), ...v };
}

/** @param {{storage:TrackerStorage,now:()=>number,bridge:Bridge,browser:BrowserInfo}} deps */
export function createTracker(deps) {
  const { storage, bridge, browser } = deps;
  /** @type {TrackerState|null} */
  let cache = null;
  /** @type {Promise<unknown>} */
  let chain = Promise.resolve();

  /** Run operations one at a time so async storage writes never interleave.
   * @template T @param {(state:TrackerState)=>Promise<T>|T} fn @returns {Promise<T>} */
  function run(fn) {
    const next = chain.then(async () => {
      if (!cache) cache = revive(await storage.load(), deps.now());
      const result = await fn(cache);
      await storage.save(cache);
      return result;
    });
    chain = next.catch(() => {});
    return next;
  }

  /** @param {TrackerState} state */
  const exclusions = (state) => [...state.excluded, ...state.remoteExcluded];

  /** @param {TrackerState} state @param {string} domain */
  const isExcluded = (state, domain) => matchesAny(domain, exclusions(state));

  /** Sessions of the log's day up to `end`, in bridge shape, without excluded sites.
   * @param {TrackerState} state @param {number} end @returns {BridgeSession[]} */
  function buildDay(state, end) {
    return focusSessions(state.events, dayStart(state.day), end, { granularity: GRANULARITY })
      .filter((s) => !isExcluded(state, s.identifier))
      .flatMap((s) => {
        /** @type {BridgeSession[]} */
        const parts = [];
        for (let start = s.startMs; start < s.endMs; start += MAX_SESSION_MS) {
          const stop = Math.min(s.endMs, start + MAX_SESSION_MS);
          parts.push({
            id: sessionId(browser.id, s.identifier, start),
            domain: s.identifier,
            startMs: start,
            endMs: stop,
            durationMs: stop - start,
            endReason: stop === s.endMs ? s.endReason : 'split',
          });
        }
        return parts;
      });
  }

  /** @param {TrackerState} state @param {number} now */
  const allSessions = (state, now) => [
    ...state.sessions.filter((s) => !isExcluded(state, s.domain)),
    ...buildDay(state, now),
  ];

  /** Close the gap left by a closed or sleeping browser, then roll the log over each local
   * midnight that passed. An open session closes at midnight and continues in the new day.
   * @param {TrackerState} state @param {number} t */
  function advance(state, t) {
    if (state.front?.startsWith('site:') && t - state.lastSeenMs > GAP_MS) {
      state.events.push({ kind: 'pause', timeMs: state.lastSeenMs, reason: 'suspend' });
      state.front = 'pause:suspend';
    }
    while (t >= dayEnd(state.day)) {
      const end = dayEnd(state.day);
      for (const s of buildDay(state, end)) {
        state.sessions.push(s.endReason === 'open' ? { ...s, endReason: 'midnight' } : s);
      }
      state.day = dayKey(end);
      state.events = state.front?.startsWith('site:')
        ? [{ kind: 'focus', timeMs: end, identifier: state.front.slice(5), name: '' }]
        : [];
    }
    const cutoff = t - RETENTION_MS;
    state.sessions = state.sessions.filter((s) => s.endMs >= cutoff);
    for (const [domain, until] of Object.entries(state.pausedSites)) {
      if (until <= t) delete state.pausedSites[domain];
    }
  }

  /** Turn the raw front into a log event when what counts has changed.
   * @param {TrackerState} state @param {number} t */
  function apply(state, t) {
    const raw = state.raw;
    /** @type {string} */
    let target;
    if (raw.domain === null) target = `pause:${raw.reason}`;
    else if (isExcluded(state, raw.domain)) target = 'pause:excluded';
    else if ((state.pausedSites[raw.domain] ?? 0) > t) target = 'pause:site-paused';
    else target = `site:${raw.domain}`;
    if (target === state.front) return;
    const wasSite = state.front?.startsWith('site:') ?? false;
    if (target.startsWith('site:')) {
      if (!wasSite) state.events.push({ kind: 'resume', timeMs: t, reason: 'active' });
      const domain = target.slice(5);
      state.events.push({ kind: 'focus', timeMs: t, identifier: domain, name: domain });
    } else if (wasSite) {
      const reason = target.slice(6);
      let at = t;
      if (reason === 'idle') {
        // The idle state fires after IDLE_SECONDS without input; that time was not spent.
        const lastEvent = state.events.reduce((max, e) => Math.max(max, e.timeMs), 0);
        at = Math.max(t - IDLE_SECONDS * 1000, lastEvent, dayStart(state.day));
      }
      state.events.push({ kind: 'pause', timeMs: at, reason });
    }
    state.front = target;
  }

  /** @param {TrackerState} state @param {number} t */
  const clamp = (state, t) => Math.max(t, state.lastSeenMs);

  /** Send queued sessions. The desktop app's exclusions are fetched first so an excluded
   * site is never sent. @param {TrackerState} state @param {number} now */
  async function flushNow(state, now) {
    if (!state.token) return 'unpaired';
    const ex = await bridge.excluded(state.token);
    if (ex.result === 'unauthorized') {
      state.token = null;
      return 'unauthorized';
    }
    if (ex.result !== 'ok') return 'unreachable';
    state.remoteExcluded = ex.domains.flatMap((d) => normalizeDomain(d) ?? []);
    const sessions = allSessions(state, now);
    const live = new Set(sessions.map((s) => s.id));
    for (const id of Object.keys(state.sent)) if (!live.has(id)) delete state.sent[id];
    const pending = sessions.filter((s) => state.sent[s.id] !== s.endMs);
    const { result, sent } = await bridge.sendSites(state.token, browser.id, pending);
    for (const s of sent) state.sent[s.id] = s.endMs;
    if (result === 'unauthorized') state.token = null;
    if (result === 'ok') state.lastSyncMs = now;
    return result;
  }

  /** @param {TrackerState} state @param {number} t */
  function view(state, t) {
    const today = buildDay(state, t);
    /** @type {Map<string, number>} */
    const totals = new Map();
    for (const s of today) totals.set(s.domain, (totals.get(s.domain) ?? 0) + s.durationMs);
    const top = [...totals]
      .map(([domain, ms]) => ({ domain, ms }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5);
    const domain = state.raw.domain;
    /** @type {'tracking'|'paused'|'excluded'|'not-web'|'inactive'} */
    let status = 'tracking';
    if (domain === null) status = state.raw.reason === 'not-web' ? 'not-web' : 'inactive';
    else if (isExcluded(state, domain)) status = 'excluded';
    else if ((state.pausedSites[domain] ?? 0) > t) status = 'paused';
    const pending = allSessions(state, t).filter((s) => state.sent[s.id] !== s.endMs).length;
    return {
      browser,
      linked: state.token !== null,
      current: {
        domain,
        status,
        pausedUntil: domain ? (state.pausedSites[domain] ?? null) : null,
        excludedByApp: domain !== null && matchesAny(domain, state.remoteExcluded),
        todayMs: domain ? (totals.get(domain) ?? 0) : 0,
      },
      todayMs: [...totals.values()].reduce((a, b) => a + b, 0),
      top,
      excluded: [...state.excluded].sort(),
      remoteExcluded: [...state.remoteExcluded].sort(),
      pending,
      lastSyncMs: state.lastSyncMs,
    };
  }

  return {
    /** Record what is in front now. @param {RawFront} raw @param {number} [time] */
    observe(raw, time = deps.now()) {
      return run((state) => {
        const t = clamp(state, time);
        advance(state, t);
        state.raw = raw;
        apply(state, t);
        state.lastSeenMs = t;
      });
    },

    /** The browser just started: nothing counted while it was closed. */
    startup() {
      return run((state) => {
        if (state.front?.startsWith('site:')) {
          state.events.push({ kind: 'pause', timeMs: state.lastSeenMs, reason: 'startup' });
          state.front = 'pause:startup';
        }
      });
    },

    /** Alarm tick: roll days over, expire site pauses, send what is queued. */
    checkpoint() {
      const time = deps.now();
      return run(async (state) => {
        const t = clamp(state, time);
        advance(state, t);
        apply(state, t);
        state.lastSeenMs = t;
        return flushNow(state, t);
      });
    },

    flush() {
      const time = deps.now();
      return run((state) => flushNow(state, clamp(state, time)));
    },

    view() {
      const time = deps.now();
      return run((state) => view(state, clamp(state, time)));
    },

    /** @param {string} domain */
    pauseSite(domain) {
      const time = deps.now();
      return run((state) => {
        const site = normalizeDomain(domain);
        if (!site) return false;
        state.pausedSites[site] = time + SITE_PAUSE_MS;
        apply(state, clamp(state, time));
        return true;
      });
    },

    /** @param {string} domain */
    resumeSite(domain) {
      const time = deps.now();
      return run((state) => {
        const site = normalizeDomain(domain);
        if (site) delete state.pausedSites[site];
        apply(state, clamp(state, time));
        return true;
      });
    },

    /** Never track a site: stop now, and drop its stored time from this browser.
     * @param {string} domain */
    neverTrack(domain) {
      const time = deps.now();
      return run((state) => {
        const site = normalizeDomain(domain);
        if (!site) return false;
        if (!state.excluded.includes(site)) state.excluded.push(site);
        state.sessions = state.sessions.filter((s) => !matchesAny(s.domain, [site]));
        apply(state, clamp(state, time));
        return true;
      });
    },

    /** @param {string} domain */
    allowTrack(domain) {
      const time = deps.now();
      return run((state) => {
        const site = normalizeDomain(domain);
        state.excluded = state.excluded.filter((d) => d !== site);
        apply(state, clamp(state, time));
        return true;
      });
    },

    /** Pair with the desktop app using the code it shows.
     * @param {string} code @returns {Promise<{ok:true}|{ok:false,error:string}>} */
    pair(code) {
      const time = deps.now();
      return run(async (state) => {
        const digits = code.replace(/\s+/g, '');
        if (!/^\d{6}$/.test(digits)) return { ok: false, error: 'invalid' };
        const res = await bridge.pair(digits, browser.id, browser.name);
        if ('error' in res) return { ok: false, error: res.error };
        state.token = res.token;
        state.sent = {};
        await flushNow(state, clamp(state, time));
        return { ok: true };
      });
    },

    unlink() {
      return run((state) => {
        state.token = null;
        state.sent = {};
        state.remoteExcluded = [];
      });
    },

    /** Everything this browser keeps (30 days), for "Download JSON". */
    exportData() {
      const time = deps.now();
      return run((state) => ({
        format: 'screentime.md.extension-export.v1',
        browser: browser.id,
        exportedAt: new Date(time).toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        sessions: allSessions(state, clamp(state, time)),
      }));
    },

    /** Current state, for tests and diagnostics. */
    state() {
      return run((state) => structuredClone(state));
    },
  };
}

/** @typedef {ReturnType<typeof createTracker>} Tracker */
