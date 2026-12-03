import { sorted } from './collections.js';

/** @typedef {import('./focus-sessions.js').FocusEvent} FocusEvent */
/** @typedef {import('./focus-sessions.js').FocusSession} FocusSession */
/** @typedef {import('./usage-sessions.js').UsageEvent} UsageEvent */

/** Running time is how long an app was open while the device was in use, focused or not. It is
 * never focus time: it lives in its own `running` records and its own totals. */
export const runningGranularity = 'running-session';

/** Resumes after which the last list of open apps is stale (the tracker was not running, or its
 * data was reset): nothing reopens until the open apps are reported again. After sleep the list
 * still holds; the helper reports it again on wake. */
const staleAfter = new Set(['start', 'reset']);

/** Rebuild per-app running intervals from the desktop tracker's events. `running` events carry
 * the full list of open apps; `pause`/`resume` are the same ones focus uses, so an app runs only
 * while the Mac is in use (not idle, locked, asleep or paused). Apps in `excluded` are left out.
 * Intervals of one app never overlap; different apps overlap freely.
 * @param {FocusEvent[]} events @param {number} start @param {number} end
 * @param {{excluded?:Set<string>,minMs?:number}} [options] @returns {FocusSession[]} */
export function runningSessions(events, start, end, options = {}) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const minMs = options.minMs ?? 1000;
  /** @type {FocusSession[]} */
  const out = [];
  /** Apps open now (by identifier). @type {Map<string,string>} */
  let apps = new Map();
  /** Open intervals. @type {Map<string,{name:string,startMs:number}>} */
  const open = new Map();
  let paused = false;
  /** @param {string} identifier @param {number} time @param {string} reason */
  const close = (identifier, time, reason) => {
    const o = open.get(identifier);
    open.delete(identifier);
    if (!o) return;
    const s = Math.max(start, o.startMs),
      e = Math.min(end, time);
    if (e - s >= minMs)
      out.push({
        identifier,
        name: o.name,
        startMs: s,
        endMs: e,
        durationMs: e - s,
        endReason: reason,
        granularity: runningGranularity,
      });
  };
  /** @param {number} time */
  const openAll = (time) => {
    for (const [identifier, name] of apps)
      if (!open.has(identifier)) open.set(identifier, { name, startMs: time });
  };
  const ordered = sorted(
    events.filter((e) => Number.isFinite(e.timeMs) && e.timeMs < end),
    (a, b) => a.timeMs - b.timeMs,
  );
  for (const event of ordered) {
    if (event.kind === 'running') {
      /** @type {Map<string,string>} */
      const next = new Map();
      for (const a of Array.isArray(event.apps) ? event.apps : [])
        if (
          a &&
          typeof a.identifier === 'string' &&
          a.identifier &&
          !options.excluded?.has(a.identifier)
        )
          next.set(a.identifier, typeof a.name === 'string' && a.name ? a.name : a.identifier);
      for (const identifier of [...open.keys()])
        if (!next.has(identifier)) close(identifier, event.timeMs, 'quit');
      apps = next;
      if (!paused) openAll(event.timeMs);
    } else if (event.kind === 'pause') {
      paused = true;
      for (const identifier of [...open.keys()])
        close(identifier, event.timeMs, event.reason || 'pause');
    } else if (event.kind === 'resume') {
      paused = false;
      if (staleAfter.has(event.reason)) apps = new Map();
      openAll(event.timeMs);
    }
  }
  for (const identifier of [...open.keys()]) close(identifier, end, 'open');
  return sorted(out, (a, b) => a.startMs - b.startMs || a.identifier.localeCompare(b.identifier));
}

/** @typedef {{identifier:string,startMs:number,endMs:number,durationMs:number,endReason:string,granularity:typeof runningGranularity}} RunningInterval */

/** Per-package running intervals from Android usage events: an app runs while the screen is on
 * and it has a visible activity (resumed or paused, until stopped) or a foreground service
 * (music, navigation, a call). Screen-off and shutdown close everything; startup forgets
 * unresolved state. Like focus sessions, unknown starts are omitted.
 * @param {UsageEvent[]} events @param {number} start @param {number} end
 * @returns {RunningInterval[]} */
export function runningIntervals(events, start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  /** Visible activities and running services per package. @type {Map<string,{visible:Set<string>,services:Set<string>}>} */
  const state = new Map();
  /** @type {Map<string,number>} */
  const open = new Map();
  let screenOn = true;
  /** @type {RunningInterval[]} */
  const out = [];
  /** @param {string} identifier @param {number} time @param {string} reason */
  const close = (identifier, time, reason) => {
    const from = open.get(identifier);
    open.delete(identifier);
    if (from === undefined) return;
    const s = Math.max(start, from),
      e = Math.min(end, time);
    if (e > s)
      out.push({
        identifier,
        startMs: s,
        endMs: e,
        durationMs: e - s,
        endReason: reason,
        granularity: runningGranularity,
      });
  };
  /** @param {string} identifier @param {number} time @param {string} reason */
  const update = (identifier, time, reason) => {
    const st = state.get(identifier);
    const running = screenOn && !!st && (st.visible.size > 0 || st.services.size > 0);
    if (running && !open.has(identifier)) open.set(identifier, time);
    else if (!running && open.has(identifier)) close(identifier, time, reason);
    if (st && !st.visible.size && !st.services.size) state.delete(identifier);
  };
  const ordered = sorted(
    events.filter((event) => Number.isFinite(event.timeMs) && event.timeMs <= end),
    (a, b) => a.timeMs - b.timeMs,
  );
  for (const event of ordered) {
    if (event.kind === 'startup') {
      open.clear();
      state.clear();
      screenOn = true;
      continue;
    }
    if (event.kind === 'screen-off' || event.kind === 'shutdown') {
      screenOn = false;
      for (const identifier of [...open.keys()]) close(identifier, event.timeMs, event.kind);
      // Activities stop with the screen; services keep running and count again when it is on.
      for (const st of state.values()) st.visible.clear();
      continue;
    }
    if (event.kind === 'screen-on') {
      screenOn = true;
      for (const identifier of [...state.keys()]) update(identifier, event.timeMs, 'screen-on');
      continue;
    }
    if (!event.identifier) continue;
    const st = state.get(event.identifier) ?? { visible: new Set(), services: new Set() };
    state.set(event.identifier, st);
    if (event.kind === 'resume') st.visible.add(event.activity);
    else if (event.kind === 'stop') st.visible.delete(event.activity);
    else if (event.kind === 'service-start') st.services.add(event.activity);
    else if (event.kind === 'service-stop') st.services.delete(event.activity);
    update(event.identifier, event.timeMs, event.kind);
  }
  for (const identifier of [...open.keys()]) close(identifier, end, 'query-boundary');
  return sorted(out, (a, b) => a.startMs - b.startMs || a.identifier.localeCompare(b.identifier));
}
