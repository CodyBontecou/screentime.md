import { formatMinutes, hourLabel } from './summary.js';

/** The Overview's shared pieces (after time.md's home view): app-share slices for the donut,
 * and the insights strip. Pure functions: callers pass the numbers they already have, so the
 * phone and the computer show the same shares and say the same things. */

/** Categorical slots used for slices, in order. Slot `other` is the grey "Other" slice. */
export const sliceSlots = 6;

/** @typedef {{name:string,identifier?:string|null,minutes:number}} Named */
/** @typedef {{name:string,identifier:string|null,minutes:number,share:number,slot:number|'other'}} Slice */

/** The top `n` items as slices (share of the whole, 0–1) plus one "Other" slice for the rest.
 * Items under half a minute are left out; slots follow rank, so a slice and its legend row and
 * its row in the ranked table carry the same colour.
 * @param {Named[]} items Highest first. @param {number} [n] @returns {Slice[]} */
export function shareSlices(items, n = sliceSlots) {
  const kept = items.filter((x) => Number.isFinite(x.minutes) && x.minutes >= 0.5);
  const total = kept.reduce((a, x) => a + x.minutes, 0);
  if (!total) return [];
  const top = kept.slice(0, Math.min(n, sliceSlots));
  const rest = kept.slice(top.length).reduce((a, x) => a + x.minutes, 0);
  /** @type {Slice[]} */
  const out = top.map((x, i) => ({
    name: x.name,
    identifier: x.identifier ?? null,
    minutes: x.minutes,
    share: x.minutes / total,
    slot: i,
  }));
  if (rest >= 0.5)
    out.push({
      name: 'Other',
      identifier: null,
      minutes: rest,
      share: rest / total,
      slot: 'other',
    });
  return out;
}

/** Arcs for a donut, clockwise from 12 o'clock, in radians. A tiny gap separates neighbours
 * when there is more than one. @param {{share:number}[]} slices @param {number} [gap]
 * @returns {{start:number,end:number}[]} */
export function donutArcs(slices, gap = 0.03) {
  const tau = Math.PI * 2;
  const g = slices.length > 1 ? gap : 0;
  let at = 0;
  return slices.map((s) => {
    const sweep = s.share * tau;
    const start = at + Math.min(g / 2, sweep / 4);
    const end = at + sweep - Math.min(g / 2, sweep / 4);
    at += sweep;
    return { start, end };
  });
}

/** @typedef {'clock'|'trend-up'|'trend-down'|'star'|'grid'|'timer'|'bars'|'calendar'|'moon'|'flame'|'tag'} InsightIcon */
/** @typedef {{key:string,icon:InsightIcon,tone:'positive'|'negative'|'neutral',text:string}} Insight */

const weekdayPlural = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];

/**
 * @typedef {object} InsightInput
 * @property {'day'|'period'} scope A single day, or several days.
 * @property {boolean} [today] The day is today (still in progress).
 * @property {number|null} minutes Total for the day or period; `null` when unknown.
 * @property {number} [days] Days with data, for a period.
 * @property {number|null} [averageMinutes] Daily average, for a period.
 * @property {number|null} [previousMinutes] Same span just before (yesterday, previous 7 days).
 * @property {Named[]} [apps] Highest first.
 * @property {Named[]} [categories] Highest first.
 * @property {number|null} [peakHour] Clock hour with the most time.
 * @property {number} [peakHourMinutes]
 * @property {{name:string,minutes:number}|null} [longest] Longest single session.
 * @property {{label:string,count:number}[]} [lengths] Sessions per length bucket.
 * @property {(number|null)[]} [weekdays] Average minutes per weekday, Sunday = 0.
 */

/** The insights strip, most useful first. Each says what it measured; nothing is said about
 * unknown time, and comparisons are skipped when there is nothing to compare with.
 * @param {InsightInput} input @returns {Insight[]} */
export function overviewInsights(input) {
  /** @type {Insight[]} */
  const out = [];
  const minutes = input.minutes;
  if (minutes === null || !(minutes > 0)) return out;
  const day = input.scope === 'day';
  out.push({
    key: 'total',
    icon: 'clock',
    tone: 'neutral',
    text: day
      ? `${formatMinutes(minutes)} of screen time${input.today ? ' so far today' : ''}`
      : `${formatMinutes(minutes)} of screen time over ${input.days ?? 0} day${input.days === 1 ? '' : 's'}`,
  });
  const before = input.previousMinutes ?? null;
  // An unfinished day is not compared with a whole one.
  if (before !== null && before > 0 && !(day && input.today)) {
    const pct = Math.round(((minutes - before) / before) * 100);
    out.push({
      key: 'change',
      icon: pct > 0 ? 'trend-up' : 'trend-down',
      tone: pct > 0 ? 'negative' : pct < 0 ? 'positive' : 'neutral',
      text:
        pct === 0
          ? `Same as ${day ? 'the day before' : 'the period before'}`
          : `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than ${day ? 'the day before' : 'the period before'}`,
    });
  }
  if (!day && input.averageMinutes) {
    const h = input.averageMinutes / 60;
    out.push({
      key: 'average',
      icon: 'trend-down',
      tone: h < 4 ? 'positive' : h > 6 ? 'negative' : 'neutral',
      text: `Your daily average is ${formatMinutes(input.averageMinutes)}`,
    });
  }
  const apps = (input.apps ?? []).filter((a) => a.minutes >= 0.5);
  const top = apps[0];
  if (top) {
    out.push({
      key: 'top-app',
      icon: 'star',
      tone: 'neutral',
      text: `${top.name} is ${Math.round((top.minutes / minutes) * 100)}% of your screen time`,
    });
  }
  const category = (input.categories ?? []).find((c) => c.name !== 'Other' && c.minutes >= 0.5);
  if (category)
    out.push({
      key: 'top-category',
      icon: 'tag',
      tone: 'neutral',
      text: `Most time went to ${category.name} (${formatMinutes(category.minutes)})`,
    });
  if (
    input.peakHour !== null &&
    input.peakHour !== undefined &&
    (input.peakHourMinutes ?? 0) >= 0.5
  )
    out.push({
      key: 'peak',
      icon: 'flame',
      tone: 'neutral',
      text: `Busiest hour: ${hourLabel(input.peakHour)}–${hourLabel((input.peakHour + 1) % 24)} (${formatMinutes(input.peakHourMinutes ?? 0)})`,
    });
  if (apps.length)
    out.push({
      key: 'apps',
      icon: 'grid',
      tone: 'neutral',
      text: `You used ${apps.length} app${apps.length === 1 ? '' : 's'}`,
    });
  if (input.longest && input.longest.minutes >= 1)
    out.push({
      key: 'longest',
      icon: 'timer',
      tone: input.longest.minutes > 120 ? 'negative' : 'neutral',
      text: `Longest session: ${formatMinutes(input.longest.minutes)} in ${input.longest.name}`,
    });
  const bucket = (input.lengths ?? []).reduce(
    (/** @type {{label:string,count:number}|null} */ best, b) =>
      b.count > (best?.count ?? 0) ? b : best,
    null,
  );
  if (bucket)
    out.push({
      key: 'lengths',
      icon: 'bars',
      tone: 'neutral',
      text: `Most sessions are ${bucket.label.toLowerCase()} long (${bucket.count} session${bucket.count === 1 ? '' : 's'})`,
    });
  const weekdays = (input.weekdays ?? [])
    .map((m, w) => ({ w, m }))
    .filter((x) => x.m !== null && x.m > 0);
  if (weekdays.length > 1) {
    const sortedDays = [...weekdays].sort((a, b) => (b.m ?? 0) - (a.m ?? 0));
    const busiest = /** @type {{w:number,m:number}} */ (sortedDays[0]);
    const lightest = /** @type {{w:number,m:number}} */ (sortedDays[sortedDays.length - 1]);
    out.push({
      key: 'busiest-weekday',
      icon: 'calendar',
      tone: 'neutral',
      text: `${weekdayPlural[busiest.w]} are your busiest: ${formatMinutes(busiest.m)} on average`,
    });
    if (lightest.w !== busiest.w)
      out.push({
        key: 'lightest-weekday',
        icon: 'moon',
        tone: 'positive',
        text: `${weekdayPlural[lightest.w]} are your lightest: ${formatMinutes(lightest.m)} on average`,
      });
  }
  return out;
}

/** The hour with the most known minutes, or `null` when no hour has half a minute or more
 * (less shows as "0m", which reads as a peak of nothing).
 * @param {{hour:number,minutes:number|null}[]} hours */
export function peakHour(hours) {
  /** @type {{hour:number,minutes:number}|null} */
  let best = null;
  for (const h of hours)
    if (h.minutes !== null && h.minutes >= 0.5 && (!best || h.minutes > best.minutes))
      best = { hour: h.hour, minutes: h.minutes };
  return best;
}

/** Change against a previous total as a whole percent, or `null` with nothing to compare.
 * @param {number|null} now @param {number|null} before */
export function changePct(now, before) {
  if (now === null || before === null || !(before > 0)) return null;
  return Math.round(((now - before) / before) * 100);
}

/** A share (0–1) as a whole percent for labels; a small non-zero share reads "<1%", not "0%".
 * @param {number} share */
export function sharePct(share) {
  if (share > 0 && share < 0.005) return '<1%';
  return `${Math.round(share * 100)}%`;
}
