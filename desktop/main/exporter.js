import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import {
  combineDay,
  combinedCsv,
  combinedJson,
  combinedMarkdown,
  combinedMinutes,
} from '../shared/core/combined.js';
import { dateKey, localDays, localHourSlots } from '../shared/core/days.js';
import { retriesLater } from '../shared/core/myselfmd.js';
import { dueAutomations } from '../shared/core/automations.js';
import { proRequired } from '../shared/core/plans.js';
import { safeSubfolder } from '../shared/core/settings.js';
import { withFolder } from './devices.js';
import { withAliases } from './names.js';
import { writeAtomic } from './store.js';

/** @typedef {import('./store.js').DesktopSettings} DesktopSettings */
/** @typedef {import('../shared/core/combined.js').CombinedDay} CombinedDay */
/** @typedef {{name:string,content:string}} OutFile */
/** What a run writes and where: an automation, or Export once's settings.
 * @typedef {Pick<DesktopSettings['export'],'folder'|'subfolder'|'layout'|'devices'|'formats'|'conflict'>&{destination?:'folder'|'myselfmd'}} Job */
/** @typedef {import('./automations.js').DesktopAutomation} DesktopAutomation */
/** The myself.md side the exporter needs (main/myselfmd.js MyselfDesktop).
 * @typedef {{send:(profileId:string,days:{date:string,partial:boolean}[],kind:string)=>Promise<import('./myselfmd.js').DayResult[]>}} MyselfSender */

/** "Also send history from [date]" sends at most this many days, once. */
export const maxHistoryDays = 90;
/** A history send that failed is tried again at most this often. */
const historyRetryMs = 60 * 60000;

/** Files for one day. "combined": one note for all devices; "split": one per device.
 * @param {CombinedDay} c @param {Pick<Job,'devices'|'formats'|'layout'>} ex @param {string} generatedAt
 * @returns {OutFile[]} */
export function exportFiles(c, ex, generatedAt) {
  const pick = ex.devices
    ? { ...c, devices: c.devices.filter((d) => ex.devices?.includes(d.key.split(':')[0] ?? '')) }
    : c;
  const day = {
    ...pick,
    combinedMinutes: combinedMinutes(pick.devices),
  };
  /** @param {CombinedDay} v @param {string} prefix */
  const files = (v, prefix) => [
    ...(ex.formats.md
      ? [{ name: `${prefix}${v.date}.md`, content: combinedMarkdown(v, generatedAt) }]
      : []),
    ...(ex.formats.json
      ? [{ name: `${prefix}${v.date}.json`, content: combinedJson(v, generatedAt) }]
      : []),
    ...(ex.formats.csv ? [{ name: `${prefix}${v.date}.csv`, content: combinedCsv(v) }] : []),
  ];
  if (ex.layout === 'combined') return files(day, '');
  return day.devices.flatMap((d) =>
    files(
      { ...day, devices: [d], combinedMinutes: d.minutes },
      `${safeSubfolder(d.label) || 'Device'}/`,
    ),
  );
}

/** @param {string} file */
async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Writes exports and runs the schedule. */
export class Exporter {
  /** `read` returns the day's files and the devices whose file is still downloading from
   * iCloud; `aliases` the names the user gave apps on any device; `labels` device nicknames.
   * `myself` sends an automation's days to myself.md.
   * @param {{settings:()=>DesktopSettings,update:(c:(s:DesktopSettings)=>void)=>Promise<DesktopSettings>,read:(date:string)=>Promise<{days:import('../shared/core/sync.js').DeviceDay[],pending:string[]}>,flush:(date:string)=>Promise<void>,notify:(title:string,body:string)=>void,aliases?:()=>Promise<Record<string,string>>,labels?:()=>Promise<Record<string,string>>,waitMs?:number,myself?:MyselfSender}} options */
  constructor(options) {
    this.options = options;
    this.running = false;
    /** When each automation's history send was last tried. @type {Map<string,number>} */
    this.historyTried = new Map();
  }

  /** One day across devices, with the devices still downloading. @param {string} date */
  async combinedStatus(date) {
    const days = localDays(date, 1);
    const { days: files, pending } = await this.options.read(date);
    const aliases = (await this.options.aliases?.()) ?? {};
    const day = combineDay(
      /** @type {import('../shared/core/days.js').Day} */ (days[0]),
      localHourSlots(days),
      withAliases(files, aliases),
      this.options.settings().sync.duplicates,
      (await this.options.labels?.()) ?? {},
    );
    return { day, pending };
  }

  /** @param {string} date */
  async combined(date) {
    return (await this.combinedStatus(date)).day;
  }

  /** Like `combined`, but waits a little for files still downloading from iCloud and fails
   * rather than export a day with a device missing. @param {string} date */
  async complete(date) {
    const until = Date.now() + (this.options.waitMs ?? 20000);
    for (;;) {
      const { day, pending } = await this.combinedStatus(date);
      if (!pending.length) return day;
      if (Date.now() >= until)
        throw new Error(
          `${pending.length} file${pending.length === 1 ? ' is' : 's are'} still downloading from iCloud; try again shortly.`,
        );
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  /** What Pro would be needed for this export; empty when allowed. `job`: an automation, or
   * Export once's settings by default.
   * @param {boolean} scheduled @param {Job} [job] */
  blocked(scheduled, job) {
    const s = this.options.settings();
    const myself = job?.destination === 'myselfmd';
    const formats = /** @type {import('../shared/core/format.js').Format[]} */ (
      myself
        ? []
        : Object.entries((job ?? s.export).formats)
            .filter(([, on]) => on)
            .map(([f]) => f)
    );
    return proRequired(s.entitlement, s.export.exportsUsed, {
      scheduled,
      formats,
      destination: myself ? 'myselfmd' : 'files',
    });
  }

  /** Export the given days now, with an automation's settings or (none) Export once's. `cache`
   * shares each day's combined data between automations run together, so a day is flushed
   * and read once however many automations write it.
   * @param {{date:string,partial:boolean,reason:string}[]} days @param {boolean} scheduled
   * @param {DesktopAutomation|null} [automation]
   * @param {Map<string,Promise<CombinedDay>>} [cache]
   * @returns {Promise<import('./store.js').ExportRun[]>} */
  async run(days, scheduled, automation = null, cache = new Map()) {
    if (automation?.destination === 'myselfmd') return this.runMyself(days, scheduled, automation);
    const s = this.options.settings();
    /** @type {Job} */
    const job = automation ?? s.export;
    const folder = job.folder;
    if (!folder) throw new Error('Choose an export folder first.');
    const missing = this.blocked(scheduled, job);
    if (missing.length) throw new Error(`Needs Pro: ${missing.join(', ')}.`);
    /** @type {import('./store.js').ExportRun[]} */
    const runs = [];
    const tag = automation ? { automationId: automation.id } : {};
    for (const d of days) {
      try {
        let day = cache.get(d.date);
        if (!day) {
          day = this.options.flush(d.date).then(() => this.complete(d.date));
          cache.set(d.date, day);
          // A failed read isn't shared: the next automation tries again.
          day.catch(() => cache.delete(d.date));
        }
        const c = await day;
        const files = exportFiles(c, job, new Date().toISOString());
        let written = 0;
        await withFolder(folder, async (path) => {
          const dir = join(path, safeSubfolder(job.subfolder));
          for (const f of files) {
            let target = join(dir, f.name);
            if (await exists(target)) {
              if (job.conflict === 'skip' && !d.partial) continue;
              if (job.conflict === 'keep' && !d.partial)
                for (let n = 2; await exists(target); n++)
                  target = join(dir, f.name.replace(/(\.[a-z]+)$/, ` (${n})$1`));
            }
            await writeAtomic(target, f.content);
            written++;
          }
        });
        runs.push({
          date: d.date,
          at: new Date().toISOString(),
          ok: true,
          files: written,
          message: `${written} file${written === 1 ? '' : 's'} in ${job.subfolder}/`,
          reason: d.reason,
          ...tag,
        });
      } catch (error) {
        runs.push({
          date: d.date,
          at: new Date().toISOString(),
          ok: false,
          files: 0,
          message: error instanceof Error ? error.message : 'Export failed.',
          reason: d.reason,
          ...tag,
        });
      }
    }
    await this.record(runs, automation);
    return runs;
  }

  /** Keep a run's results: history, an automation's failed days, the free export count.
   * @param {import('./store.js').ExportRun[]} runs @param {DesktopAutomation|null} automation */
  async record(runs, automation) {
    await this.options.update((next) => {
      if (!next.entitlement.pro) next.export.exportsUsed += runs.filter((r) => r.ok).length;
      // Failed days are an automation's to retry; Export once just reports them. A failed
      // refresh waits for its next interval, a failed history day for the next history try.
      const target = automation && next.export.automations.find((a) => a.id === automation.id);
      if (target)
        for (const r of runs) {
          if (r.ok) delete target.state.failed[r.date];
          else if (r.reason !== 'refresh' && r.reason !== 'backfill' && !r.final)
            target.state.failed[r.date] = r.message;
        }
      next.export.history = [...[...runs].reverse(), ...next.export.history].slice(0, 100);
    });
  }

  /** A run to myself.md: this Mac's own device-day files ("records"), whatever the automation's
   * folder and formats. Days myself.md already has unchanged are skipped (main/myselfmd.js).
   * @param {{date:string,partial:boolean,reason:string}[]} days @param {boolean} scheduled
   * @param {DesktopAutomation} automation @returns {Promise<import('./store.js').ExportRun[]>} */
  async runMyself(days, scheduled, automation) {
    const missing = this.blocked(scheduled, automation);
    if (missing.length) throw new Error(`Needs Pro: ${missing.join(', ')}.`);
    const myself = this.options.myself;
    if (!myself) throw new Error('myself.md is not available in this version.');
    if (!days.length) return [];
    const reasons = new Map(days.map((d) => [d.date, d.reason]));
    const kind = days.some((d) => d.reason === 'manual') ? 'manual' : (days[0]?.reason ?? '');
    const results = await myself.send(
      automation.id,
      days.map((d) => ({ date: d.date, partial: d.partial })),
      kind,
    );
    const at = new Date().toISOString();
    /** @type {import('./store.js').ExportRun[]} */
    const runs = results.map((r) => {
      const base = {
        date: r.date,
        at,
        reason: reasons.get(r.date) ?? kind,
        automationId: automation.id,
      };
      if (r.outcome === 'failed')
        return {
          ...base,
          ok: false,
          files: 0,
          message: r.failure.message,
          ...(r.failure.fix.kind ? { fix: r.failure.fix } : {}),
          ...(retriesLater(r.failure) ? {} : { final: true }),
        };
      return {
        ...base,
        ok: true,
        files: r.outcome === 'sent' ? 1 : 0,
        message:
          r.outcome === 'sent'
            ? r.partial
              ? 'Sent today so far to myself.md.'
              : 'Sent to myself.md.'
            : r.outcome === 'unchanged'
              ? 'Already up to date in myself.md.'
              : 'No screen time to send for this day.',
      };
    });
    // Oldest first, like a folder run, so History lists the newest on top.
    runs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    await this.record(runs, automation);
    return runs;
  }

  /** "Also send history from [date]": once per myself.md automation, the days from that date
   * through yesterday (at most `maxHistoryDays`), then the setting clears. A try that failed
   * waits an hour (or `force`, right after connecting). Returns the runs, empty when none.
   * @param {string} id @param {number} [now] @param {boolean} [force] */
  async sendHistory(id, now = Date.now(), force = false) {
    const a = this.options.settings().export.automations.find((x) => x.id === id);
    if (!a || a.destination !== 'myselfmd' || !a.historyFrom) return [];
    if (this.blocked(true, a).length) return [];
    const tried = this.historyTried.get(id);
    if (!force && tried !== undefined && now - tried < historyRetryMs) return [];
    this.historyTried.set(id, now);
    const from = a.historyFrom;
    const dates = localDays(dateKey(new Date(now - 864e5)), maxHistoryDays)
      .map((d) => d.date)
      .filter((d) => d >= from);
    if (!dates.length) {
      await this.options.update((next) => {
        const target = next.export.automations.find((x) => x.id === id);
        if (target) target.historyFrom = null;
      });
      return [];
    }
    const runs = await this.runMyself(
      dates.map((date) => ({ date, partial: false, reason: 'backfill' })),
      true,
      a,
    );
    if (runs.every((r) => r.ok))
      await this.options.update((next) => {
        const target = next.export.automations.find((x) => x.id === id);
        if (target) target.historyFrom = null;
      });
    return runs;
  }

  /** Run whatever each automation's schedule says is due, one automation at a time. Only the
   * device chosen to write notes runs folder automations; every device sends its own days to
   * myself.md. A myself.md history still to send goes first. @param {number} [now]
   * @param {{retryOnly?:boolean,only?:string|null}} [options] */
  async tick(now = Date.now(), options = {}) {
    const s = this.options.settings();
    if (this.running) return;
    const ready = s.export.automations.filter(
      (a) =>
        (a.destination === 'myselfmd' ? !!this.options.myself : a.folder && s.export.runsHere) &&
        !this.blocked(true, a).length,
    );
    const history = options.retryOnly
      ? []
      : ready.filter((a) => a.destination === 'myselfmd' && a.historyFrom);
    const states = Object.fromEntries(ready.map((a) => [a.id, a.state]));
    const due = dueAutomations(ready, states, now, options);
    if (!due.length && !history.length) return;
    this.running = true;
    /** @type {Map<string,Promise<CombinedDay>>} */
    const cache = new Map();
    try {
      for (const a of history)
        await this.sendHistory(a.id, now).catch((error) =>
          console.error('myself.md history', error),
        );
      for (const { automation: a, days, through } of due) {
        let ran = false;
        try {
          const runs = await this.run(days, true, a, cache);
          ran = true;
          const failed = runs.filter((r) => !r.ok);
          if (failed.length && a.schedule.notifyOnFailure)
            this.options.notify(
              `${a.name || 'Export'} needs attention`,
              failed[0]?.message ?? 'An export failed.',
            );
        } catch (error) {
          if (a.schedule.notifyOnFailure)
            this.options.notify(
              `${a.name || 'Export'} needs attention`,
              error instanceof Error ? error.message : 'Export failed.',
            );
        }
        // A run that couldn't start (no folder, no Pro) stays due.
        if (!ran) continue;
        await this.options.update((next) => {
          const target = next.export.automations.find((x) => x.id === a.id);
          if (!target) return;
          if (through !== null) target.state.handledThrough = through;
          // Today written as a partial note (a refresh or "include today") resets the interval.
          if (days.some((d) => d.partial)) target.state.lastRefreshAt = now;
        });
      }
    } finally {
      this.running = false;
    }
  }
}
