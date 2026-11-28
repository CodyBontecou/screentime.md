import * as Notifications from 'expo-notifications';
import { loadDays, today, addDays } from './data.js';
import { loadCombined } from './combined.js';
import { prefs, updatePrefs, nudgesOn } from './prefs.js';
import { syncState } from './sync-state.js';
import { sampleMode } from './env.js';
import { updateWidget } from './widget.js';
import { dueGoalAlerts, weekSummary, weekText } from '../core/insights.js';
import { combinedView, dayTotal, pruneSent, seriesView, weeklyDue } from '../core/multi-device.js';

/** Weekly summary and daily goal alerts, evaluated when the app opens and in the background
 * task (iOS decides when that runs). Local notifications only. */

let running = false;

/** Views for the last `count` days: all devices when another device syncs, else this phone.
 * @param {number} count */
async function recentViews(count) {
  const last = today();
  const dates = Array.from({ length: count }, (_, i) => addDays(last, -(count - 1 - i)));
  if (sampleMode || syncState().folderId) {
    const load = await loadCombined(dates);
    if (load.combined.some((c) => c.devices.some((d) => d.key !== load.ownId)))
      return {
        scope: 'all devices',
        views: load.combined.map((c) => ({ date: c.date, view: combinedView(c) })),
      };
  }
  const data = await loadDays(last, count);
  return {
    scope: 'this phone',
    views: data.days.map((d, i) => ({
      date: d.date,
      view: seriesView(data.apps[i]?.series[0], data.websites[i]?.series[0]),
    })),
  };
}

/** @param {string} title @param {string} body */
async function notify(title, body) {
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) return false;
  await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
  return true;
}

/** Send whatever is due and refresh the widget. Safe to call often. */
export async function runNudges(now = new Date()) {
  if (running) return;
  running = true;
  try {
    const p = prefs();
    const week = p.weekly ? weeklyDue(now, p.lastWeekly) : null;
    const goals = p.goals.dailyMinutes !== null || Object.keys(p.goals.categories).length > 0;
    const { scope, views } = await recentViews(week ? 15 : 1);
    const todayView = views.at(-1);
    if (todayView)
      updateWidget({
        minutes: todayView.view.minutes,
        categories: todayView.view.categories,
        scope,
        now,
      });
    if (!nudgesOn()) return;
    if (goals && todayView) {
      const alerts = dueGoalAlerts({
        date: todayView.date,
        minutes: todayView.view.minutes ?? 0,
        categories: todayView.view.categories,
        goals: p.goals,
        sent: p.sentGoals,
        scope,
      });
      /** @type {string[]} */
      const sent = [];
      for (const a of alerts) if (await notify(a.title, a.body)) sent.push(a.key);
      if (sent.length)
        updatePrefs({ sentGoals: pruneSent([...p.sentGoals, ...sent], todayView.date) });
    }
    if (week) {
      // The 7 complete days before the due day, compared with the 7 before those.
      const complete = views.filter((v) => v.date < week).map((v) => dayTotal(v.date, v.view));
      const summary = weekSummary(complete.slice(-7), complete.slice(-14, -7));
      const text = weekText(summary, scope);
      if (await notify(text.title, text.body)) updatePrefs({ lastWeekly: week });
    }
  } finally {
    running = false;
  }
}
