import { Platform } from 'react-native';
import { dateKey, localDays, localHourSlots } from '../core/days.js';
import { daySummary } from '../core/summary.js';
import { exportFile, json } from '../core/format.js';
import { phoneProRequired } from '../core/plans.js';
import { readRange } from './usage.js';
import { whoAmI } from './own.js';
import { documentsLabel, writeFiles } from './folder.js';
import { postDay } from './endpoint.js';
import { MyselfError, sendDays } from './myselfmd.js';
import { addHistory, settings } from './store.js';
import { currentEntitlement } from './purchases.js';
import { aliases } from './names.js';
import { syncState } from './sync-state.js';
import { sampleMode } from './env.js';
import { prefs } from './prefs.js';
import { loadCombined } from './combined.js';
import { aliasRecords } from '../core/multi-device.js';
import { notePlaces } from './places.js';
import { assertNoDemo } from '../core/demo.js';
import { combinedCsv, combinedJson, combinedMarkdown } from '../core/combined.js';

/** @typedef {import('./store.js').HistoryEntry} HistoryEntry */
/** What one run exports and where: Export once's settings (`manualJob`) or an automation's
 * (`automationJob`). @typedef {Pick<import('../core/settings.js').Automation,'scope'|'include'|'devices'|'formats'|'destination'|'conflict'>&{automationId:string|null,name:string}} ExportJob */
/** @typedef {Awaited<ReturnType<typeof readRange>>} RawRead */

export class ProRequiredError extends Error {
  /** @param {string[]} features */
  constructor(features) {
    super(`${features.join(', ')} ${features.length > 1 ? 'need' : 'needs'} Pro.`);
    this.name = 'ProRequiredError';
    this.features = features;
  }
}

/** One Screen Time read that several runs share: every automation due at the same time reads
 * its days from it, so the phone reads Screen Time once per day however many automations run.
 * It reads on first use, from the first to the last of `dates`, with websites when any run
 * wants them. @param {string[]} dates YYYY-MM-DD @param {boolean} websites */
export function sharedRead(dates, websites) {
  const days = localDays(...span(dates));
  /** @type {Promise<RawRead>|null} */
  let pending = null;
  return {
    first: days[0]?.date ?? '',
    last: days.at(-1)?.date ?? '',
    websites,
    read() {
      const first = days[0];
      const last = days.at(-1);
      if (!first || !last)
        return Promise.resolve({ apps: [], websites: [], running: [], warnings: [] });
      // A failed read isn't kept: the next run (or the day-by-day retry) reads again.
      pending ??= readRange(
        first.start,
        new Date(Math.min(Date.parse(last.end), Date.now())).toISOString(),
        websites,
      ).catch((error) => {
        pending = null;
        throw error;
      });
      return pending;
    },
  };
}
/** @typedef {ReturnType<typeof sharedRead>} SharedRead */

/** `localDays` arguments for every day from the first to the last of `dates`.
 * @param {string[]} dates @returns {[string,number]} */
function span(dates) {
  const sorted = [...dates].sort();
  const first = sorted[0];
  const last = sorted.at(-1);
  if (!first || !last) return ['', 0];
  return [
    last,
    Math.round((Date.parse(`${last}T12:00:00`) - Date.parse(`${first}T12:00:00`)) / 86400000) + 1,
  ];
}

/** Build notes for consecutive local dates from one native read (or a shared one that covers
 * them). @param {string[]} dates YYYY-MM-DD, ascending
 * @param {Pick<ExportJob,'include'|'devices'>} s @param {SharedRead} [shared]
 * @returns {Promise<import('../core/format.js').DayNote[]>} */
export async function buildNotes(dates, s, shared) {
  const last = dates.at(-1);
  if (!last) return [];
  const days = localDays(
    last,
    Math.round((Date.parse(`${last}T12:00:00`) - Date.parse(`${dates[0]}T12:00:00`)) / 86400000) +
      1,
  ).filter((d) => dates.includes(d.date));
  const first = days[0];
  const final = days.at(-1);
  if (!first || !final) return [];
  const end = new Date(Math.min(Date.parse(final.end), Date.now())).toISOString();
  const raw = await readFor(first, final, end, s.include.websites, shared);
  assertNoDemo([...raw.apps, ...raw.websites], 'exported');
  const read = { ...raw, apps: aliasRecords(raw.apps, aliases()) };
  const own = whoAmI([...raw.apps, ...raw.websites]).name;
  const slots = localHourSlots(days);
  const today = dateKey(new Date());
  /** @type {import('../core/format.js').DayNote[]} */
  const notes = [];
  for (const day of days) {
    const apps = daySummary(day, slots, read.apps, s.devices, own);
    notes.push({
      date: day.date,
      apps,
      websites: s.include.websites ? daySummary(day, slots, read.websites, s.devices, own) : null,
      include: s.include,
      partial: day.date >= today,
      generatedAt: new Date().toISOString(),
      platform: Platform.OS,
      // Places from Whereday, when connected (client/places.js). A day without them is still
      // exported, just without the Place column.
      // oxlint-disable-next-line eslint/no-await-in-loop
      places: await notePlaces(day.date, apps.series[0]?.hours ?? []).catch(() => null),
    });
  }
  return notes;
}

/** The shared read when it covers these days and data, else a read of their own.
 * @param {{date:string,start:string}} first @param {{date:string}} final @param {string} end
 * @param {boolean} websites @param {SharedRead} [shared] @returns {Promise<RawRead>} */
async function readFor(first, final, end, websites, shared) {
  if (
    !shared ||
    first.date < shared.first ||
    final.date > shared.last ||
    (websites && !shared.websites)
  )
    return readRange(first.start, end, websites);
  const raw = await shared.read();
  return websites ? raw : { ...raw, websites: [] };
}

/** 'all' exports one combined note per day for every synced device; it needs a sync folder (or
 * sample data). @param {'phone'|'all'} [wanted] the run's choice; Export's by default */
export function exportScope(wanted = prefs().exportScope) {
  const sync = syncState();
  const canAll = sampleMode || !!sync.folderId;
  // A phone without Screen Time data access has nothing of its own to export.
  if (canAll && sync.viewOnly && !sampleMode) return 'all';
  return wanted === 'all' && canAll ? 'all' : 'phone';
}

/** Export once: the Export tab's own settings. @returns {ExportJob} */
export function manualJob() {
  const s = settings();
  return {
    automationId: null,
    name: '',
    scope: prefs().exportScope,
    include: s.include,
    devices: s.devices,
    formats: s.formats,
    destination: s.destination,
    conflict: s.conflict,
  };
}

/** @param {import('../core/settings.js').Automation} a @returns {ExportJob} */
export function automationJob(a) {
  return { ...a, automationId: a.id, name: a.name };
}

/** Combined exports: one file per day and format, every device in it (core/combined.js).
 * @param {string[]} dates @param {ExportJob} s
 * @param {import('../core/format.js').Format[]} formats @param {boolean} isEndpoint
 * @param {string} destinationLabel @param {HistoryEntry} entry */
async function exportCombined(dates, s, formats, isEndpoint, destinationLabel, entry) {
  // Days need not be consecutive (retries); read each run of the range once.
  const { combined } = await loadCombined(consecutive(dates), true, s.include);
  const wanted = combined.filter((c) => dates.includes(c.date));
  const generatedAt = new Date().toISOString();
  if (isEndpoint) {
    for (const c of wanted)
      await postDay(s.destination.endpoint, combinedJson(c, generatedAt, s.include));
    entry.files = wanted.length;
    entry.message = `Sent ${wanted.length} ${wanted.length === 1 ? 'day' : 'days'} for all devices to ${destinationLabel}.`;
  } else {
    const files = wanted.flatMap((c) =>
      formats.map((f) => ({
        name: `${c.date}.${f}`,
        format: f,
        mime: f === 'md' ? 'text/markdown' : f === 'json' ? 'application/json' : 'text/csv',
        content:
          f === 'md'
            ? combinedMarkdown(c, generatedAt, s.include)
            : f === 'json'
              ? `${combinedJson(c, generatedAt, s.include)}\n`
              : combinedCsv(c, s.include),
      })),
    );
    const result = await writeFiles(
      {
        folderId: s.destination.kind === 'documents' ? null : s.destination.folderId,
        subfolder: s.destination.subfolder,
      },
      files,
      s.conflict,
    );
    entry.files = result.written.length;
    entry.status = result.written.length ? 'done' : 'skipped';
    entry.message = `${result.written.length} ${result.written.length === 1 ? 'file' : 'files'} for all devices written to ${result.folder}/.${
      result.skipped.length ? ` ${result.skipped.length} skipped because they already existed.` : ''
    }`;
  }
  if (entry.status === 'done' && wanted.some((c) => c.partial)) {
    entry.status = 'partial';
    entry.message += ' Today is still in progress and will be refreshed.';
  }
}

/** Every date from the first to the last. @param {string[]} dates ascending */
function consecutive(dates) {
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return [];
  const n =
    Math.round((Date.parse(`${last}T12:00:00`) - Date.parse(`${first}T12:00:00`)) / 86400000) + 1;
  return localDays(last, n).map((d) => d.date);
}

/** A run to myself.md: this phone's own device-day files ("records"), whatever the job's scope
 * and formats (client/myselfmd.js). Days myself.md already has unchanged are skipped. A failure
 * every day would hit (signed out, storage full) fails the run with its fix.
 * @param {string[]} dates @param {HistoryEntry['kind']} kind @param {ExportJob} s
 * @param {{recordFailure?:boolean}} options @returns {Promise<HistoryEntry>} */
async function runMyself(dates, kind, s, options) {
  const ent = await currentEntitlement();
  const missing = phoneProRequired(ent, {
    first: kind === 'first',
    scheduled: kind === 'scheduled' || kind === 'retry' || kind === 'refresh',
    formats: ['md'],
    destination: 'myselfmd',
  });
  if (missing.length) throw new ProRequiredError(missing);
  const sortedDates = [...new Set(dates)].sort();
  /** @type {HistoryEntry} */
  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind,
    dates: sortedDates,
    formats: ['records'],
    destination: 'myself.md',
    status: 'done',
    files: 0,
    message: '',
    automationId: s.automationId,
    ...(s.automationId ? { automation: s.name } : {}),
  };
  try {
    const r = await sendDays(s.automationId ?? 'once', sortedDates, kind, s.include);
    entry.files = r.sent;
    const days = (/** @type {number} */ n) => `${n} ${n === 1 ? 'day' : 'days'}`;
    entry.message = r.sent
      ? `Sent ${days(r.sent)} to myself.md.`
      : r.unchanged
        ? 'Already up to date in myself.md.'
        : 'No screen time to send for these days.';
    if (r.sent && r.unchanged) entry.message += ` ${days(r.unchanged)} unchanged.`;
    if (!r.sent && !r.unchanged) entry.status = 'skipped';
    if (r.partial) {
      entry.status = 'partial';
      entry.message += ' Today is still in progress and will be sent again.';
    }
  } catch (error) {
    entry.status = 'failed';
    entry.message = error instanceof Error ? error.message : 'Sending to myself.md failed.';
    const fix = error instanceof MyselfError ? error.failure.fix : null;
    if (fix?.kind) entry.fix = { kind: fix.kind, url: fix.url };
    if (options.recordFailure !== false) addHistory(entry);
    throw error;
  }
  addHistory(entry);
  return entry;
}

/** Export the given dates with a job's settings: Export once's by default, or an automation's.
 * Throws ProRequiredError before reading anything when the request needs Pro. Records one
 * history entry either way, unless `recordFailure` is false and it fails (the caller retries
 * the days and records those).
 * @param {string[]} dates @param {HistoryEntry['kind']} kind
 * @param {{job?:ExportJob,destination?:import('../core/settings.js').Destination,recordFailure?:boolean,shared?:SharedRead}} [options]
 *   destination: write this run somewhere else without changing the setting (onboarding's first
 *   note, while an endpoint has no URL yet). shared: a Screen Time read shared with other runs.
 * @returns {Promise<HistoryEntry>} */
export async function runExport(dates, kind, options = {}) {
  const job = options.job ?? manualJob();
  const s = options.destination ? { ...job, destination: options.destination } : job;
  const formatList = /** @type {import('../core/format.js').Format[]} */ (
    Object.entries(s.formats)
      .filter(([, on]) => on)
      .map(([f]) => f)
  );
  const isEndpoint = s.destination.kind === 'endpoint';
  if (s.destination.kind === 'myselfmd') return runMyself(dates, kind, s, options);
  const usedFormats = isEndpoint
    ? /** @type {import('../core/format.js').Format[]} */ (['json'])
    : formatList;
  const ent = await currentEntitlement();
  const missing = phoneProRequired(ent, {
    first: kind === 'first',
    scheduled: kind === 'scheduled' || kind === 'retry' || kind === 'refresh',
    formats: isEndpoint ? ['md'] : usedFormats,
    destination: s.destination.kind,
  });
  if (missing.length) throw new ProRequiredError(missing);
  if (!usedFormats.length) throw new Error('Choose at least one format.');
  const sortedDates = [...new Set(dates)].sort();
  const destinationLabel = isEndpoint
    ? (s.destination.endpoint.replace(/^https?:\/\//, '').split('/')[0] ?? 'Endpoint')
    : s.destination.kind === 'documents'
      ? `${documentsLabel()}/${s.destination.subfolder}`
      : `${s.destination.folderName || 'Folder'}/${s.destination.subfolder}`;
  /** @type {HistoryEntry} */
  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind,
    dates: sortedDates,
    formats: usedFormats,
    destination: destinationLabel,
    status: 'done',
    files: 0,
    message: '',
    automationId: s.automationId,
    ...(s.automationId ? { automation: s.name } : {}),
  };
  try {
    if (
      (s.destination.kind === 'vault' || s.destination.kind === 'files') &&
      !s.destination.folderId
    )
      throw new Error('Choose a folder for exports first.');
    if (exportScope(s.scope) === 'all') {
      await exportCombined(sortedDates, s, usedFormats, isEndpoint, destinationLabel, entry);
      addHistory(entry);
      return entry;
    }
    const notes = await buildNotes(sortedDates, s, options.shared);
    const unknown = notes.reduce(
      (n, note) => n + (note.apps?.series[0]?.unknownHours.length ?? 24),
      0,
    );
    if (isEndpoint) {
      for (const note of notes) await postDay(s.destination.endpoint, json(note));
      entry.files = notes.length;
      entry.message = `Sent ${notes.length} ${notes.length === 1 ? 'day' : 'days'} to ${destinationLabel}.`;
    } else {
      const files = notes.flatMap((note) => usedFormats.map((f) => exportFile(note, f)));
      const result = await writeFiles(
        {
          folderId: s.destination.kind === 'documents' ? null : s.destination.folderId,
          subfolder: s.destination.subfolder,
        },
        files,
        s.conflict,
      );
      entry.files = result.written.length;
      entry.status = result.written.length ? 'done' : 'skipped';
      entry.message = `${result.written.length} ${result.written.length === 1 ? 'file' : 'files'} written to ${result.folder}/.${
        result.skipped.length
          ? ` ${result.skipped.length} skipped because they already existed.`
          : ''
      }`;
    }
    if (entry.status === 'done' && notes.some((n) => n.partial)) {
      entry.status = 'partial';
      entry.message += ' Today is still in progress and will be refreshed.';
    }
    if (unknown > 0)
      entry.message += ` ${unknown} hours had no records and are marked unknown, not zero.`;
  } catch (error) {
    entry.status = 'failed';
    entry.message = error instanceof Error ? error.message : 'The export failed.';
    if (options.recordFailure !== false) addHistory(entry);
    throw error;
  }
  addHistory(entry);
  return entry;
}
