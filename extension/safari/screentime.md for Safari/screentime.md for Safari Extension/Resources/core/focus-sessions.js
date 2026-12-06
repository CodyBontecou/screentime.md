import { sorted } from './collections.js';

/** `running` lists every app open at that moment (core/running-sessions.js); focus ignores it.
 * @typedef {{kind:'focus',timeMs:number,identifier:string,name:string}|{kind:'pause'|'resume',timeMs:number,reason:string}|{kind:'running',timeMs:number,apps:{identifier:string,name:string}[]}} FocusEvent */
/** @typedef {{identifier:string,name:string,startMs:number,endMs:number,durationMs:number,endReason:string,granularity:string}} FocusSession */

/** Screens that are in front when nobody is using the computer: the lock screen / login window
 * and the screen saver. They are never app use, whatever the idle state says. */
export const notUse = new Set(['com.apple.loginwindow', 'com.apple.ScreenSaver.Engine']);

/** Rebuild exact sessions from "what is in front" events.
 * `focus` starts a session for one identifier and closes the previous one. `pause`
 * (idle, sleep, lock, browser lost focus) closes the open session; `resume` reopens the last
 * focused identifier. Only one identifier is in front at a time, so sessions never overlap.
 * Sessions are clipped to [start, end); one still open at `end` closes with endReason "open".
 * Identifiers in `excluded` are recorded as "excluded" with no name. The lock screen and screen
 * saver (`notUse`) close the open session like a pause, and a later `resume` does not reopen
 * anything until another app comes to the front.
 * @param {FocusEvent[]} events @param {number} start @param {number} end
 * @param {{granularity:string,excluded?:Set<string>,minMs?:number}} options
 * @returns {FocusSession[]} */
export function focusSessions(events, start, end, options) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const minMs = options.minMs ?? 1000;
  /** @type {FocusSession[]} */
  const out = [];
  /** @type {{identifier:string,name:string}|null} */
  let last = null;
  /** @type {{identifier:string,name:string,startMs:number}|null} */
  let open = null;
  /** @param {number} time @param {string} reason */
  const close = (time, reason) => {
    if (!open) return;
    const s = Math.max(start, open.startMs),
      e = Math.min(end, time);
    if (e - s >= minMs)
      out.push({
        identifier: open.identifier,
        name: open.name,
        startMs: s,
        endMs: e,
        durationMs: e - s,
        endReason: reason,
        granularity: options.granularity,
      });
    open = null;
  };
  const ordered = sorted(
    events.filter((e) => Number.isFinite(e.timeMs) && e.timeMs < end),
    (a, b) => a.timeMs - b.timeMs,
  );
  let paused = false;
  for (const event of ordered) {
    if (event.kind === 'focus') {
      if (!event.identifier) continue;
      if (notUse.has(event.identifier)) {
        close(event.timeMs, 'lock');
        last = null;
        continue;
      }
      const hidden = options.excluded?.has(event.identifier);
      const next = hidden
        ? { identifier: 'excluded', name: 'Excluded' }
        : { identifier: event.identifier, name: event.name || event.identifier };
      last = next;
      if (paused) continue;
      if (open && open.identifier === next.identifier) continue;
      close(event.timeMs, 'switch');
      open = { ...next, startMs: event.timeMs };
    } else if (event.kind === 'pause') {
      paused = true;
      close(event.timeMs, event.reason || 'pause');
    } else if (event.kind === 'resume') {
      paused = false;
      if (!open && last) open = { ...last, startMs: event.timeMs };
    }
  }
  close(end, 'open');
  return out;
}
