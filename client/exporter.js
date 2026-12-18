import { Platform } from 'react-native';
import { dateKey, localDays, localHourSlots } from '../core/days.js';
import { daySummary } from '../core/summary.js';
import { exportFile, json } from '../core/format.js';
import { phoneProRequired } from '../core/plans.js';
import { readRange } from './usage.js';
import { whoAmI } from './own.js';
import { documentsLabel, writeFiles } from './folder.js';
import { postDay } from './endpoint.js';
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

export class ProRequiredError extends Error {
  /** @param {string[]} features */
  constructor(features) {
    super(`${features.join(', ')} ${features.length > 1 ? 'need' : 'needs'} Pro.`);
    this.name = 'ProRequiredError';
    this.features = features;
  }
}

/** Build notes for consecutive local dates from one native read.
 * @param {string[]} dates YYYY-MM-DD, ascending @param {import('../core/settings.js').Settings} s
 * @returns {Promise<import('../core/format.js').DayNote[]>} */
export async function buildNotes(dates, s) {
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
  const raw = await readRange(first.start, end, s.include.websites);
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

/** 'all' exports one combined note per day for every synced device; it needs a sync folder (or
 * sample data). */
export function exportScope() {
  const sync = syncState();
  const canAll = sampleMode || !!sync.folderId;
  // A phone without Screen Time data access has nothing of its own to export.
  if (canAll && sync.viewOnly && !sampleMode) return 'all';
  return prefs().exportScope === 'all' && canAll ? 'all' : 'phone';
}

/** Combined exports: one file per day and format, every device in it (core/combined.js).
 * @param {string[]} dates @param {import('../core/settings.js').Settings} s
 * @param {import('../core/format.js').Format[]} formats @param {boolean} isEndpoint
 * @param {string} destinationLabel @param {HistoryEntry} entry */
async function exportCombined(dates, s, formats, isEndpoint, destinationLabel, entry) {
  // Days need not be consecutive (retries); read each run of the range once.
  const { combined } = await loadCombined(consecutive(dates), true);
  const wanted = combined.filter((c) => dates.includes(c.date));
  const generatedAt = new Date().toISOString();
  if (isEndpoint) {
    for (const c of wanted) await postDay(s.destination.endpoint, combinedJson(c, generatedAt));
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
            ? combinedMarkdown(c, generatedAt)
            : f === 'json'
              ? `${combinedJson(c, generatedAt)}\n`
              : combinedCsv(c),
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

/** Export the given dates with the current settings. Throws ProRequiredError before reading
 * anything when the request needs Pro. Records one history entry either way, unless
 * `recordFailure` is false and it fails (the caller retries the days and records those).
 * @param {string[]} dates @param {HistoryEntry['kind']} kind
 * @param {{destination?:import('../core/settings.js').Settings['destination'],recordFailure?:boolean}} [options]
 *   destination: write this run somewhere else without changing the setting (onboarding's first
 *   note, while an endpoint has no URL yet).
 * @returns {Promise<HistoryEntry>} */
export async function runExport(dates, kind, options = {}) {
  const s = options.destination ? { ...settings(), destination: options.destination } : settings();
  const formatList = /** @type {import('../core/format.js').Format[]} */ (
    Object.entries(s.formats)
      .filter(([, on]) => on)
      .map(([f]) => f)
  );
  const isEndpoint = s.destination.kind === 'endpoint';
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
  };
  try {
    if (
      (s.destination.kind === 'vault' || s.destination.kind === 'files') &&
      !s.destination.folderId
    )
      throw new Error('Choose a folder for exports first.');
    if (exportScope() === 'all') {
      await exportCombined(sortedDates, s, usedFormats, isEndpoint, destinationLabel, entry);
      addHistory(entry);
      return entry;
    }
    const notes = await buildNotes(sortedDates, s);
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
