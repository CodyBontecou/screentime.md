import { dateKey, localDays } from '../shared/core/days.js';
import { dueGoalAlerts, parseGoals, weekSummary, weekText } from '../shared/core/insights.js';

/** @typedef {import('../shared/core/combined.js').CombinedDay} CombinedDay */
/** @typedef {import('../shared/core/insights.js').DayTotal} DayTotal */

/** When the weekly summary goes out: Monday 9:00 local, or at the next minute loop after that
 * (e.g. the Mac was asleep or the app wasn't running). */
export const weeklyAt = { weekday: 1, minuteOfDay: 9 * 60 };

/** The Monday (YYYY-MM-DD, local) of the week `now` falls in. @param {number} now */
export function weekOf(now) {
  const d = new Date(now);
  const back = (d.getDay() - weeklyAt.weekday + 7) % 7;
  return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back));
}

/** The week key whose summary is due now, or null. A key is sent once; turning the summary on
 * stores the current week so it starts with the next one.
 * @param {number} now @param {string|null} lastSent */
export function weeklyDue(now, lastSent) {
  const week = weekOf(now);
  const [y = 0, m = 1, d = 1] = week.split('-').map(Number);
  const at = new Date(y, m - 1, d, 0, weeklyAt.minuteOfDay).getTime();
  if (now < at || (lastSent !== null && lastSent >= week)) return null;
  return week;
}

/** The summarized week (the 7 days before `week`) and the 7 before that, oldest first.
 * @param {string} week */
export function summaryDates(week) {
  const all = localDays(week, 15)
    .slice(0, 14)
    .map((d) => d.date);
  return { previous: all.slice(0, 7), week: all.slice(7) };
}

/** @param {CombinedDay} c @returns {DayTotal} */
export function dayTotal(c) {
  return {
    date: c.date,
    minutes: c.combinedMinutes,
    categories: c.categories.map((x) => ({ name: x.name, minutes: x.minutes })),
    apps: c.apps.map((x) => ({ name: x.name, minutes: x.minutes })),
  };
}

/** Weekly notification text across all devices.
 * @param {string} week @param {(date:string)=>Promise<CombinedDay>} combined */
export async function weeklyNotice(week, combined) {
  const dates = summaryDates(week);
  const totals = async (/** @type {string[]} */ list) =>
    Promise.all(list.map(async (d) => dayTotal(await combined(d))));
  const summary = weekSummary(await totals(dates.week), await totals(dates.previous));
  return { summary, ...weekText(summary, 'all devices') };
}

/** Goal alerts due for today, and the sent keys to store (only today's are kept).
 * @param {CombinedDay} today @param {unknown} goals @param {string[]} sent */
export function goalAlerts(today, goals, sent) {
  const keep = sent.filter((k) => k.startsWith(`${today.date}:`));
  const alerts = dueGoalAlerts({
    date: today.date,
    minutes: today.combinedMinutes,
    categories: today.categories.map((x) => ({ name: x.name, minutes: x.minutes })),
    goals: parseGoals(goals),
    sent: keep,
    scope: 'all devices',
  });
  return { alerts, sent: [...keep, ...alerts.map((a) => a.key)] };
}
