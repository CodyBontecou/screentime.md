/** Places from Whereday (docs/places.md). screentime.md never asks for location: it reads the
 * daily JSON files Whereday exports into a folder the user picks, and labels each local clock
 * hour with the place where most of it was spent. Pure functions only. */

/** A visit as screentime.md keeps it: no coordinates, no address beyond a fallback name.
 * @typedef {{start:number,end:number|null,name:string}} Visit */
/** @typedef {{ok:true,exportDate:number|null,visits:Visit[]}|{ok:false,reason:'json'|'no-visits'}} ParsedWhereday */
/** A stretch of time at one place. @typedef {{start:number,end:number,name:string}} PlaceInterval */
/** @typedef {'place'|'moving'|'unknown'} PlaceKind */
/** @typedef {{kind:PlaceKind,name:string,start:number,end:number}} PlacePart */
/** One clock hour's label, with the pieces it is made of (for the hour detail).
 * @typedef {{hour:number,start:number,end:number,kind:PlaceKind,name:string,parts:PlacePart[]}} PlaceHour */
/** Screen time spent at one label over a day or a range.
 * @typedef {{kind:PlaceKind,name:string,minutes:number,hours:number,apps:{identifier:string,name:string,minutes:number}[]}} PlaceTotal */
/** @typedef {{minMinutes:number,gapHours:number}} PlaceRules */
/** @typedef {{folderId:string|null,folderName:string,strip:boolean,notes:{md:boolean,json:boolean,csv:boolean},rules:PlaceRules,promoDismissed:boolean}} PlaceSettings */

/** An hour is labelled with a place only when it covers at least `minMinutes` of it; gaps
 * between two visits up to `gapHours` long count as moving, longer gaps as unknown. */
export const PLACE_RULES = /** @type {PlaceRules} */ ({ minMinutes: 20, gapHours: 2 });
/** A visit without a departure (still there when Whereday exported) runs at most this long. */
export const OPEN_VISIT_CAP_MS = 12 * 3600000;
export const MOVING = 'Moving';
export const UNKNOWN = 'Unknown';
/** Today's hours after the newest export, until Whereday writes today's file. */
export const WAITING = 'Waiting for export';
/** Whereday's App Store listing; screentime.md links there to get the app. */
export const WHEREDAY_APP_ID = '6761960794';
/** Whereday's Google Play package. */
export const WHEREDAY_ANDROID_ID = 'com.bontecou.whereday';

/** @returns {PlaceSettings} */
export function defaultPlaceSettings() {
  return {
    folderId: null,
    folderName: '',
    strip: true,
    notes: { md: true, json: true, csv: true },
    rules: { ...PLACE_RULES },
    promoDismissed: false,
  };
}

/** Merge stored JSON over defaults, dropping anything invalid. @param {unknown} value
 * @returns {PlaceSettings} */
export function parsePlaceSettings(value) {
  const base = defaultPlaceSettings();
  if (!value || typeof value !== 'object') return base;
  const v = /** @type {Record<string,any>} */ (value);
  const bool = (/** @type {unknown} */ x, /** @type {boolean} */ d) =>
    typeof x === 'boolean' ? x : d;
  const int = (
    /** @type {unknown} */ x,
    /** @type {number} */ d,
    /** @type {number} */ lo,
    /** @type {number} */ hi,
  ) =>
    Number.isInteger(x) && /** @type {number} */ (x) >= lo && /** @type {number} */ (x) <= hi
      ? /** @type {number} */ (x)
      : d;
  const notes = v.notes ?? {};
  const rules = v.rules ?? {};
  return {
    folderId: typeof v.folderId === 'string' && v.folderId ? v.folderId : null,
    folderName: typeof v.folderName === 'string' ? v.folderName.slice(0, 200) : '',
    strip: bool(v.strip, base.strip),
    notes: {
      md: bool(notes.md, base.notes.md),
      json: bool(notes.json, base.notes.json),
      csv: bool(notes.csv, base.notes.csv),
    },
    rules: {
      minMinutes: int(rules.minMinutes, base.rules.minMinutes, 5, 55),
      gapHours: int(rules.gapHours, base.rules.gapHours, 0, 6),
    },
    promoDismissed: bool(v.promoDismissed, false),
  };
}

/** @param {unknown} value */
function time(value) {
  if (typeof value !== 'string') return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/** Read one Whereday JSON export. Visits files (`{exportDate, visits}`) and "All data" files
 * (`{exportDate, visits, points}`) both work; points-only and outings files have no visits.
 * Only arrival, departure and the place name are kept.
 * @param {string} text @returns {ParsedWhereday} */
export function parseWhereday(text) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { ok: false, reason: 'json' };
  const root = /** @type {Record<string,unknown>} */ (value);
  if (!Array.isArray(root.visits)) {
    return Array.isArray(root.points) || Array.isArray(root.outings)
      ? { ok: false, reason: 'no-visits' }
      : { ok: false, reason: 'json' };
  }
  /** @type {Visit[]} */
  const visits = [];
  for (const item of root.visits) {
    if (!item || typeof item !== 'object') continue;
    const v = /** @type {Record<string,unknown>} */ (item);
    const start = time(v.arrivedAt);
    if (start === null) continue;
    const departed = time(v.departedAt);
    const end = departed !== null && departed > start ? departed : null;
    const label = [v.locationName, v.address].find(
      (x) => typeof x === 'string' && x.trim().length > 0,
    );
    const name = typeof label === 'string' ? label.trim().slice(0, 120) : 'Unnamed place';
    visits.push({ start, end, name });
  }
  return { ok: true, exportDate: time(root.exportDate), visits };
}

/** Visits from several files, oldest first. A visit in two files (a day exported twice, or a
 * neighbouring day's file) is kept once, preferring the copy that knows its departure.
 * @param {Visit[][]} lists @returns {Visit[]} */
export function mergeVisits(lists) {
  /** @type {Map<number,Visit>} */
  const byStart = new Map();
  for (const list of lists)
    for (const v of list) {
      const had = byStart.get(v.start);
      if (!had || (had.end === null && v.end !== null) || (v.end ?? 0) > (had.end ?? Infinity))
        byStart.set(v.start, v);
    }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

/** Visits as non-overlapping stretches of time. A visit still open when Whereday exported runs
 * to the next arrival, else to `until` (the newest export, or now), and never past 12 hours.
 * @param {Visit[]} visits oldest first @param {number} until @returns {PlaceInterval[]} */
export function placeIntervals(visits, until) {
  /** @type {PlaceInterval[]} */
  const out = [];
  visits.forEach((v, i) => {
    const next = visits[i + 1]?.start ?? Infinity;
    const open = v.end === null;
    const end = open
      ? Math.min(next, until, v.start + OPEN_VISIT_CAP_MS)
      : Math.min(v.end ?? 0, next);
    if (end > v.start) out.push({ start: v.start, end, name: v.name });
  });
  return out;
}

/** The pieces of [start, end): places, the short gaps between them (moving) and the rest
 * (unknown). @param {PlaceInterval[]} intervals @param {number} start @param {number} end
 * @param {PlaceRules} rules @returns {PlacePart[]} */
export function placeParts(intervals, start, end, rules = PLACE_RULES) {
  /** @type {PlacePart[]} */
  const parts = [];
  /** @param {PlaceKind} kind @param {string} name @param {number} a @param {number} b */
  const add = (kind, name, a, b) => {
    const s = Math.max(a, start);
    const e = Math.min(b, end);
    if (e <= s) return;
    const prev = parts.at(-1);
    if (prev && prev.kind === kind && prev.name === name && prev.end === s) prev.end = e;
    else parts.push({ kind, name, start: s, end: e });
  };
  let cursor = start;
  intervals.forEach((iv, i) => {
    if (iv.end <= start || iv.start >= end) return;
    const prev = intervals[i - 1];
    if (iv.start > cursor) {
      const moving = !!prev && iv.start - prev.end <= rules.gapHours * 3600000;
      add(moving ? 'moving' : 'unknown', moving ? MOVING : UNKNOWN, cursor, iv.start);
    }
    add('place', iv.name, iv.start, iv.end);
    cursor = Math.max(cursor, iv.end);
  });
  if (cursor < end) {
    // After the last stretch in range: moving only when another visit follows soon after.
    const last = intervals.filter((iv) => iv.end <= cursor).at(-1);
    const following = intervals.find((iv) => iv.start >= cursor);
    const moving = !!last && !!following && following.start - last.end <= rules.gapHours * 3600000;
    add(moving ? 'moving' : 'unknown', moving ? MOVING : UNKNOWN, cursor, end);
  }
  return parts;
}

/** Label each clock hour with the place that covers most of it, if it covers at least
 * `rules.minMinutes`; otherwise moving, if that covers enough; otherwise unknown. Ties go to the
 * place reached first. Hours are labelled whole and never split.
 * @param {import('./days.js').HourSlot[]} slots one day's slots
 * @param {PlaceInterval[]} intervals @param {PlaceRules} [rules] @returns {PlaceHour[]} */
export function placeHours(slots, intervals, rules = PLACE_RULES) {
  const min = rules.minMinutes * 60000;
  return slots.map((slot) => {
    const parts = placeParts(intervals, slot.start, slot.end, rules);
    /** @type {Map<string,{kind:PlaceKind,name:string,ms:number,first:number}>} */
    const cover = new Map();
    for (const p of parts) {
      const key = `${p.kind}:${p.name}`;
      const c = cover.get(key) ?? { kind: p.kind, name: p.name, ms: 0, first: p.start };
      c.ms += p.end - p.start;
      cover.set(key, c);
    }
    const ranked = [...cover.values()].sort((a, b) => b.ms - a.ms || a.first - b.first);
    const place = ranked.find((c) => c.kind === 'place' && c.ms >= min);
    const moving = ranked.find((c) => c.kind === 'moving' && c.ms >= min);
    const label = place ?? moving;
    return {
      hour: slot.hour,
      start: slot.start,
      end: slot.end,
      kind: label ? label.kind : 'unknown',
      name: label ? label.name : UNKNOWN,
      parts,
    };
  });
}

/** Screen time per label. Hours without screen-time records count nowhere (unknown, not zero);
 * hours with records but no place count as Unknown. Places first by minutes, then Moving, then
 * Unknown. @param {import('./summary.js').HourTotal[]} hours @param {PlaceHour[]} places
 * @returns {PlaceTotal[]} */
export function placeTotals(hours, places) {
  /** @type {Map<string,{kind:PlaceKind,name:string,minutes:number,hours:number,apps:Map<string,{identifier:string,name:string,minutes:number}>}>} */
  const totals = new Map();
  for (const h of hours) {
    if (h.minutes === null) continue;
    const p = places.find((x) => x.hour === h.hour);
    const kind = p?.kind ?? 'unknown';
    const name = p?.name ?? UNKNOWN;
    const key = `${kind}:${name}`;
    const t = totals.get(key) ?? { kind, name, minutes: 0, hours: 0, apps: new Map() };
    t.minutes += h.minutes;
    t.hours++;
    // By name: in the all-devices view the same app on two devices has two identifiers.
    for (const a of h.apps) {
      const app = t.apps.get(a.name) ?? { identifier: a.identifier, name: a.name, minutes: 0 };
      app.minutes += a.minutes;
      t.apps.set(a.name, app);
    }
    totals.set(key, t);
  }
  const rank = { place: 0, moving: 1, unknown: 2 };
  return [...totals.values()]
    .map((t) => ({
      ...t,
      minutes: Math.round(t.minutes * 10) / 10,
      apps: [...t.apps.values()]
        .map((a) => ({ ...a, minutes: Math.round(a.minutes * 10) / 10 }))
        .sort((a, b) => b.minutes - a.minutes),
    }))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || b.minutes - a.minutes);
}

/** Totals over several days, merged by label. @param {PlaceTotal[][]} days @returns {PlaceTotal[]} */
export function sumPlaceTotals(days) {
  /** @type {Map<string,PlaceTotal>} */
  const out = new Map();
  for (const day of days)
    for (const t of day) {
      const key = `${t.kind}:${t.name}`;
      const had = out.get(key);
      if (!had) {
        out.set(key, { ...t, apps: t.apps.map((a) => ({ ...a })) });
        continue;
      }
      had.minutes = Math.round((had.minutes + t.minutes) * 10) / 10;
      had.hours += t.hours;
      for (const a of t.apps) {
        const app = had.apps.find((x) => x.name === a.name);
        if (app) app.minutes = Math.round((app.minutes + a.minutes) * 10) / 10;
        else had.apps.push({ ...a });
      }
      had.apps.sort((a, b) => b.minutes - a.minutes);
    }
  const rank = { place: 0, moving: 1, unknown: 2 };
  return [...out.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.minutes - a.minutes);
}

/** The local date (YYYY-MM-DD) in a Whereday file name, if it has one (the default name is
 * "Whereday - Wednesday 2026-12-02 - visits.json"). @param {string} name */
export function fileDate(name) {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** What a file in the folder looks like from its name. @param {string} name
 * @returns {'json'|'other-format'|'unrelated'} */
export function fileKind(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  const whereday = /whereday|isome|daily track/.test(lower);
  return whereday && /\.(csv|md|gpx|kml|geojson)$/.test(lower) ? 'other-format' : 'unrelated';
}

/** @typedef {{name:string,date:string|null,status:'ok'|'pending'|'bad'|'no-visits'|'other-format'|'unrelated',visits:number,exportDate:number|null}} ScannedFile */
/** @typedef {'ready'|'empty'|'wrong-format'|'no-visits'|'pending'} FolderState */
/** @typedef {{state:FolderState,days:string[],first:string|null,last:string|null,newestExport:number|null,pending:number,skipped:{name:string,reason:string}[],formats:string[],unrelated:number,files:number}} FolderReport */

/** Sum up a folder scan for the setup screen. Ready means at least one day with visits.
 * @param {ScannedFile[]} files @returns {FolderReport} */
export function folderReport(files) {
  const usable = files.filter((f) => f.status === 'ok');
  const days = [...new Set(usable.map((f) => f.date).filter((d) => typeof d === 'string'))].sort();
  const pending = files.filter((f) => f.status === 'pending').length;
  const other = files.filter((f) => f.status === 'other-format');
  const noVisits = files.filter((f) => f.status === 'no-visits').length;
  const exports = usable.map((f) => f.exportDate).filter((t) => t !== null);
  // A day exported twice under two names: the newer file wins, the other is listed as skipped.
  const seen = new Map();
  /** @type {{name:string,reason:string}[]} */
  const skipped = [];
  for (const f of [...usable].sort((a, b) => (b.exportDate ?? 0) - (a.exportDate ?? 0))) {
    if (!f.date) continue;
    if (seen.has(f.date))
      skipped.push({ name: f.name, reason: 'Same day exported twice; the newer file is used' });
    else seen.set(f.date, f.name);
  }
  for (const f of files)
    if (f.status === 'bad')
      skipped.push({ name: f.name, reason: "Can't be read as Whereday JSON" });
  const state =
    usable.length > 0
      ? 'ready'
      : pending > 0
        ? 'pending'
        : noVisits > 0
          ? 'no-visits'
          : other.length > 0
            ? 'wrong-format'
            : 'empty';
  return {
    state,
    days,
    first: days[0] ?? null,
    last: days.at(-1) ?? null,
    newestExport: exports.length ? Math.max(...exports) : null,
    pending,
    skipped,
    formats: [...new Set(other.map((f) => (f.name.split('.').pop() ?? '').toUpperCase()))],
    unrelated: files.filter((f) => f.status === 'unrelated').length,
    files: files.length,
  };
}

/** Whole days between the newest Whereday export and now, rounded down. Over 1 means Auto
 * Export has stopped (it runs daily). @param {number|null} newest @param {number} now */
export function exportAgeDays(newest, now) {
  return newest === null ? null : Math.floor((now - newest) / 86400000);
}
