import { formatMinutes, hourLabel } from './summary.js';
import { UNKNOWN } from './places.js';

/** @typedef {{apps:boolean,websites:boolean,pickups:boolean,categories:boolean}} Include */
/** Places from Whereday for this day (core/places.js), and which formats show them.
 * @typedef {{hours:import('./places.js').PlaceHour[],totals:import('./places.js').PlaceTotal[],formats:{md:boolean,json:boolean,csv:boolean}}} NotePlaces */
/** @typedef {{date:string,apps:import('./summary.js').DaySummary|null,websites:import('./summary.js').DaySummary|null,include:Include,partial:boolean,generatedAt:string,platform:string,places?:NotePlaces|null}} DayNote */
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

/** The note as the person's Include choices allow, applied once before any serializer runs:
 * with Apps off the app series keep hour and day minutes but no app lists (website entries stay);
 * with Categories off `category` and the series categories go; with Pickups off `pickups` and
 * `notifications` go from every entry and from the series. The keys go, not just the values.
 * @param {DayNote} note @returns {DayNote} */
export function applyNoteInclude(note) {
  const { include } = note;
  /** @template {{category?:string,pickups?:number|null,notifications?:number|null}} T @param {T} a */
  const plain = (a) => {
    const { category, pickups, notifications, ...rest } = a;
    return {
      ...rest,
      ...(include.categories && category !== undefined ? { category } : {}),
      ...(include.pickups && pickups !== undefined ? { pickups, notifications } : {}),
    };
  };
  /** @param {import('./summary.js').DaySummary|null} d @param {boolean} keep */
  const day = (d, keep) => {
    if (!d) return d;
    return {
      ...d,
      series: d.series.map((s) => {
        const { pickups, notifications, categories, ...rest } = s;
        return /** @type {import('./summary.js').SeriesSummary} */ ({
          ...rest,
          ...(include.pickups ? { pickups, notifications } : {}),
          ...(include.categories ? { categories } : {}),
          apps: keep ? s.apps.map(plain) : [],
          hours: s.hours.map((h) => ({ ...h, apps: keep ? h.apps.map(plain) : [] })),
        });
      }),
    };
  };
  return { ...note, apps: day(note.apps, include.apps), websites: day(note.websites, true) };
}

/** @param {DayNote} note */
export function markdown(note) {
  note = applyNoteInclude(note);
  const main = note.apps?.series[0];
  const places = note.places?.formats.md ? note.places : null;
  /** @param {number} hour */
  const placeOf = (hour) => places?.hours.find((p) => p.hour === hour)?.name ?? UNKNOWN;
  const lines = ['---', `date: ${note.date}`];
  if (main) {
    lines.push(`screen_time_minutes: ${Math.round(main.minutes)}`);
    if (note.include.pickups && main.pickups !== null) lines.push(`pickups: ${main.pickups}`);
    if (note.include.pickups && main.notifications !== null)
      lines.push(`notifications: ${main.notifications}`);
    lines.push(`unknown_hours: [${main.unknownHours.join(', ')}]`);
    const named = places?.totals.filter((t) => t.kind === 'place').map((t) => yamlString(t.name));
    if (named?.length) lines.push(`places: [${named.join(', ')}]`);
    if (main.device) lines.push(`device: ${yamlString(main.device)}`);
  } else lines.push('screen_time_minutes: null');
  if (note.partial) lines.push('partial: true');
  lines.push('source: screentime.md', `generated: ${note.generatedAt}`, '---', '');
  lines.push(`# ${dateTitle(note.date)}`, '');
  if (note.partial) lines.push('> Partial day — this note is refreshed until the day ends.', '');
  const topApps = note.include.apps;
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
      lines.push(
        `| Hour |${places ? ' Place |' : ''} Minutes |${topApps ? ' Top apps |' : ''}`,
        `| --- |${places ? ' --- |' : ''} ---: |${topApps ? ' --- |' : ''}`,
      );
      for (const h of hours)
        lines.push(
          `| ${hourLabel(h.hour)} |${places ? ` ${cell(placeOf(h.hour))} |` : ''} ${mins(h.minutes ?? 0)} |${
            topApps
              ? ` ${cell(
                  h.apps
                    .slice(0, 3)
                    .map((a) => `${a.name} ${mins(a.minutes)}`)
                    .join(', '),
                )} |`
              : ''
          }`,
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
        series.unallocated === 1
          ? '1 record spans more than one hour and is counted in the total only.'
          : `${series.unallocated} records span more than one hour and are counted in the total only.`,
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
  if (places?.totals.length) {
    lines.push('### Places', '', '| Place | Minutes |', '| --- | ---: |');
    for (const t of places.totals) lines.push(`| ${cell(t.name)} | ${mins(t.minutes)} |`);
    lines.push(
      '',
      'Places come from Whereday. Each hour is labelled with where most of it was spent.',
      '',
    );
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
  note = applyNoteInclude(note);
  const places = note.places?.formats.json ? note.places : null;
  /** @param {number} hour */
  const place = (hour) => {
    const p = places?.hours.find((x) => x.hour === hour);
    return p ? { place: p.kind === 'place' ? p.name : null, placeKind: p.kind } : {};
  };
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
    hours: s.hours.map((h) => ({
      hour: h.hour,
      minutes: h.minutes,
      ...place(h.hour),
      apps: h.apps,
    })),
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
      places: places
        ? {
            source: 'Whereday',
            totals: places.totals.map((t) => ({ kind: t.kind, name: t.name, minutes: t.minutes })),
          }
        : undefined,
    },
    null,
    2,
  )}\n`;
}

/** One row per app per allocated hour. Hour-spanning records appear with an empty hour.
 * @param {DayNote} note */
export function csv(note) {
  note = applyNoteInclude(note);
  /** @param {string|number|null} v */
  const q = (v) => {
    if (v === null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const places = note.places?.formats.csv ? note.places : null;
  // The place column goes last, so readers of the older layout keep working.
  const header = ['date', 'kind', 'device', 'hour', 'identifier', 'name', 'category', 'minutes'];
  const rows = [places ? [...header, 'place'] : header];
  /** @param {number} hour */
  const placeOf = (hour) => places?.hours.find((p) => p.hour === hour)?.name ?? UNKNOWN;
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
            a.category ?? null,
            String(a.minutes),
            ...(places ? [placeOf(h.hour)] : []),
          ]);
  };
  if (note.include.apps) add('app', note.apps);
  if (note.include.websites) add('website', note.websites);
  return `${rows.map((r) => r.map(q).join(',')).join('\n')}\n`;
}
