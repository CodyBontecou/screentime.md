import { daySummary, formatMinutes } from './summary.js';
import { sorted } from './collections.js';

/** @typedef {import('./sync.js').DeviceDay} DeviceDay */
/** @typedef {import('./days.js').Day} Day */
/** @typedef {import('./days.js').HourSlot} HourSlot */
/** @typedef {'computer'|'phone'|'both'} DuplicateMode */
/** @typedef {{key:string,label:string,device:import('./sync.js').DeviceInfo,via:string|null,duplicate:boolean,minutes:number,granularity:string,apps:import('./summary.js').SeriesSummary|null,sites:import('./summary.js').SeriesSummary|null,running:import('./summary.js').SeriesSummary|null,sessions:{startMs:number,endMs:number}[],siteSessions:{startMs:number,endMs:number,name:string}[],updatedAt:string,partial:boolean}} DeviceView */
/** @typedef {{name:string,identifier:string,minutes:number,perDevice:{label:string,minutes:number}[]}} CrossTotal */
/** @typedef {{date:string,devices:DeviceView[],combinedMinutes:number,apps:CrossTotal[],sites:CrossTotal[],running:CrossTotal[],categories:CrossTotal[],duplicates:{phone:string,computer:string,dropped:'phone'|'computer'|null}[],partial:boolean}} CombinedDay */

const exact = new Set(['foreground-session', 'tab-session', 'running-session']);
const isFocus = (/** @type {import('./record.js').UsageRecord} */ r) =>
  r.type !== 'websites' && r.type !== 'running';
const otherKind = /\b(mac|macbook|imac|ipad|mac mini|mac studio|mac pro)\b/i;
const norm = (/** @type {string} */ s) => s.trim().toLowerCase();

/** @param {import('./record.js').UsageRecord} r */
function native(r) {
  return r.native && typeof r.native === 'object'
    ? /** @type {Record<string,unknown>} */ (r.native)
    : {};
}

/** Split exact sessions at the given hour boundaries. Their timing is known, so this is not
 * prorating; aggregates pass through unchanged.
 * @param {import('./record.js').UsageRecord[]} records @param {HourSlot[]} slots */
export function splitExact(records, slots) {
  const ordered = sorted(slots, (a, b) => a.start - b.start);
  return records.flatMap((r) => {
    const n = native(r);
    if (!exact.has(String(n.granularity))) return [r];
    const start = Date.parse(r.start ?? ''),
      end = Date.parse(r.end ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [r];
    const parts = ordered
      .filter((s) => s.end > start && s.start < end)
      .map((s) => {
        const ps = Math.max(start, s.start),
          pe = Math.min(end, s.end);
        return {
          ...r,
          start: new Date(ps).toISOString(),
          end: new Date(pe).toISOString(),
          native: { ...n, startMs: ps, endMs: pe, durationMs: pe - ps },
        };
      });
    return parts.length ? parts : [r];
  });
}

/** One local day across devices. Each device keeps its own series; `combinedMinutes` adds
 * devices (and says so in exports). Browser sites stay inside their computer.
 * `labels`: nicknames by device id (core/device-list.js); records keep the real names, so
 * duplicates still match on them.
 * @param {Day} day @param {HourSlot[]} slots @param {DeviceDay[]} files @param {DuplicateMode} mode
 * @param {Record<string,string>} [labels] @returns {CombinedDay} */
export function combineDay(day, slots, files, mode, labels = {}) {
  const daySlots = slots.filter((s) => s.date === day.date);
  /** @type {Map<string,DeviceDay>} */
  const latest = new Map();
  for (const f of files)
    if (f.date === day.date) {
      const prev = latest.get(f.device.id);
      if (!prev || prev.updatedAt < f.updatedAt) latest.set(f.device.id, f);
    }
  const list = sorted(
    [...latest.values()],
    (a, b) =>
      a.device.kind.localeCompare(b.device.kind) || a.device.name.localeCompare(b.device.name),
  );
  // A computer only takes over its duplicate when its own file has data for this day.
  const computers = new Map(
    list
      .filter((f) => f.device.kind === 'computer' && f.records.length > 0)
      .map((f) => [norm(f.device.name), f]),
  );
  // Phones that sync their own file (named after their Screen Time device). Another phone's
  // Screen Time can report them too; that copy is always left out: both are hourly totals from
  // the same source, and the phone's own file is the complete one.
  const phones = new Map(
    list
      .filter((f) => f.device.kind === 'phone' && f.records.length > 0)
      .map((f) => [norm(f.device.name), f]),
  );
  /** @type {CombinedDay['duplicates']} */
  const duplicates = [];
  /** @type {Set<string>} */
  const droppedComputers = new Set();
  /** @type {Map<string,import('./record.js').UsageRecord[]>} */
  const kept = new Map();
  for (const f of list) {
    if (f.device.kind !== 'phone') continue;
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Set<string>} */
    const seenPhones = new Set();
    const records = f.records.filter((r) => {
      const name = String(native(r).deviceName ?? '');
      const phone =
        name && native(r).ownDevice !== true && norm(name) !== norm(f.device.name)
          ? phones.get(norm(name))
          : null;
      if (phone && phone !== f) {
        seenPhones.add(phone.device.name);
        return false;
      }
      const computer =
        name && norm(name) !== norm(f.device.name) ? computers.get(norm(name)) : null;
      if (!computer) return true;
      seen.add(computer.device.name);
      if (mode === 'phone') droppedComputers.add(computer.device.id);
      return mode !== 'computer';
    });
    for (const c of seen)
      duplicates.push({
        phone: f.device.name,
        computer: c,
        dropped: mode === 'computer' ? 'phone' : mode === 'phone' ? 'computer' : null,
      });
    for (const p of seenPhones)
      duplicates.push({ phone: f.device.name, computer: p, dropped: 'phone' });
    kept.set(f.device.id, records);
  }
  /** @type {DeviceView[]} */
  const devices = [];
  for (const f of list) {
    if (droppedComputers.has(f.device.id)) continue;
    const records = splitExact(kept.get(f.device.id) ?? f.records, daySlots);
    const apps = daySummary(day, daySlots, records.filter(isFocus), 'each').series;
    const sites = daySummary(
      day,
      daySlots,
      records.filter((r) => r.type === 'websites'),
      'each',
    ).series;
    // A computer's file holds only itself. A phone's Screen Time can hold several devices
    // (itself, an iPad, Macs): the phone is the series named like it, else the largest series
    // not named after a computer that syncs its own files (Screen Time names need not match
    // the name chosen in screentime.md). Every other series is listed separately, never dropped.
    // Which series is the phone itself: records it marked `ownDevice`, else the series named
    // like the phone, else the largest one not named after a computer or tablet.
    const marked = f.records.find((r) => native(r).ownDevice === true);
    const both = [...apps, ...sites];
    const primaryName =
      f.device.kind === 'computer'
        ? null
        : marked
          ? String(native(marked).deviceName ?? '')
          : (
              both.find((s) => norm(s.device) === norm(f.device.name)) ??
              both.find(
                (s) => !s.device || (!computers.has(norm(s.device)) && !otherKind.test(s.device)),
              ) ??
              both.find((s) => !s.device || !computers.has(norm(s.device))) ??
              null
            )?.device;
    const own = (/** @type {import('./summary.js').SeriesSummary} */ s) =>
      f.device.kind === 'computer' ||
      (primaryName === undefined ? false : norm(s.device) === norm(primaryName ?? ''));
    const ownApps = apps.filter(own);
    const main = ownApps[0] ?? null;
    const sessions = f.records
      .filter((r) => r.type === 'sessions' && exact.has(String(native(r).granularity)))
      .map((r) => ({ startMs: Date.parse(r.start ?? ''), endMs: Date.parse(r.end ?? '') }));
    const siteSessions = f.records
      .filter((r) => r.type === 'websites' && exact.has(String(native(r).granularity)))
      .map((r) => ({
        startMs: Date.parse(r.start ?? ''),
        endMs: Date.parse(r.end ?? ''),
        name: String(native(r).identifier ?? ''),
      }));
    // Running time (apps open, focused or not) comes only from the device's own tracker, never
    // from a phone's Screen Time copy of another device, and is never part of `minutes`.
    const running =
      daySummary(
        day,
        daySlots,
        records.filter((r) => r.type === 'running'),
        'main',
      ).series[0] ?? null;
    // A device with no data for this day (e.g. before it was set up) isn't listed.
    if (!main && !running && !sites.some(own) && !apps.some((x) => !own(x))) continue;
    devices.push({
      key: f.device.id,
      label: labels[f.device.id] || f.device.name,
      device: f.device,
      via: null,
      duplicate: false,
      minutes: main?.minutes ?? 0,
      granularity: main?.granularity ?? 'none',
      apps: main,
      sites: sites.filter(own)[0] ?? null,
      running,
      sessions,
      siteSessions,
      updatedAt: f.updatedAt,
      partial: f.partial,
    });
    // "both": series the phone reported for another device, kept separate and labelled.
    for (const other of apps.filter((s) => !own(s)))
      devices.push({
        key: `${f.device.id}:${norm(other.device)}`,
        label: `${other.device} (from ${labels[f.device.id] || f.device.name})`,
        device: f.device,
        via: f.device.name,
        // In "both" mode the phone's copy of a computer that has its own file is shown but
        // never added again.
        duplicate: computers.has(norm(other.device)),
        minutes: other.minutes,
        granularity: other.granularity,
        apps: other,
        sites: null,
        running: null,
        sessions: [],
        siteSessions: [],
        updatedAt: f.updatedAt,
        partial: f.partial,
      });
  }
  /** @param {(d:DeviceView)=>{name:string,minutes:number,identifier?:string}[]} pick */
  const cross = (pick) => {
    /** @type {Map<string,CrossTotal>} */
    const m = new Map();
    // A duplicate (the phone's copy of a computer with its own file) is never added again.
    for (const d of devices.filter((x) => !x.duplicate))
      for (const a of pick(d)) {
        const key = norm(a.name);
        const t = m.get(key) ?? {
          name: a.name,
          identifier: a.identifier ?? '',
          minutes: 0,
          perDevice: [],
        };
        t.minutes += a.minutes;
        t.perDevice.push({ label: d.label, minutes: a.minutes });
        m.set(key, t);
      }
    return sorted([...m.values()], (a, b) => b.minutes - a.minutes).map((t) => ({
      ...t,
      minutes: Math.round(t.minutes * 10) / 10,
      perDevice: sorted(t.perDevice, (a, b) => b.minutes - a.minutes),
    }));
  };
  return {
    date: day.date,
    devices,
    combinedMinutes: combinedMinutes(devices),
    apps: cross((d) => d.apps?.apps ?? []),
    sites: cross((d) => d.sites?.apps ?? []),
    running: cross((d) => d.running?.apps ?? []),
    // Categories come from app time only: on a computer, browsing is the browser's time and
    // its sites are already inside it.
    categories: cross((d) => d.apps?.categories ?? []),
    duplicates,
    partial: list.some((f) => f.partial),
  };
}

const granularityLabel = (/** @type {string} */ g) =>
  g === 'hourly-aggregate'
    ? 'hourly totals'
    : g === 'foreground-session'
      ? 'exact sessions'
      : g === 'system-daily-aggregate'
        ? 'daily totals'
        : g;

/** @param {string} v */
const yamlString = (v) => JSON.stringify(v);

/** The combined day as the person's Include choices allow: websites, app/running lists,
 * pickups and notifications, and categories (cross-device and per app) are left out when off.
 * Device minutes and the combined total stay, so a device with its apps hidden is not shown as
 * idle. Without `include`, nothing is removed.
 * @param {CombinedDay} c @param {import('./format.js').Include} [include] @returns {CombinedDay} */
export function applyInclude(c, include) {
  if (!include) return c;
  /** Remove the fields Include has turned off; the keys go, not just the values.
   * @template {{category?:string,pickups?:number|null,notifications?:number|null}} T @param {T} a */
  const plain = (a) => {
    const { category, pickups, notifications, ...rest } = a;
    return {
      ...rest,
      ...(include.categories && category !== undefined ? { category } : {}),
      ...(include.pickups && pickups !== undefined ? { pickups, notifications } : {}),
    };
  };
  /** @param {import('./summary.js').SeriesSummary|null} s @param {boolean} keep */
  const series = (s, keep) => {
    if (!s) return s;
    const { pickups, notifications, categories, ...rest } = s;
    return /** @type {import('./summary.js').SeriesSummary} */ ({
      ...rest,
      ...(include.pickups ? { pickups, notifications } : {}),
      ...(include.categories ? { categories } : {}),
      apps: keep ? s.apps.map(plain) : [],
      hours: keep ? s.hours.map((h) => ({ ...h, apps: h.apps.map(plain) })) : [],
    });
  };
  return {
    ...c,
    devices: c.devices.map((d) => ({
      ...d,
      apps: series(d.apps, include.apps),
      running: series(d.running, include.apps),
      sites: include.websites ? series(d.sites, true) : null,
      siteSessions: include.websites ? d.siteSessions : [],
    })),
    apps: include.apps ? c.apps : [],
    running: include.apps ? c.running : [],
    sites: include.websites ? c.sites : [],
    categories: include.categories ? c.categories : [],
  };
}

/** One Markdown note for all devices. @param {CombinedDay} c @param {string} generatedAt
 * @param {import('./format.js').Include} [include] */
export function combinedMarkdown(c, generatedAt, include) {
  c = applyInclude(c, include);
  const lines = [
    '---',
    `date: ${c.date}`,
    `devices: [${c.devices.map((d) => yamlString(d.label)).join(', ')}]`,
    `combined_device_minutes: ${Math.round(c.combinedMinutes)} # adds devices; two screens at once count twice`,
  ];
  for (const d of c.devices)
    lines.push(`${d.key.replace(/[^a-z0-9]+/gi, '_')}_minutes: ${Math.round(d.minutes)}`);
  if (c.partial) lines.push('partial: true');
  lines.push('source: screentime.md', `generated: ${generatedAt}`, '---', '');
  lines.push(`# Screen time · ${c.date}`, '');
  if (!c.devices.length) lines.push('No device synced data for this day.', '');
  for (const d of c.devices) {
    lines.push(`## ${d.label} · ${formatMinutes(d.minutes)} (${granularityLabel(d.granularity)})`);
    const apps = d.apps?.apps.slice(0, 8) ?? [];
    if (apps.length)
      lines.push(`- ${apps.map((a) => `${a.name} ${formatMinutes(a.minutes)}`).join(' · ')}`);
    if (d.apps?.pickups != null) lines.push(`- Pickups ${d.apps.pickups}`);
    if (d.apps && d.granularity === 'hourly-aggregate' && d.apps.unknownHours.length)
      lines.push(`- No records for hours: ${d.apps.unknownHours.join(', ')} (unknown, not zero)`);
    const running = d.running?.apps.slice(0, 8) ?? [];
    if (running.length)
      lines.push(
        `- Running (open while in use, focused or not): ${running.map((a) => `${a.name} ${formatMinutes(a.minutes)}`).join(' · ')}`,
      );
    const sites = d.sites?.apps.slice(0, 5) ?? [];
    if (sites.length)
      lines.push(
        `- Websites (inside ${d.label}'s time): ${sites.map((s) => `${s.name} ${formatMinutes(s.minutes)}`).join(', ')}`,
      );
    lines.push('');
  }
  const cats = c.categories.filter((x) => x.minutes >= 1).slice(0, 6);
  if (cats.length)
    lines.push(
      '## Categories, all devices',
      `- ${cats.map((x) => `${x.name} ${formatMinutes(x.minutes)}`).join(' · ')}`,
      '',
    );
  for (const dup of c.duplicates)
    lines.push(
      `> ${dup.phone} also reported ${dup.computer}; ${dup.dropped === null ? 'both copies are listed separately' : `the ${dup.dropped}'s copy was left out`}.`,
    );
  return lines.join('\n').replace(/\n+$/, '\n');
}

/** @param {CombinedDay} c @param {string} generatedAt @param {import('./format.js').Include} [include] */
export function combinedJson(c, generatedAt, include) {
  c = applyInclude(c, include);
  return JSON.stringify(
    {
      format: 'screentime.md.combined-day.v1',
      date: c.date,
      generatedAt,
      partial: c.partial,
      combinedDeviceMinutes: c.combinedMinutes,
      combinedNote: 'Adds devices; time on two screens at once counts twice.',
      devices: c.devices.map((d) => ({
        id: d.key,
        name: d.label,
        platform: d.device.platform,
        granularity: d.granularity,
        minutes: d.minutes,
        apps: d.apps?.apps ?? [],
        hours: d.apps?.hours ?? [],
        ...(include && !include.websites ? {} : { websites: d.sites?.apps ?? [] }),
        // Open while the device was in use, focused or not; never part of `minutes`.
        running: d.running?.apps ?? [],
      })),
      ...(include && !include.categories
        ? {}
        : { categories: c.categories.map((x) => ({ name: x.name, minutes: x.minutes })) }),
      duplicates: c.duplicates,
    },
    null,
    2,
  );
}

/** Rows: date,device,hour,identifier,name,minutes. @param {CombinedDay} c
 * @param {import('./format.js').Include} [include] */
export function combinedCsv(c, include) {
  c = applyInclude(c, include);
  /** @param {string|number} v */
  const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = [['date', 'device', 'kind', 'hour', 'identifier', 'name', 'minutes']];
  for (const d of c.devices) {
    for (const h of d.apps?.hours ?? [])
      for (const a of h.apps)
        rows.push([
          c.date,
          d.label,
          'app',
          String(h.hour),
          a.identifier,
          a.name,
          String(a.minutes),
        ]);
    for (const h of d.sites?.hours ?? [])
      for (const a of h.apps)
        rows.push([
          c.date,
          d.label,
          'website',
          String(h.hour),
          a.identifier,
          a.name,
          String(a.minutes),
        ]);
    for (const h of d.running?.hours ?? [])
      for (const a of h.apps)
        rows.push([
          c.date,
          d.label,
          'running',
          String(h.hour),
          a.identifier,
          a.name,
          String(a.minutes),
        ]);
  }
  return rows.map((r) => r.map(q).join(',')).join('\n') + '\n';
}

/** Adds devices, leaving out duplicate copies of a device that is already listed.
 * @param {DeviceView[]} devices */
export function combinedMinutes(devices) {
  return (
    Math.round(devices.filter((d) => !d.duplicate).reduce((s, d) => s + d.minutes, 0) * 10) / 10
  );
}
