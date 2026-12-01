import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { dueWork } from '../core/schedule.js';
import { runExport, ProRequiredError } from './exporter.js';
import { saveScheduleState, scheduleState, settings, updateSettings } from './store.js';
import { notifyFailure } from './notify.js';
import { syncIfDue } from './sync.js';
import { syncState } from './sync-state.js';
import { nudgesOn } from './prefs.js';
import { runNudges } from './nudges.js';
import { hasPro } from './purchases.js';

const task = 'screentime-scheduled-export';
let running = false;

/** Run whatever the schedule says is due. Safe to call often: from the OS background task and
 * whenever the app comes to the foreground, so a missed run catches up. Without Pro nothing
 * runs and nothing is marked handled, so subscribing again catches up the missed occurrences
 * (at most seven, core/schedule.js). */
export async function runDue(now = Date.now()) {
  if (running) return;
  running = true;
  try {
    const s = settings();
    const state = scheduleState();
    const { days, through } = dueWork(s.schedule, state, now);
    if (!days.length) return;
    if (!(await hasPro().catch(() => false))) return;
    const complete = days.filter((d) => !d.partial);
    const refresh = days.filter((d) => d.partial);
    const failed = { ...state.failed };
    if (complete.length) {
      const dates = complete.map((d) => d.date);
      try {
        await runExport(dates, complete.every((d) => d.reason === 'retry') ? 'retry' : 'scheduled');
        for (const date of dates) delete failed[date];
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The export failed.';
        for (const date of dates) failed[date] = message;
        if (s.schedule.notifyOnFailure && !(error instanceof ProRequiredError))
          await notifyFailure(message).catch(() => {});
      }
    }
    let lastRefreshAt = state.lastRefreshAt;
    if (refresh.length) {
      try {
        await runExport(
          refresh.map((d) => d.date),
          'refresh',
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
  } finally {
    running = false;
  }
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
