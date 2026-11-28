import { formatMinutes, hourLabel } from './summary.js';

/** @typedef {{apps:boolean,websites:boolean,pickups:boolean,categories:boolean}} Include */
/** @typedef {{date:string,apps:import('./summary.js').DaySummary|null,websites:import('./summary.js').DaySummary|null,include:Include,partial:boolean,generatedAt:string,platform:string}} DayNote */
/** @typedef {'md'|'json'|'csv'} Format */
/** @typedef {{name:string,content:string,mime:string,format:Format}} ExportFile */

export const formats = /** @type {const} */ (['md', 'json', 'csv']);
const mimes = { md: 'text/markdown', json: 'application/json', csv: 'text/csv' };

/** "Wednesday, Nov 26" from YYYY-MM-DD without depending on the runtime time zone.
 * @param {string} date */
export function dateTitle(date) {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  const value = new Date(Date.UTC(y, m - 1, d));
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
    value.getUTCDay()
  ];
  const month = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ][m - 1];
  return `${weekday}, ${month} ${d}`;
}

/** @param {DayNote} note @param {Format} format @returns {ExportFile} */
export function exportFile(note, format) {
  const content = format === 'md' ? markdown(note) : format === 'json' ? json(note) : csv(note);
  return { name: `${note.date}.${format}`, content, mime: mimes[format], format };
}

/** Whole minutes, with "<1" for time that rounds to zero. @param {number} minutes */
const mins = (minutes) => (minutes > 0 && minutes < 0.5 ? '<1' : String(Math.round(minutes)));
/** @param {string} value */
const cell = (value) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** @param {string} value */
const yamlString = (value) => JSON.stringify(value);

/** @param {DayNote} note */
export function markdown(note) {
  const main = note.apps?.series[0];
  const lines = ['---', `date: ${note.date}`];
  if (main) {
    lines.push(`screen_time_minutes: ${Math.round(main.minutes)}`);
    if (note.include.pickups && main.pickups !== null) lines.push(`pickups: ${main.pickups}`);
    if (note.include.pickups && main.notifications !== null)
      lines.push(`notifications: ${main.notifications}`);
    lines.push(`unknown_hours: [${main.unknownHours.join(', ')}]`);
    if (main.device) lines.push(`device: ${yamlString(main.device)}`);
  } else lines.push('screen_time_minutes: null');
  if (note.partial) lines.push('partial: true');
  lines.push('source: screentime.md', `generated: ${note.generatedAt}`, '---', '');
  lines.push(`# ${dateTitle(note.date)}`, '');
  if (note.partial) lines.push('> Partial day — this note is refreshed until the day ends.', '');
  const apps = note.apps?.series ?? [];
  if (!apps.length) lines.push('No screen-time records for this day.', '');
  for (const series of apps) {
    if (apps.length > 1 || series.device) lines.push(`## ${series.device || 'Device'}`, '');
    const stats = [`**Screen time** ${formatMinutes(series.minutes)}`];
    if (note.include.pickups && series.pickups !== null)
      stats.push(`**Pickups** ${series.pickups}`);
    if (note.include.pickups && series.notifications !== null)
      stats.push(`**Notifications** ${series.notifications}`);
    lines.push(stats.join(' · '), '');
    const hours = series.hours.filter((h) => h.minutes !== null);
    if (hours.length) {
      lines.push('| Hour | Minutes | Top apps |', '| --- | ---: | --- |');
      for (const h of hours)
        lines.push(
          `| ${hourLabel(h.hour)} | ${mins(h.minutes ?? 0)} | ${cell(
            h.apps
              .slice(0, 3)
              .map((a) => `${a.name} ${mins(a.minutes)}`)
              .join(', '),
          )} |`,
        );
      lines.push('');
    }
    if (hours.some((h) => (h.minutes ?? 0) > 60))
      lines.push(
        'Some hours add up to more than 60 minutes: iOS counts apps used at the same moment (for example a system sheet over an app) separately.',
        '',
      );
    if (series.unknownHours.length)
      lines.push(
        `Unknown hours (no records, not zero): ${series.unknownHours.map(hourLabel).join(', ')}`,
        '',
      );
    if (series.unallocated)
      lines.push(
        `${series.unallocated} records span more than one hour and are counted in the total only.`,
        '',
      );
    if (note.include.apps && series.apps.length) {
      lines.push('### Apps', '', '| App | Minutes |', '| --- | ---: |');
      for (const a of series.apps.slice(0, 20))
        lines.push(`| ${cell(a.name)} | ${mins(a.minutes)} |`);
      lines.push('');
    }
    if (note.include.categories && series.categories.length) {
      lines.push('### Categories', '', '| Category | Minutes |', '| --- | ---: |');
      for (const c of series.categories) lines.push(`| ${cell(c.name)} | ${mins(c.minutes)} |`);
      lines.push('');
    }
  }
  const web = note.websites?.series[0];
  if (note.include.websites && web?.apps.length) {
    lines.push('### Websites', '', '| Domain | Minutes |', '| --- | ---: |');
    for (const a of web.apps.slice(0, 20))
      lines.push(`| ${cell(a.identifier)} | ${mins(a.minutes)} |`);
    lines.push('');
  }
  if (note.apps?.otherSeries)
    lines.push(
      `${note.apps.otherSeries} other device(s) on this Screen Time account are left out.`,
      '',
    );
  return lines.join('\n');
}

/** Stable, versioned JSON. Unknown hours are null, never zero.
 * @param {DayNote} note */
export function json(note) {
  /** @param {import('./summary.js').SeriesSummary} s */
  const series = (s) => ({
    device: s.device || null,
    source: s.source,
    type: s.type,
    granularity: s.granularity,
    minutes: s.minutes,
    pickups: note.include.pickups ? s.pickups : undefined,
    notifications: note.include.pickups ? s.notifications : undefined,
    unknownHours: s.unknownHours,
    unallocatedRecords: s.unallocated,
    hours: s.hours.map((h) => ({ hour: h.hour, minutes: h.minutes, apps: h.apps })),
    apps: note.include.apps ? s.apps : undefined,
    categories: note.include.categories ? s.categories : undefined,
  });
  return `${JSON.stringify(
    {
      schema: 'screentime.md/day.v1',
      date: note.date,
      partial: note.partial,
      generatedAt: note.generatedAt,
      platform: note.platform,
      apps: note.apps?.series.map(series) ?? [],
      websites: note.include.websites ? (note.websites?.series.map(series) ?? []) : undefined,
      otherDevices: note.apps?.otherSeries ?? 0,
    },
    null,
    2,
  )}\n`;
}

/** One row per app per allocated hour. Hour-spanning records appear with an empty hour.
 * @param {DayNote} note */
export function csv(note) {
  /** @param {string|number|null} v */
  const q = (v) => {
    if (v === null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['date', 'kind', 'device', 'hour', 'identifier', 'name', 'category', 'minutes']];
  /** @param {string} kind @param {import('./summary.js').DaySummary|null} summary */
  const add = (kind, summary) => {
    for (const s of summary?.series ?? [])
      for (const h of s.hours)
        for (const a of h.apps)
          rows.push([
            note.date,
            kind,
            s.device,
            String(h.hour),
            a.identifier,
            a.name,
            a.category,
            String(a.minutes),
          ]);
  };
  add('app', note.apps);
  if (note.include.websites) add('website', note.websites);
  return `${rows.map((r) => r.map(q).join(',')).join('\n')}\n`;
}
