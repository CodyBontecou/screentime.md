import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import {
  combineDay,
  combinedCsv,
  combinedJson,
  combinedMarkdown,
  combinedMinutes,
} from '../shared/core/combined.js';
import { localDays, localHourSlots } from '../shared/core/days.js';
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
 * @typedef {Pick<DesktopSettings['export'],'folder'|'subfolder'|'layout'|'devices'|'formats'|'conflict'>} Job */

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
   * @param {{settings:()=>DesktopSettings,update:(c:(s:DesktopSettings)=>void)=>Promise<DesktopSettings>,read:(date:string)=>Promise<{days:import('../shared/core/sync.js').DeviceDay[],pending:string[]}>,flush:(date:string)=>Promise<void>,notify:(title:string,body:string)=>void,aliases?:()=>Promise<Record<string,string>>,labels?:()=>Promise<Record<string,string>>,waitMs?:number}} options */
  constructor(options) {
    this.options = options;
    this.running = false;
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
    const formats = /** @type {import('../shared/core/format.js').Format[]} */ (
      Object.entries((job ?? s.export).formats)
        .filter(([, on]) => on)
        .map(([f]) => f)
    );
    return proRequired(s.entitlement, s.export.exportsUsed, {
      scheduled,
      formats,
      destination: 'files',
    });
  }

  /** Export the given days now, with an automation's settings or (none) Export once's. `cache`
   * shares each day's combined data between automations run together, so a day is flushed
   * and read once however many automations write it.
   * @param {{date:string,partial:boolean,reason:string}[]} days @param {boolean} scheduled
   * @param {import('./automations.js').DesktopAutomation|null} [automation]
   * @param {Map<string,Promise<CombinedDay>>} [cache]
   * @returns {Promise<import('./store.js').ExportRun[]>} */
  async run(days, scheduled, automation = null, cache = new Map()) {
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
    await this.options.update((next) => {
      if (!next.entitlement.pro) next.export.exportsUsed += runs.filter((r) => r.ok).length;
      // Failed days are an automation's to retry; Export once just reports them.
      const target = automation && next.export.automations.find((a) => a.id === automation.id);
      if (target)
        for (const r of runs) {
          if (r.ok) delete target.state.failed[r.date];
          else if (r.reason !== 'refresh') target.state.failed[r.date] = r.message;
        }
      next.export.history = [...runs.reverse(), ...next.export.history].slice(0, 100);
    });
    return runs;
  }

  /** Run whatever each automation's schedule says is due, one automation at a time. Only the
   * device chosen to write notes runs them. @param {number} [now]
   * @param {{retryOnly?:boolean,only?:string|null}} [options] */
  async tick(now = Date.now(), options = {}) {
    const s = this.options.settings();
    if (this.running || !s.export.runsHere) return;
    const ready = s.export.automations.filter((a) => a.folder && !this.blocked(true, a).length);
    const states = Object.fromEntries(ready.map((a) => [a.id, a.state]));
    const due = dueAutomations(ready, states, now, options);
    if (!due.length) return;
    this.running = true;
    /** @type {Map<string,Promise<CombinedDay>>} */
    const cache = new Map();
    try {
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
