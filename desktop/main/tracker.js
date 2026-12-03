import { spawn } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { dateKey } from '../shared/core/days.js';
import { focusSessions } from '../shared/core/focus-sessions.js';
import { runningSessions } from '../shared/core/running-sessions.js';
import { readText, writeAtomic } from './store.js';

/** @typedef {import('../shared/core/focus-sessions.js').FocusEvent} FocusEvent */
/** @typedef {{getSystemIdleTime:()=>number,on:(event:any,listener:()=>void)=>unknown}} PowerMonitor */

const idlePollMs = 5000;

/** Some apps put invisible direction marks in their names (e.g. "\u200eWhatsApp").
 * @param {unknown} name @param {string} identifier */
function cleanName(name, identifier) {
  const clean = String(name ?? identifier)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .trim();
  return clean || identifier;
}

/** Records "what is in front" events to one JSON-lines file per local day and rebuilds exact
 * sessions from them. A session crossing midnight is rebuilt from both days' events. */
export class Tracker extends EventEmitter {
  /** @param {{dir:string,helper:string,power:PowerMonitor,idleMinutes:()=>number,countMedia:()=>boolean,pausedUntil:()=>number|null,now?:()=>number}} options */
  constructor(options) {
    super();
    this.options = options;
    this.now = options.now ?? Date.now;
    /** @type {Map<string,FocusEvent[]>} */
    this.cache = new Map();
    this.idle = false;
    this.media = false;
    this.manual = false;
    this.locked = false;
    /** @type {import('node:child_process').ChildProcess|null} */
    this.child = null;
    /** @type {NodeJS.Timeout|null} */
    this.timer = null;
    /** @type {NodeJS.Timeout|null} */
    this.heartbeat = null;
    /** @type {{identifier:string,name:string}|null} */
    this.front = null;
    /** Every app open now (the helper's last report), for running time.
     * @type {{identifier:string,name:string}[]|null} */
    this.open = null;
    this.stopped = false;
  }

  async start() {
    await mkdir(this.options.dir, { recursive: true });
    // Close whatever was open when the app last stopped (quit, crash, power loss) at the
    // last moment it was known to be running, so downtime is never counted as use.
    const alive = Number(await readText(this.heartbeatFile()));
    if (Number.isFinite(alive) && alive > 0)
      await this.record({ kind: 'pause', reason: 'stopped', timeMs: Math.min(alive, this.now()) });
    await this.record({ kind: 'resume', reason: 'start', timeMs: this.now() });
    this.heartbeat = setInterval(
      () => void writeAtomic(this.heartbeatFile(), String(this.now())),
      30000,
    );
    const { power } = this.options;
    power.on(
      'suspend',
      () => void this.record({ kind: 'pause', reason: 'sleep', timeMs: this.now() }),
    );
    power.on(
      'resume',
      () => void this.record({ kind: 'resume', reason: 'wake', timeMs: this.now() }),
    );
    power.on('lock-screen', () => void this.setPaused({ locked: true }, 'lock', this.now()));
    power.on('unlock-screen', () => void this.setPaused({ locked: false }, 'unlock', this.now()));
    this.spawnHelper();
    this.timer = setInterval(() => void this.poll(), idlePollMs);
    await this.poll();
  }

  spawnHelper() {
    if (this.stopped) return;
    const child = spawn(this.options.helper, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    const lines = createInterface({
      input: /** @type {import('node:stream').Readable} */ (child.stdout),
    });
    lines.on('line', (line) => void this.fromHelper(line));
    child.on('exit', () => {
      this.child = null;
      // Restart after a crash; never spin.
      if (!this.stopped) setTimeout(() => this.spawnHelper(), 3000);
    });
    child.on('error', (error) => this.emit('error', error));
  }

  /** @param {string} line */
  async fromHelper(line) {
    /** @type {any} */
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    const timeMs = Math.round(Number(m.timeMs) || this.now());
    if (m.kind === 'focus' && typeof m.identifier === 'string') {
      this.front = { identifier: m.identifier, name: cleanName(m.name, m.identifier) };
      await this.record({ kind: 'focus', identifier: m.identifier, name: this.front.name, timeMs });
      this.emit('focus');
    } else if (m.kind === 'pause' || m.kind === 'resume') {
      await this.record({ kind: m.kind, reason: String(m.reason ?? ''), timeMs });
    } else if (m.kind === 'running' && Array.isArray(m.apps)) {
      /** @type {{identifier:string,name:string}[]} */
      const apps = [];
      for (const a of m.apps.slice(0, 500))
        if (a && typeof a.identifier === 'string' && a.identifier && a.identifier.length <= 512)
          apps.push({ identifier: a.identifier, name: cleanName(a.name, a.identifier) });
      this.open = apps;
      await this.record({ kind: 'running', apps, timeMs });
    } else if (m.kind === 'media') {
      this.media = m.active === true;
    }
  }

  /** Idle (no input past the threshold, unless media keeps the display awake) and manual
   * pause both pause the open session. Idle pauses are back-dated to when input stopped. */
  async poll() {
    const now = this.now();
    const pausedUntil = this.options.pausedUntil();
    const manual = pausedUntil !== null && pausedUntil > now;
    if (manual !== this.manual)
      await this.setPaused({ manual }, manual ? 'manual' : 'manual-end', now);
    const idleSeconds = this.options.power.getSystemIdleTime();
    const threshold = this.options.idleMinutes() * 60;
    const idle = idleSeconds >= threshold && !(this.options.countMedia() && this.media);
    if (idle !== this.idle)
      await this.setPaused(
        { idle },
        idle ? 'idle' : 'active',
        idle ? now - idleSeconds * 1000 : now,
      );
  }

  /** Idle, lock and a manual pause each keep tracking paused; tracking resumes only when none
   * is left, so coming back from idle never ends a lock or a pause the user asked for.
   * @param {{idle?:boolean,locked?:boolean,manual?:boolean}} change @param {string} reason
   * @param {number} timeMs */
  async setPaused(change, reason, timeMs) {
    const was = this.idle || this.locked || this.manual;
    Object.assign(this, change);
    const now = this.idle || this.locked || this.manual;
    if (now !== was) await this.record({ kind: now ? 'pause' : 'resume', reason, timeMs });
  }

  heartbeatFile() {
    return join(this.options.dir, 'heartbeat');
  }

  /** @param {string} date */
  file(date) {
    return join(this.options.dir, `${date}.jsonl`);
  }

  /** @param {FocusEvent} event */
  async record(event) {
    const date = dateKey(new Date(event.timeMs));
    const list = await this.events(date);
    list.push(event);
    // The folder can be removed while running ("Delete this Mac's data").
    await mkdir(this.options.dir, { recursive: true });
    await appendFile(this.file(date), `${JSON.stringify(event)}\n`);
    this.emit('change', date);
  }

  /** @param {string} date @returns {Promise<FocusEvent[]>} */
  async events(date) {
    const hit = this.cache.get(date);
    if (hit) return hit;
    const text = (await readText(this.file(date))) ?? '';
    /** @type {FocusEvent[]} */
    const list = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        list.push(JSON.parse(line));
      } catch {
        // A torn last line after a crash is skipped.
      }
    }
    this.cache.set(date, list);
    if (this.cache.size > 4) {
      const oldest = [...this.cache.keys()].sort()[0];
      if (oldest && oldest !== date) this.cache.delete(oldest);
    }
    return list;
  }

  /** Exact sessions for one local day, clipped to the day and to now.
   * @param {{date:string,start:string,end:string}} day @param {Set<string>} excluded */
  async sessions(day, excluded) {
    const start = Date.parse(day.start),
      end = Math.min(Date.parse(day.end), this.now());
    const previous = dateKey(new Date(start - 1));
    const events = [...(await this.events(previous)), ...(await this.events(day.date))];
    return focusSessions(events, start, end, { granularity: 'foreground-session', excluded });
  }

  /** How long each app was open while this Mac was in use, focused or not, for one local day.
   * @param {{date:string,start:string,end:string}} day @param {Set<string>} excluded */
  async running(day, excluded) {
    const start = Date.parse(day.start),
      end = Math.min(Date.parse(day.end), this.now());
    const previous = dateKey(new Date(start - 1));
    const events = [...(await this.events(previous)), ...(await this.events(day.date))];
    return runningSessions(events, start, end, { excluded });
  }

  status() {
    return {
      front: this.front,
      paused: this.manual || this.idle || this.locked,
      reason: this.manual ? 'manual' : this.locked ? 'lock' : this.idle ? 'idle' : null,
      helper: this.child !== null,
    };
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    await this.record({ kind: 'pause', reason: 'quit', timeMs: this.now() });
    await writeAtomic(this.heartbeatFile(), String(this.now()));
    this.child?.stdin?.end();
    this.child?.kill();
  }
}
