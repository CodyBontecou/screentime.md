import { formatMinutes } from './summary.js';

/** Sync freshness, weekly summaries and daily goals, shared so phone and computer say the same
 * thing. Pure functions: callers pass `now` and the numbers. */

const hour = 3600000;

/** How fresh another device's synced data is.
 * @param {string|null|undefined} updatedAt ISO time the device last wrote its file
 * @param {number} now
 * @returns {{state:'fresh'|'stale'|'old'|'never',ageMs:number|null,label:string}} */
export function syncHealth(updatedAt, now) {
  const t = updatedAt ? Date.parse(updatedAt) : NaN;
  if (!Number.isFinite(t)) return { state: 'never', ageMs: null, label: 'never synced' };
  const age = Math.max(0, now - t);
  const state = age > 72 * hour ? 'old' : age > 24 * hour ? 'stale' : 'fresh';
  return {
    state,
    ageMs: age,
    label: `${state === 'fresh' ? 'synced' : 'last synced'} ${ago(age)}`,
  };
}

/** @param {number} ms */
export function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** @typedef {{date:string,minutes:number,categories:{name:string,minutes:number}[],apps:{name:string,minutes:number}[]}} DayTotal */
/** @typedef {{days:number,totalMinutes:number,dailyAverage:number,previousAverage:number|null,changePct:number|null,topCategory:{name:string,minutes:number}|null,topApp:{name:string,minutes:number}|null,busiest:{date:string,minutes:number}|null}} WeekSummary */

/** Summarize a week of daily totals (only days that have data count toward the average).
 * @param {DayTotal[]} week @param {DayTotal[]} previous @returns {WeekSummary} */
export function weekSummary(week, previous) {
  const withData = week.filter((d) => d.minutes > 0);
  const total = withData.reduce((s, d) => s + d.minutes, 0);
  const avg = withData.length ? total / withData.length : 0;
  const prev = previous.filter((d) => d.minutes > 0);
  const prevAvg = prev.length ? prev.reduce((s, d) => s + d.minutes, 0) / prev.length : null;
  /** @param {(d:DayTotal)=>{name:string,minutes:number}[]} pick */
  const top = (pick) => {
    /** @type {Map<string,number>} */
    const m = new Map();
    for (const d of withData)
      for (const x of pick(d)) m.set(x.name, (m.get(x.name) ?? 0) + x.minutes);
    const best = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    return best ? { name: best[0], minutes: Math.round(best[1]) } : null;
  };
  const busiest = [...withData].sort((a, b) => b.minutes - a.minutes)[0];
  return {
    days: withData.length,
    totalMinutes: Math.round(total),
    dailyAverage: Math.round(avg),
    previousAverage: prevAvg === null ? null : Math.round(prevAvg),
    changePct: prevAvg ? Math.round(((avg - prevAvg) / prevAvg) * 100) : null,
    topCategory: top((d) => d.categories.filter((c) => c.name !== 'Other')),
    topApp: top((d) => d.apps),
    busiest: busiest ? { date: busiest.date, minutes: Math.round(busiest.minutes) } : null,
  };
}

/** Notification text for a week summary. @param {WeekSummary} w @param {string} scope e.g. "all devices" */
export function weekText(w, scope) {
  if (!w.days)
    return { title: 'Your week in screen time', body: `No screen time recorded on ${scope}.` };
  const change =
    w.changePct === null
      ? ''
      : w.changePct === 0
        ? ', same as last week'
        : `, ${Math.abs(w.changePct)}% ${w.changePct > 0 ? 'more' : 'less'} than last week`;
  const parts = [`${formatMinutes(w.dailyAverage)} a day on ${scope}${change}.`];
  if (w.topCategory)
    parts.push(`Most time: ${w.topCategory.name} (${formatMinutes(w.topCategory.minutes)}).`);
  if (w.topApp) parts.push(`Top app: ${w.topApp.name}.`);
  return { title: 'Your week in screen time', body: parts.join(' ') };
}

/** @typedef {{dailyMinutes:number|null,categories:Record<string,number>}} Goals */

/** @param {unknown} value @returns {Goals} */
export function parseGoals(value) {
  const v = value && typeof value === 'object' ? /** @type {Record<string,unknown>} */ (value) : {};
  const mins = (/** @type {unknown} */ x) =>
    typeof x === 'number' && Number.isFinite(x) && x >= 5 && x <= 24 * 60 ? Math.round(x) : null;
  /** @type {Record<string,number>} */
  const categories = {};
  if (v.categories && typeof v.categories === 'object')
    for (const [k, x] of Object.entries(/** @type {Record<string,unknown>} */ (v.categories)).slice(
      0,
      20,
    )) {
      const m = mins(x);
      if (m !== null && k.length <= 60) categories[k] = m;
    }
  return { dailyMinutes: mins(v.dailyMinutes), categories };
}

/** Progress toward one limit. @param {number} minutes @param {number} limit */
export function goalStatus(minutes, limit) {
  const pct = limit > 0 ? Math.round((minutes / limit) * 100) : 0;
  return {
    pct,
    state: /** @type {'under'|'near'|'over'} */ (
      pct >= 100 ? 'over' : pct >= 80 ? 'near' : 'under'
    ),
  };
}

/** Gentle alerts that are due for today: each limit alerts once when it nears (80%) and once when
 * it is passed. `sent` holds keys already notified; callers store the returned keys.
 * @param {{date:string,minutes:number,categories:{name:string,minutes:number}[],goals:Goals,sent:string[],scope:string}} input
 * @returns {{key:string,title:string,body:string}[]} */
export function dueGoalAlerts(input) {
  /** @type {{key:string,title:string,body:string}[]} */
  const out = [];
  const sent = new Set(input.sent);
  /** @param {string} id @param {string} label @param {number} minutes @param {number} limit */
  const check = (id, label, minutes, limit) => {
    const { state } = goalStatus(minutes, limit);
    if (state === 'under') return;
    const key = `${input.date}:${id}:${state}`;
    // Passing the limit supersedes the "nearly there" alert when both are new.
    if (sent.has(key) || (state === 'near' && sent.has(`${input.date}:${id}:over`))) return;
    out.push({
      key,
      title: state === 'over' ? `${label}: over your goal` : `${label}: nearly at your goal`,
      body: `${formatMinutes(minutes)} of ${formatMinutes(limit)} today on ${input.scope}.`,
    });
  };
  if (input.goals.dailyMinutes)
    check('total', 'Screen time', input.minutes, input.goals.dailyMinutes);
  for (const [name, limit] of Object.entries(input.goals.categories))
    check(`cat:${name}`, name, input.categories.find((c) => c.name === name)?.minutes ?? 0, limit);
  return out;
}
