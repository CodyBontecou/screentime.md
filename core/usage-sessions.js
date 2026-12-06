import { sorted } from './collections.js';
/** @typedef {{kind:'resume'|'pause'|'stop'|'screen-off'|'screen-on'|'shutdown'|'startup'|'unlock'|'service-start'|'service-stop',timeMs:number,identifier:string,activity:string}} UsageEvent */
/** @typedef {{identifier:string,startMs:number,endMs:number,durationMs:number,observedStartMs:number,startClipped:boolean,endReason:string,granularity:'foreground-session',pickups?:number}} UsageSession */
/** Reconstruct package intervals from activity events, retaining overlapping apps.
 * The caller supplies a lookback and an end no later than observation time.
 * Unknown starts are omitted rather than fabricated.
 * Pickups: an `unlock` inside the query counts once, on the first app opened after it (as Screen
 * Time's "first used after pickup"). Without any `unlock` events (Android 8 and older) sessions
 * carry no `pickups`, so readers show them as unknown rather than zero.
 * @param {UsageEvent[]} events @param {number} start @param {number} end
 * @returns {UsageSession[]} */
export function usageSessions(events, start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  /** @type {Map<string,{start:number,activities:Set<string>,pickup:boolean}>} */
  const active = new Map();
  const unlocks = events.some((event) => event.kind === 'unlock');
  let pickupPending = false;
  /** @type {UsageSession[]} */
  const sessions = [];
  /** @param {string} identifier @param {number} time @param {string} reason */
  function close(identifier, time, reason) {
    const session = active.get(identifier);
    active.delete(identifier);
    if (!session) return;
    const clippedStart = Math.max(start, session.start);
    const clippedEnd = Math.min(end, time);
    if (clippedEnd <= clippedStart) return;
    sessions.push({
      identifier,
      startMs: clippedStart,
      endMs: clippedEnd,
      durationMs: clippedEnd - clippedStart,
      observedStartMs: session.start,
      startClipped: session.start < start,
      endReason: reason,
      granularity: 'foreground-session',
      ...(unlocks ? { pickups: session.pickup ? 1 : 0 } : {}),
    });
  }
  const ordered = sorted(
    events.filter((event) => Number.isFinite(event.timeMs) && event.timeMs <= end),
    (a, b) => a.timeMs - b.timeMs,
  );
  for (const event of ordered) {
    if (event.kind === 'startup') {
      // Android says unresolved sessions across a restart have unknown end times.
      active.clear();
      continue;
    }
    if (event.kind === 'unlock') {
      pickupPending = event.timeMs >= start && event.timeMs < end;
      continue;
    }
    if (['screen-off', 'shutdown'].includes(event.kind)) {
      pickupPending = false;
      for (const identifier of active.keys()) close(identifier, event.timeMs, event.kind);
      continue;
    }
    if (!event.identifier) continue;
    const session = active.get(event.identifier);
    if (event.kind === 'resume') {
      if (session) session.activities.add(event.activity);
      else {
        active.set(event.identifier, {
          start: event.timeMs,
          activities: new Set([event.activity]),
          pickup: pickupPending,
        });
        pickupPending = false;
      }
    } else if (session && (event.kind === 'pause' || event.kind === 'stop')) {
      session.activities.delete(event.activity);
      if (!session.activities.size) close(event.identifier, event.timeMs, event.kind);
    }
  }
  for (const identifier of active.keys()) close(identifier, end, 'query-boundary');
  return sorted(
    sessions,
    (a, b) => a.startMs - b.startMs || a.identifier.localeCompare(b.identifier),
  );
}
