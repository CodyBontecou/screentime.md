import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { dueWork, failedDays } from '../core/schedule.js';
import { runExport, ProRequiredError } from './exporter.js';
import { saveScheduleState, scheduleState, settings, updateSettings } from './store.js';
import { notifyFailure } from './notify.js';
import { syncIfDue } from './sync.js';
import { syncState } from './sync-state.js';
import { nudgesOn } from './prefs.js';
import { runNudges } from './nudges.js';
import { hasPro } from './purchases.js';
import { milestones } from './milestones.js';

const task = 'screentime-scheduled-export';
/** @type {Promise<void>|null} */
let running = null;

/** Export `dates` as one run; if that fails, try each day on its own so only the days that
 * really fail are marked failed and retried (one bad day shouldn't hold back the rest).
 * Updates `failed` in place. @param {string[]} dates
 * @param {import('./store.js').HistoryEntry['kind']} kind @param {Record<string,string>} failed
 * @returns {Promise<{ok:boolean,error:unknown}>} ok when every day was written */
async function exportDays(dates, kind, failed) {
  try {
    // A failed batch is retried day by day below, and those runs are what History shows; the
    // batch's own failure would list days that then succeed.
    await runExport(dates, kind, { recordFailure: dates.length === 1 });
    for (const date of dates) delete failed[date];
    return { ok: true, error: null };
  } catch (error) {
    if (dates.length === 1 || error instanceof ProRequiredError) {
      for (const date of dates) failed[date] = message(error);
      return { ok: false, error };
    }
  }
  /** @type {unknown} */
  let first = null;
  for (const date of dates) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await runExport([date], kind);
      delete failed[date];
    } catch (error) {
      failed[date] = message(error);
      first ??= error;
    }
  }
  return { ok: first === null, error: first };
}

/** @param {unknown} error */
const message = (error) => (error instanceof Error ? error.message : 'The export failed.');

/** Run whatever the schedule says is due. Safe to call often: from the OS background task and
 * whenever the app comes to the foreground, so a missed run catches up. Without Pro nothing
 * runs and nothing is marked handled, so subscribing again catches up the missed occurrences
 * (at most seven, core/schedule.js). `retryOnly` runs just the failed days, now (tapping the
 * failure notification). @param {number} [now] @param {{retryOnly?:boolean}} [options] */
export async function runDue(now = Date.now(), options = {}) {
  // A tapped retry waits for a run already in progress instead of being dropped.
  if (running && options.retryOnly) await running.catch(() => {});
  if (running) return;
  running = runOnce(now, options);
  try {
    await running;
  } finally {
    running = null;
  }
}

/** @param {number} now @param {{retryOnly?:boolean}} options */
async function runOnce(now, options) {
  const s = settings();
  const state = scheduleState();
  const { days, through } = options.retryOnly
    ? {
        days: failedDays(state).map((date) => ({
          date,
          partial: false,
          reason: /** @type {const} */ ('retry'),
        })),
        through: null,
      }
    : dueWork(s.schedule, state, now);
  if (!days.length) return;
  if (!(await hasPro().catch(() => false))) return;
  const complete = days.filter((d) => !d.partial);
  const partial = days.filter((d) => d.partial);
  const failed = { ...state.failed };
  if (complete.length) {
    const { ok, error } = await exportDays(
      complete.map((d) => d.date),
      complete.every((d) => d.reason === 'retry') ? 'retry' : 'scheduled',
      failed,
    );
    if (!ok && s.schedule.notifyOnFailure && !(error instanceof ProRequiredError))
      await notifyFailure(message(error)).catch(() => {});
    // Anonymous setup count: the install's first scheduled note (sent on the next launch).
    if (ok && complete.some((d) => d.reason !== 'retry'))
      milestones.record('first_scheduled_export');
  }
  let lastRefreshAt = state.lastRefreshAt;
  if (partial.length) {
    try {
      // Today so far ("include today" or the refresh); the next run rewrites it once complete.
      await runExport(
        partial.map((d) => d.date),
        partial.every((d) => d.reason === 'refresh') ? 'refresh' : 'scheduled',
      );
      lastRefreshAt = now;
    } catch {
      // A failed refresh is retried at the next interval; the day is exported in full tomorrow.
    }
  }
  saveScheduleState({
    ...state,
    failed,
    lastRefreshAt,
    handledThrough: through ?? state.handledThrough,
  });
}

TaskManager.defineTask(task, async () => {
  try {
    // A hard paywall: without Pro the phone does no background work at all.
    if (!(await hasPro().catch(() => false))) return BackgroundTask.BackgroundTaskResult.Success;
    await runDue();
    await syncIfDue().catch(() => {});
    await runNudges().catch(() => {});
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Register or remove the OS background task to match the schedule. iOS decides when it runs.
 * Returns a warning when background runs are unavailable; the schedule still runs whenever the
 * app opens, so it stays on. @returns {Promise<string>} */
export async function syncBackgroundTask() {
  // Background runs also keep the sync folder, goals, weekly summary and widget up to date.
  const enabled = settings().schedule.enabled || !!syncState().folderId || nudgesOn();
  const registered = await TaskManager.isTaskRegisteredAsync(task);
  if (enabled && !registered) {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available)
      return 'Background App Refresh is off, so exports, sync and nudges run when you open the app. Turn it on in Settings › General for them to run in the background.';
    await BackgroundTask.registerTaskAsync(task, { minimumInterval: 30 });
  } else if (!enabled && registered) await BackgroundTask.unregisterTaskAsync(task);
  return '';
}

/** Turn the schedule on or off. Enabling starts counting from now, so it never backfills
 * days from before it was on. @param {boolean} enabled @returns {Promise<string>} warning */
export async function setScheduleEnabled(enabled) {
  updateSettings((s) => ({ ...s, schedule: { ...s.schedule, enabled } }));
  const state = scheduleState();
  saveScheduleState({
    ...state,
    enabledAt: enabled ? Date.now() : null,
    handledThrough: enabled ? Date.now() : null,
  });
  return syncBackgroundTask();
}
