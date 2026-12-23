import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { dueAutomations, daysToRead, startedState } from '../core/automations.js';
import { emptyScheduleState, occurrenceDays } from '../core/schedule.js';
import { defaultSchedule } from '../core/settings.js';
import {
  automationJob,
  exportScope,
  manualJob,
  runExport,
  sharedRead,
  ProRequiredError,
} from './exporter.js';
import {
  addAutomation,
  addHistory,
  automation,
  automationStates,
  historyAutomationId,
  newAutomationId,
  saveScheduleState,
  scheduleState,
  settings,
  updateAutomation,
} from './store.js';
import { notifyFailure } from './notify.js';
import { MyselfError } from './myselfmd.js';
import { retriesLater, stopsRun } from '../core/myselfmd.js';
import { dateKey, localDays } from '../core/days.js';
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
 * @param {{job:import('./exporter.js').ExportJob,shared:import('./exporter.js').SharedRead}} run
 * @returns {Promise<{ok:boolean,error:unknown}>} ok when every day was written */
async function exportDays(dates, kind, failed, run) {
  try {
    // A failed batch is retried day by day below, and those runs are what History shows; the
    // batch's own failure would list days that then succeed.
    await runExport(dates, kind, { ...run, recordFailure: dates.length === 1 });
    for (const date of dates) delete failed[date];
    return { ok: true, error: null };
  } catch (error) {
    // Signed out of myself.md, storage full: every day fails the same way, so don't ask again.
    const whole = error instanceof MyselfError && stopsRun(error.failure);
    if (dates.length === 1 || error instanceof ProRequiredError || whole) {
      if (whole && dates.length > 1) addHistoryFailure(dates, kind, run.job, error);
      // Older than the myself.md plan's history: never worth retrying.
      if (!(error instanceof MyselfError) || retriesLater(error.failure))
        for (const date of dates) failed[date] = message(error);
      return { ok: false, error };
    }
  }
  /** @type {unknown} */
  let first = null;
  for (const date of dates) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      await runExport([date], kind, run);
      delete failed[date];
    } catch (error) {
      if (!(error instanceof MyselfError) || retriesLater(error.failure))
        failed[date] = message(error);
      first ??= error;
    }
  }
  return { ok: first === null, error: first };
}

/** History for a batch that failed as a whole (it isn't retried day by day).
 * @param {string[]} dates @param {import('./store.js').HistoryEntry['kind']} kind
 * @param {import('./exporter.js').ExportJob} job @param {MyselfError} error */
function addHistoryFailure(dates, kind, job, error) {
  addHistory({
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind,
    dates: [...dates].sort(),
    formats: ['records'],
    destination: 'myself.md',
    status: 'failed',
    files: 0,
    message: error.message,
    automationId: job.automationId,
    ...(job.automationId ? { automation: job.name } : {}),
    ...(error.failure.fix.kind
      ? { fix: { kind: error.failure.fix.kind, url: error.failure.fix.url } }
      : {}),
  });
}

/** Most days "Also send history" sends. */
export const maxHistoryDays = 90;
/** Automation id → when its history was last tried, so a failing backfill (signed out, storage
 * full) is tried again at most hourly, not at every foreground. */
const historyTried = new Map();

/** "Also send history from [date]" for myself.md automations: once, newest day first, from
 * the chosen day through yesterday (at most `maxHistoryDays`). Cleared when it went through;
 * a failure keeps it for a later run and shows in History. @param {number} now */
export async function sendHistory(now = Date.now()) {
  for (const a of settings().automations) {
    const from = a.destination.kind === 'myselfmd' ? a.destination.historyFrom : null;
    if (!from || now - (historyTried.get(a.id) ?? 0) < 3600e3) continue;
    historyTried.set(a.id, now);
    const yesterday = dateKey(new Date(now - 864e5));
    const dates = localDays(yesterday, maxHistoryDays)
      .map((d) => d.date)
      .filter((d) => d >= from);
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      if (dates.length) await runExport(dates, 'backfill', { job: automationJob(a) });
      updateAutomation(a.id, (x) => ({
        ...x,
        destination: { ...x.destination, historyFrom: null },
      }));
    } catch {
      // Recorded in History by runExport; tried again later.
    }
  }
}

/** @param {unknown} error */
const message = (error) => (error instanceof Error ? error.message : 'The export failed.');

/** Run whatever each automation's schedule says is due, one automation at a time. Safe to call
 * often: from the OS background task and whenever the app comes to the foreground, so a missed
 * run catches up. Without Pro nothing runs and nothing is marked handled, so subscribing again
 * catches up the missed occurrences (at most seven, core/schedule.js). `retryOnly` runs just
 * the failed days, now (tapping a failure notification), of one automation when `only` is set.
 * @param {number} [now] @param {{retryOnly?:boolean,only?:string|null}} [options] */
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

/** @param {number} now @param {{retryOnly?:boolean,only?:string|null}} options */
async function runOnce(now, options) {
  if (!options.retryOnly && settings().automations.some((a) => a.destination.historyFrom))
    if (await hasPro().catch(() => false)) await sendHistory(now);
  const due = dueAutomations(settings().automations, automationStates(), now, options);
  if (!due.length) return;
  if (!(await hasPro().catch(() => false))) return;
  // One Screen Time read for every automation that exports this phone's data.
  const fromPhone = due.filter((d) => exportScope(d.automation.scope) === 'phone');
  const shared = sharedRead(
    daysToRead(fromPhone),
    fromPhone.some((d) => d.automation.include.websites),
  );
  for (const work of due) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await runAutomation(work, now, shared);
  }
}

/** One automation's due work, with its own settings, run state and failure notification.
 * @param {ReturnType<typeof dueAutomations<import('../core/settings.js').Automation>>[number]} work
 * @param {number} now @param {import('./exporter.js').SharedRead} shared */
async function runAutomation({ automation: a, state, days, through }, now, shared) {
  const run = { job: automationJob(a), shared };
  const complete = days.filter((d) => !d.partial);
  const partial = days.filter((d) => d.partial);
  const failed = { ...state.failed };
  if (complete.length) {
    const { ok, error } = await exportDays(
      complete.map((d) => d.date),
      complete.every((d) => d.reason === 'retry') ? 'retry' : 'scheduled',
      failed,
      run,
    );
    if (!ok && a.schedule.notifyOnFailure && !(error instanceof ProRequiredError))
      await notifyFailure(message(error), a).catch(() => {});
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
        run,
      );
      lastRefreshAt = now;
    } catch {
      // A failed refresh is retried at the next interval; the day is exported in full tomorrow.
    }
  }
  // Removed while it ran: its state went with it.
  if (!automation(a.id)) return;
  saveScheduleState(a.id, {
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

/** Register or remove the OS background task to match the automations. iOS decides when it
 * runs. Returns a warning when background runs are unavailable; automations still run whenever
 * the app opens, so they stay on. @returns {Promise<string>} */
export async function syncBackgroundTask() {
  // Background runs also keep the sync folder, goals, weekly summary and widget up to date.
  const enabled =
    settings().automations.some((a) => a.schedule.enabled) || !!syncState().folderId || nudgesOn();
  const registered = await TaskManager.isTaskRegisteredAsync(task);
  if (enabled && !registered) {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available)
      return 'Background App Refresh is off, so exports, sync and nudges run when you open the app. Turn it on in Settings › General for them to run in the background.';
    await BackgroundTask.registerTaskAsync(task, { minimumInterval: 30 });
  } else if (!enabled && registered) await BackgroundTask.unregisterTaskAsync(task);
  return '';
}

/** Turn one automation's schedule on or off. Turning it on starts counting from now, so it
 * never backfills days from before it was on. @param {string} id @param {boolean} enabled
 * @returns {Promise<string>} warning */
export async function setAutomationEnabled(id, enabled) {
  updateAutomation(id, (a) => ({ ...a, schedule: { ...a.schedule, enabled } }));
  saveScheduleState(
    id,
    enabled
      ? { ...scheduleState(id), ...startedState(Date.now()) }
      : { ...scheduleState(id), enabledAt: null, handledThrough: null },
  );
  return syncBackgroundTask();
}

/** The first automation, which onboarding turns on: made from the Export settings (the
 * destination and first note it just set up) when there is none yet. */
export function primaryAutomation() {
  const first = settings().automations[0];
  if (first) return first;
  const { automationId: _id, name: _name, ...job } = manualJob();
  const created = addAutomation({
    ...job,
    id: newAutomationId(),
    name: '',
    schedule: { ...defaultSchedule(), enabled: false },
  });
  if (!created) throw new Error('Too many automations.');
  saveScheduleState(created.id, emptyScheduleState());
  return created;
}

/** Turn the first automation on or off (onboarding).
 * @param {boolean} enabled @returns {Promise<string>} warning */
export async function setScheduleEnabled(enabled) {
  if (!enabled && !settings().automations.length) return syncBackgroundTask();
  return setAutomationEnabled(primaryAutomation().id, enabled);
}

/** Retry a failed History entry now: an automation's run with that automation's settings (its
 * failed days are cleared on success), anything else with the Export settings.
 * @param {import('./store.js').HistoryEntry} entry */
export async function retryEntry(entry) {
  const id = historyAutomationId(entry);
  const a = id ? automation(id) : null;
  await runExport(entry.dates, 'retry', a ? { job: automationJob(a) } : {});
  if (a) {
    const st = scheduleState(a.id);
    const failed = { ...st.failed };
    for (const d of entry.dates) delete failed[d];
    saveScheduleState(a.id, { ...st, failed });
  }
}

/** Run an automation now, outside its schedule: the days its next run would write. Doesn't
 * move its schedule. @param {string} id @param {number} [now] */
export async function runAutomationNow(id, now = Date.now()) {
  const a = automation(id);
  if (!a) throw new Error('This automation was removed.');
  return runExport(occurrenceDays(a.schedule, now), 'manual', { job: automationJob(a) });
}
