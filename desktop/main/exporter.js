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
import { dueWork } from '../shared/core/schedule.js';
import { proRequired } from '../shared/core/plans.js';
import { safeSubfolder } from '../shared/core/settings.js';
import { withFolder } from './devices.js';
import { withAliases } from './names.js';
import { writeAtomic } from './store.js';

/** @typedef {import('./store.js').DesktopSettings} DesktopSettings */
/** @typedef {import('../shared/core/combined.js').CombinedDay} CombinedDay */
/** @typedef {{name:string,content:string}} OutFile */

/** Files for one day. "combined": one note for all devices; "split": one per device.
 * @param {CombinedDay} c @param {DesktopSettings['export']} ex @param {string} generatedAt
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

  /** What Pro would be needed for this export; empty when allowed.
   * @param {boolean} scheduled */
  blocked(scheduled) {
    const s = this.options.settings();
    const formats = /** @type {import('../shared/core/format.js').Format[]} */ (
      Object.entries(s.export.formats)
        .filter(([, on]) => on)
        .map(([f]) => f)
    );
    return proRequired(s.entitlement, s.export.exportsUsed, {
      scheduled,
      formats,
      destination: 'files',
    });
  }

  /** Export the given days now.
   * @param {{date:string,partial:boolean,reason:string}[]} days @param {boolean} scheduled
   * @returns {Promise<import('./store.js').ExportRun[]>} */
  async run(days, scheduled) {
    const s = this.options.settings();
    const folder = s.export.folder;
    if (!folder) throw new Error('Choose an export folder first.');
    const missing = this.blocked(scheduled);
    if (missing.length) throw new Error(`Needs Pro: ${missing.join(', ')}.`);
    /** @type {import('./store.js').ExportRun[]} */
    const runs = [];
    for (const d of days) {
      try {
        await this.options.flush(d.date);
        const c = await this.complete(d.date);
        const files = exportFiles(c, s.export, new Date().toISOString());
        let written = 0;
        await withFolder(folder, async (path) => {
          const dir = join(path, safeSubfolder(s.export.subfolder));
          for (const f of files) {
            let target = join(dir, f.name);
            if (await exists(target)) {
              if (s.export.conflict === 'skip' && !d.partial) continue;
              if (s.export.conflict === 'keep' && !d.partial)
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
          message: `${written} file${written === 1 ? '' : 's'} in ${s.export.subfolder}/`,
          reason: d.reason,
        });
      } catch (error) {
        runs.push({
          date: d.date,
          at: new Date().toISOString(),
          ok: false,
          files: 0,
          message: error instanceof Error ? error.message : 'Export failed.',
          reason: d.reason,
        });
      }
    }
    await this.options.update((next) => {
      if (!next.entitlement.pro) next.export.exportsUsed += runs.filter((r) => r.ok).length;
      for (const r of runs) {
        if (r.ok) delete next.export.state.failed[r.date];
        else if (r.reason !== 'refresh') next.export.state.failed[r.date] = r.message;
      }
      next.export.history = [...runs.reverse(), ...next.export.history].slice(0, 100);
    });
    return runs;
  }

  /** Run whatever the schedule says is due. Only the device chosen to write notes runs it. */
  async tick(now = Date.now()) {
    const s = this.options.settings();
    if (this.running || !s.export.runsHere || !s.export.schedule.enabled || !s.export.folder)
      return;
    if (this.blocked(true).length) return;
    const work = dueWork(s.export.schedule, s.export.state, now);
    if (!work.days.length) return;
    this.running = true;
    try {
      const runs = await this.run(work.days, true);
      await this.options.update((next) => {
        if (work.through !== null) next.export.state.handledThrough = work.through;
        // Today written as a partial note (a refresh or "include today") resets the interval.
        if (work.days.some((d) => d.partial)) next.export.state.lastRefreshAt = now;
      });
      const failed = runs.filter((r) => !r.ok);
      if (failed.length && s.export.schedule.notifyOnFailure)
        this.options.notify('Export needs attention', failed[0]?.message ?? 'An export failed.');
    } catch (error) {
      if (s.export.schedule.notifyOnFailure)
        this.options.notify(
          'Export needs attention',
          error instanceof Error ? error.message : 'Export failed.',
        );
    } finally {
      this.running = false;
    }
  }
}
