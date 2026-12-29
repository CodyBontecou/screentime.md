/** @typedef {any} Json */
/** The preload bridge (preload/preload.cjs); every call is validated in main. */
const api = /** @type {any} */ (window).screentime;

const main = /** @type {HTMLElement} */ (document.getElementById('main'));
const toastEl = /** @type {HTMLElement} */ (document.getElementById('toast'));
const syncEl = /** @type {HTMLElement} */ (document.getElementById('sync-status'));

/** First-run setup (steps 1–5) and the unlock screen (step 6). `kind`: how this Mac joins the
 * iPhone; `writer`: which device writes the daily note.
 * @typedef {{active:boolean,step:number,kind:'folder'|'cloud'|'solo'|null,writer:'phone'|'mac'|null,restoring:boolean,pairStarted:boolean}} Setup */
/** @type {{date:string,metric:'focused'|'running',span:number,filter:string,period:Json,state:Json,overview:Json,icons:Map<string,string|null>,devices:Json[],viewOnly:Json[],archived:Json[],deviceEdit:string|null,deviceConfirm:{id:string,type:'deleteFiles'|'delete'}|null,pairing:{code:string,expiresAt:number}|null,cloudLink:{code:string,expiresAt:number}|null,cloudRecovery:string|null,cloudConfirm:''|'leave'|'destroy'|'rotate',syncPick:''|'cloud',open:Set<string>,recent:Json[],preview:Json[]|null,renaming:string|null,auto:{id:string,confirm:boolean}|null,myself:{id:string,status:Json|null,signing:boolean},setup:Setup}} */
const ui = {
  date: today(),
  span: 1,
  filter: 'all',
  /** Top apps by time in front ('focused') or time open ('running'). @type {'focused'|'running'} */
  metric: 'focused',
  period: null,
  state: null,
  overview: null,
  icons: new Map(),
  devices: [],
  viewOnly: [],
  archived: [],
  deviceEdit: null,
  deviceConfirm: null,
  pairing: null,
  cloudLink: null,
  cloudRecovery: null,
  cloudConfirm: '',
  syncPick: '',
  open: new Set(),
  recent: [],
  preview: null,
  renaming: null,
  /** The automation open on its own page (Sync & export › an automation). */
  auto: null,
  /** Its myself.md account and storage (read when the page opens), and a sign-in under way. */
  myself: { id: '', status: null, signing: false },
  setup: {
    active: false,
    step: 1,
    kind: null,
    writer: null,
    restoring: false,
    pairStarted: false,
  },
};

/** @param {unknown} value */
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** An app's icon: its first letter until the real icon arrives (see `fillIcons`), and for apps
 * that aren't on this Mac. @param {string|undefined} id @param {string} name */
const appIcon = (id, name) => {
  const src = id ? ui.icons.get(id) : null;
  return `<span class="app-icon" aria-hidden="true" ${id ? `data-icon="${esc(id)}"` : ''}>${
    src ? `<img src="${esc(src)}" alt="">` : esc((name.trim()[0] ?? '?').toUpperCase())
  }</span>`;
};
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** @param {string} date @param {number} n */
function shift(date, n) {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
/** @param {string} date */
function longDate(date) {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}
/** @param {string|null} iso */
function ago(iso) {
  if (!iso) return 'never';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** @param {string} message */
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 3200);
}
/** @param {string} name @param {boolean} on @param {string} act @param {string} [extra] */
const sw = (name, on, act, extra = '') =>
  `<button class="switch" role="switch" aria-label="${esc(name)}" aria-checked="${on}" data-act="${act}" ${extra}></button>`;

/** Freshness of another device, warning style when stale or old. @param {Json} h */
const healthBadge = (h) =>
  h
    ? `<span class="badge ${h.state === 'fresh' ? 'ok' : 'stale'}" data-testid="sync-health" data-state="${esc(h.state)}">${esc(h.label)}</span>`
    : '';
/** @param {number} n */
const downloadingText = (n) =>
  `${n} file${n === 1 ? '' : 's'} still downloading from iCloud. Totals update when ${n === 1 ? 'it arrives' : 'they arrive'}.`;
/** Folder problems and pending iCloud downloads, for any page. */
function syncNotes() {
  const s = ui.state;
  const h = s?.sync.health;
  const problem =
    s?.sync.folder && h && h.state !== 'ok' && h.state !== 'none'
      ? `<div class="warn small" data-testid="folder-problem" data-state="${esc(h.state)}">${esc(h.message)} <button class="link" data-act="goto-sync">Sync &amp; export</button></div>`
      : '';
  const n = Math.max(ui.overview?.downloading ?? 0, s?.sync.downloading ?? 0);
  const pending = n
    ? `<div class="note small" data-testid="icloud-downloading">${esc(downloadingText(n))}</div>`
    : '';
  return problem + pending;
}
/** A ranked list with share bars (categories, or apps with `icons`). @param {string} title @param {Json[]} list @param {string} empty @param {string} id @param {boolean} [icons] */
const barCard = (title, list, empty, id, icons = false) =>
  `<section class="card" data-testid="${id}"><h2>${title}</h2>${
    list.length
      ? list
          .map(
            (t) =>
              `<div class="list-item bar-item" data-testid="category-row" data-name="${esc(t.name)}">${icons ? appIcon(t.identifier, t.name) : ''}<span class="what"><span>${esc(t.name)}</span><span class="share"><i data-share="${t.bar}"></i></span>${
                t.chips?.length > 1
                  ? `<span class="chips">${t.chips.map((/** @type {string} */ c) => `<span class="chip">${esc(c)}</span>`).join('')}</span>`
                  : ''
              }</span><span class="num">${esc(t.time)}</span></div>`,
          )
          .join('')
      : `<p class="muted small">${empty}</p>`
  }</section>`;

// ---------- Dashboard pieces (after time.md's Overview) ----------

/** Inline icons for insights and tiles (stroke, 24-unit box). */
const glyphs = /** @type {Record<string,string>} */ ({
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'trend-up': '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  'trend-down': '<path d="M3 7l6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4M9 2h6"/>',
  bars: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  flame:
    '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .5 2 1.5 3 2.5 3 0-3-1-5 0-8z"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
});
/** @param {string} name */
const glyph = (name) =>
  `<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">${glyphs[name] ?? glyphs.clock}</svg>`;

/** Sideways-scrolling insight chips. @param {Json[]} list @param {string} id */
const insightStrip = (list, id) =>
  list?.length
    ? `<div class="insights" data-testid="${id}" role="list" aria-label="Insights">${list
        .map(
          (/** @type {Json} */ i) =>
            `<span class="insight ${esc(i.tone)}" role="listitem" data-testid="insight-${esc(i.key)}">${glyph(i.icon)}${esc(i.text)}</span>`,
        )
        .join('')}</div>`
    : '';

/** "▲ 12% vs yesterday by 3p". @param {number|null} pct @param {string} label */
const changeBadge = (pct, label) =>
  pct === null || pct === undefined
    ? ''
    : `<span class="badge ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}" data-testid="day-change">${pct > 0 ? '▲' : pct < 0 ? '▼' : '='} ${Math.abs(pct)}% ${esc(label)}</span>`;

/** @param {{label:string,value:string,detail:string,icon:string,tone:string,id:string}[]} list */
const statTiles = (list) =>
  `<div class="tiles stats" data-testid="day-stats">${list
    .map(
      (x) =>
        `<div class="tile stat" data-testid="${x.id}"><div class="top"><span class="stat-label"><span class="stat-icon tone-${x.tone}">${glyph(x.icon)}</span>${esc(x.label)}</span></div><div class="big num">${esc(x.value)}</div><div class="small" title="${esc(x.detail)}">${esc(x.detail)}</div></div>`,
    )
    .join('')}</div>`;

/** Minutes per clock hour as an area with a line on top. Unknown hours break the line and sit
 * on the baseline in grey. Hovering a column shows its time. @param {Json[]} hours @param {string} max */
function areaChart(hours, max) {
  const W = 480,
    H = 120,
    top = 6;
  const x = (/** @type {number} */ h) => ((h + 0.5) / 24) * W;
  const y = (/** @type {number} */ level) => H - level * (H - top);
  /** @type {Json[][]} */
  const runs = [];
  /** @type {Json[]} */
  let run = [];
  for (const h of hours) {
    if (h.minutes === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(h);
  }
  if (run.length) runs.push(run);
  const shapes = runs
    .map((r) => {
      const line = r
        .map(
          (/** @type {Json} */ p, /** @type {number} */ j) =>
            `${j ? 'L' : 'M'}${x(p.hour)},${y(p.level)}`,
        )
        .join(' ');
      if (r.length === 1)
        return `<rect class="area-fill" x="${x(r[0].hour) - 4}" y="${y(r[0].level)}" width="8" height="${H - y(r[0].level)}" rx="2"/>`;
      return `<path class="area-fill" d="${line} L${x(r[r.length - 1].hour)},${H} L${x(r[0].hour)},${H} Z"/><path class="area-line" d="${line}"/>`;
    })
    .join('');
  const unknown = hours
    .filter((/** @type {Json} */ h) => h.minutes === null)
    .map(
      (/** @type {Json} */ h) =>
        `<rect class="area-unk" x="${(h.hour / 24) * W + 1}" y="${H - 3}" width="${W / 24 - 2}" height="3" rx="1.5"/>`,
    )
    .join('');
  const cols = hours
    .map((/** @type {Json} */ h) => {
      const at = `${h.hour % 12 === 0 ? 12 : h.hour % 12}${h.hour < 12 ? 'a' : 'p'}`;
      const value = h.minutes === null ? 'no data' : h.time;
      return `<span class="col" data-testid="area-hour" aria-label="${at}: ${esc(value)}"><i class="rule"></i>${
        h.minutes === null
          ? ''
          : `<i class="dot" style="bottom:${h.level * (1 - top / H) * 100}%"></i>`
      }<em class="tip ${h.hour > 18 ? 'left' : ''}"><b>${at}</b>${esc(value)}</em></span>`;
    })
    .join('');
  return `<div class="area" role="img" aria-label="Minutes of screen time per hour">
    <span class="area-max num">${esc(max)}</span>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><line class="grid-line" x1="0" x2="${W}" y1="${top}" y2="${top}"/><line class="grid-line" x1="0" x2="${W}" y1="${(H + top) / 2}" y2="${(H + top) / 2}"/>${unknown}${shapes}</svg>
    <div class="cols">${cols}</div>
  </div><div class="axis mono area-axis"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span></div>`;
}

/** App shares as a donut with its legend (name, time, share). @param {Json[]} slices @param {string} id */
function donut(slices, id) {
  if (!slices?.length) return `<p class="muted small">No app time to share out yet.</p>`;
  const r = 40,
    c = 50;
  const pt = (/** @type {number} */ a) => `${c + r * Math.sin(a)},${c - r * Math.cos(a)}`;
  const gap = slices.length > 1 ? 0.03 : 0;
  let at = 0;
  const arcs = slices
    .map((/** @type {Json} */ s) => {
      const sweep = s.share * Math.PI * 2;
      const a0 = at + Math.min(gap / 2, sweep / 4),
        a1 = at + sweep - Math.min(gap / 2, sweep / 4);
      at += sweep;
      const title = `<title>${esc(s.name)}: ${esc(s.time)} (${esc(s.pct)})</title>`;
      if (slices.length === 1)
        return `<circle class="slice s${s.slot}" cx="${c}" cy="${c}" r="${r}">${title}</circle>`;
      return `<path class="slice s${s.slot}" d="M${pt(a0)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1)}">${title}</path>`;
    })
    .join('');
  return `<div class="donut-wrap" data-testid="${id}"><svg class="donut" viewBox="0 0 100 100" role="img" aria-label="Share of time by app">${arcs}</svg><div class="donut-legend">${slices
    .map(
      (/** @type {Json} */ s) =>
        `<div class="legend-row" data-testid="slice-row"><i class="s${s.slot}"></i><span class="name" title="${esc(s.name)}">${esc(s.name)}</span><span class="num">${esc(s.time)}</span><span class="num muted pct">${esc(s.pct)}</span></div>`,
    )
    .join('')}</div></div>`;
}

/** Every app ranked, with time, sessions (this Mac only) and share, in a disclosure.
 * @param {Json[]} rows @param {string} subtitle */
const breakdown = (rows, subtitle) =>
  rows?.length
    ? `<details class="card breakdown" data-testid="breakdown" data-open="breakdown" ${ui.open.has('breakdown') ? 'open' : ''}><summary><span><h2>Detailed breakdown</h2><span class="small muted">${esc(subtitle)}</span></span><span class="small muted count">${rows.length} app${rows.length === 1 ? '' : 's'}</span></summary>
    <table><thead><tr><th class="rank">#</th><th>App</th><th class="r">Time</th>${rows[0].sessions === null ? '' : '<th class="r">Sessions</th>'}<th class="r">%</th></tr></thead><tbody>${rows
      .map(
        (/** @type {Json} */ a) =>
          `<tr data-testid="breakdown-row"><td class="rank num muted">${a.rank}</td><td><span class="app-cell"><i class="swatch s${a.slot}"></i>${appIcon(a.identifier, a.name)}<span>${esc(a.name)}</span></span><span class="share thin"><i class="s${a.slot}" data-share="${a.share}"></i></span></td><td class="r num">${esc(a.time)}</td>${a.sessions === null ? '' : `<td class="r num muted">${a.sessions}</td>`}<td class="r num muted">${esc(a.pct)}</td></tr>`,
      )
      .join('')}</tbody></table></details>`
    : '';

// ---------- Overview ----------

/** Day / Week / Month and the arrows that step by that span. @param {string} last Last day shown. */
const spanControls = (last) =>
  `<div class="seg" role="radiogroup" aria-label="Period" data-testid="period-picker">${[
    [1, 'Day'],
    [7, 'Week'],
    [30, 'Month'],
  ]
    .map(
      ([n, label]) =>
        `<button role="radio" aria-checked="${ui.span === n}" data-act="span" data-n="${n}" data-testid="span-${n}">${label}</button>`,
    )
    .join(
      '',
    )}</div><div class="seg"><button aria-label="Previous ${ui.span === 1 ? 'day' : 'period'}" data-act="day" data-n="-1">‹</button><button data-act="day" data-n="0" aria-checked="${ui.date === today()}">Today</button><button aria-label="Next ${ui.span === 1 ? 'day' : 'period'}" data-act="day" data-n="1" ${last >= today() ? 'disabled' : ''}>›</button></div>`;

/** Device chips; with Week/Month the totals are fetched again for the picked device.
 * @param {{key:string,label:string}[]} devices */
const deviceControls = (devices) =>
  `<div class="seg" role="radiogroup" aria-label="Device">${[
    { key: 'all', label: 'All devices' },
    ...devices,
  ]
    .map(
      (f) =>
        `<button role="radio" aria-checked="${ui.filter === f.key}" data-act="filter" data-key="${esc(f.key)}">${esc(f.label)}</button>`,
    )
    .join('')}</div>`;

function overviewPage() {
  if (ui.span > 1) return periodPage();
  const o = ui.overview;
  if (!o) return `<div class="page"><p class="muted">Loading…</p></div>`;
  const s = ui.state;
  const picked =
    ui.filter === 'all'
      ? null
      : (o.devices.find((/** @type {Json} */ d) => d.key === ui.filter) ?? null);
  const visible = o.devices.filter(
    (/** @type {Json} */ d) => ui.filter === 'all' || d.key === ui.filter,
  );
  const filters = [
    { key: 'all', label: 'All devices' },
    ...o.devices.map((/** @type {Json} */ d) => ({ key: d.key, label: d.label })),
  ];
  const tiles = [
    `<div class="tile lead-tile"><div class="top"><span>Combined device time</span><span>${o.deviceCount} device${o.deviceCount === 1 ? '' : 's'}</span></div>
      <div class="big num">${esc(o.combined)}</div><div class="small">Adds each device. Time on two screens at once counts twice.</div></div>`,
    ...o.devices.map(
      (
        /** @type {Json} */ d,
      ) => `<div class="tile ${ui.filter !== 'all' && ui.filter !== d.key ? 'dim' : ''}">
      <div class="top"><span>${esc(d.label)}${d.own ? ' · this Mac' : ''}</span><span class="mono">${esc(d.platform)}</span></div>
      <div class="big num">${esc(d.time)}</div><div class="small">${esc(d.note)}</div>${d.health ? `<div>${healthBadge(d.health)}</div>` : ''}</div>`,
    ),
  ];
  const rows = visible
    .map((/** @type {Json} */ d) => {
      const track = d.exact
        ? d.sessions
            .map((/** @type {Json} */ x) => `<span data-from="${x.from}" data-to="${x.to}"></span>`)
            .join('')
        : d.hours
            .map((/** @type {Json} */ h) =>
              h.minutes === null
                ? `<span class="unknown" data-from="${h.hour}" data-to="${h.hour + 1}"></span>`
                : `<span data-from="${h.hour}" data-to="${h.hour + 1}" data-level="${Math.min(1, h.minutes / 40)}" data-gap="1"></span>`,
            )
            .join('');
      const main = `<div class="tl-row"><span class="name" title="${esc(d.label)}">${esc(d.label)}</span><div class="track" role="img" aria-label="${esc(d.label)} use by time of day">${track}</div><span class="total num">${esc(d.time)}</span></div>`;
      const sites = d.sites.length
        ? `<div class="tl-row"><span class="name sub">↳ Websites</span><div class="track sub" role="img" aria-label="Website sessions on ${esc(d.label)}">${d.sites
            .map(
              (/** @type {Json} */ x) =>
                `<span data-from="${x.from}" data-to="${x.to}" title="${esc(x.name)}"></span>`,
            )
            .join('')}</div><span class="total num">${esc(d.sitesTime)}</span></div>`
        : '';
      return main + sites;
    })
    .join('');
  /** Apps the OS left unnamed get "Name this app"; named ones can be renamed inline.
   * @param {Json} t */
  const naming = (t) =>
    !t.renamable
      ? ''
      : ui.renaming === t.identifier
        ? `<form class="rename" data-form="rename" data-id="${esc(t.identifier)}"><input type="text" name="name" value="${t.unnamed ? '' : esc(t.name)}" placeholder="Name for ${esc(t.identifier)}" aria-label="Name for ${esc(t.identifier)}" maxlength="80" data-testid="rename-input" /><button class="btn primary" type="submit" data-testid="rename-save">Save</button><button class="btn" type="button" data-act="rename-cancel">Cancel</button></form>`
        : `<button class="link" data-act="rename" data-id="${esc(t.identifier)}" data-testid="rename-${esc(t.identifier)}">${t.unnamed ? 'Name this app' : 'Rename'}</button>`;
  /** @param {string} title @param {Json[]} list @param {string} empty @param {string} id @param {boolean} [icons] */
  const listCard = (title, list, empty, id, icons = false) =>
    `<section class="card" data-testid="${id}"><h2>${title}</h2>${
      list.length
        ? list
            .map(
              (t) =>
                `<div class="list-item" data-testid="list-row" data-name="${esc(t.name)}">${icons ? appIcon(t.identifier, t.name) : ''}<span class="what"><span>${esc(t.name)} ${naming(t)}</span><span class="chips">${t.chips
                  .map((/** @type {string} */ c) => `<span class="chip">${esc(c)}</span>`)
                  .join('')}</span></span><span class="num">${esc(t.time)}</span></div>`,
            )
            .join('')
        : `<p class="muted small">${empty}</p>`
    }</section>`;
  const dupes = o.duplicates
    .map(
      (/** @type {Json} */ d) =>
        `<div class="note small">${esc(d.phone)} also reported ${esc(d.computer)}. ${
          d.dropped === 'phone'
            ? "Using this Mac's exact sessions; the phone's copy is hidden."
            : d.dropped === 'computer'
              ? "Using the phone's copy; this Mac's sessions are hidden."
              : 'Both copies are shown separately and never added.'
        } <button class="link" data-act="goto-sync">Change</button></div>`,
    )
    .join('');
  const noFolder =
    !s?.sync.folder && !s?.sync.cloud.on
      ? `<div class="note small">Only this Mac is shown. To add your phone and other computers, <button class="link inline-link" data-act="goto-sync">set up sync</button> (one click with iCloud Drive).</div>`
      : '';
  const dash = o.dashboards?.[ui.filter] ?? o.dashboards?.all;
  const stats = dash
    ? statTiles([
        {
          label: 'Peak hour',
          value: dash.peak?.label ?? '—',
          detail: dash.peak ? `${dash.peak.time} in that hour` : 'No hourly data yet',
          icon: 'flame',
          tone: 'warn',
          id: 'stat-peak',
        },
        {
          label: 'Top app',
          value: dash.topApp?.time ?? '—',
          detail: dash.topApp?.name ?? 'No apps recorded',
          icon: 'star',
          tone: 'accent',
          id: 'stat-top-app',
        },
        {
          label: '7-day average',
          value: dash.weekAverage ?? '—',
          detail: dash.yesterday ? `Yesterday ${dash.yesterday}` : 'Nothing earlier this week',
          icon: 'trend-up',
          tone: 'ok',
          id: 'stat-average',
        },
        {
          label: 'Longest session',
          value: dash.longest?.time ?? '—',
          detail: dash.longest?.name ?? 'Exact sessions come from this Mac',
          icon: 'timer',
          tone: 'danger',
          id: 'stat-longest',
        },
      ])
    : '';
  return `<div class="page">
    <div class="head">
      <div><div class="eyebrow">${esc(longDate(o.date))}${o.date === today() ? ' · today' : ''}</div><h1 class="with-badge">${ui.filter === 'all' ? 'All devices' : esc(filters.find((f) => f.key === ui.filter)?.label ?? '')}${dash ? changeBadge(dash.change, dash.changeLabel) : ''}</h1></div>
      <div style="display:contents">${deviceControls(o.devices)}${spanControls(o.date)}</div>
    </div>
    ${noFolder}${syncNotes()}${dupes}
    <div class="tiles">${tiles.join('')}</div>
    ${dash ? insightStrip(dash.insights, 'day-insights') : ''}
    ${stats}
    ${
      dash
        ? `<div class="grid dash"><section class="card" data-testid="hourly-trend"><div class="head" style="align-items:baseline"><h2>Hourly trend</h2><div class="legend"><span><i></i>Observed</span><span><i class="unk"></i>No data</span></div></div>${
            dash.hours.some((/** @type {Json} */ h) => h.minutes !== null)
              ? areaChart(dash.hours, dash.hourMax)
              : `<p class="empty">No hourly data for this day.</p>`
          }</section><section class="card" data-testid="distribution"><h2>Distribution</h2>${donut(dash.slices, 'day-donut')}</section></div>`
        : ''
    }
    <section class="card">
      <div class="head" style="align-items:baseline"><h2>Which screen, when</h2>
        <div class="legend"><span><i class="half"></i>Hourly total</span><span><i></i>Exact session</span><span><i class="unk"></i>No data</span></div></div>
      ${
        visible.length
          ? `<div class="timeline"><div class="inner">${rows}<div class="tl-row"><span></span><div class="axis mono"><span>12a</span><span>3a</span><span>6a</span><span>9a</span><span>12p</span><span>3p</span><span>6p</span><span>9p</span><span>12a</span></div><span></span></div></div></div>`
          : `<p class="empty">No screen time recorded for this day yet.</p>`
      }
    </section>
    <div class="grid">${listCard(
      `${
        ui.metric === 'running'
          ? picked
            ? `Running apps · ${esc(picked.label)}`
            : 'Running apps, every device'
          : picked
            ? `Top apps · ${esc(picked.label)}`
            : 'Top apps, every device'
      }<span class="seg" role="radiogroup" aria-label="Count apps by">${[
        ['focused', 'Focused', 'In front'],
        ['running', 'Running', 'Open, focused or not, while the device was in use'],
      ]
        .map(
          ([k, label, hint]) =>
            `<button role="radio" aria-checked="${ui.metric === k}" data-act="metric" data-key="${k}" data-testid="metric-${k}" title="${hint}">${label}</button>`,
        )
        .join('')}</span>`,
      ui.metric === 'running'
        ? picked
          ? (picked.topRunning ?? [])
          : (o.running ?? [])
        : picked
          ? picked.topApps
          : o.apps,
      ui.metric === 'running'
        ? 'No running time yet. It is recorded on Macs and Android phones from this version on.'
        : 'No apps recorded.',
      'top-apps',
      true,
    )}${listCard(
      picked ? `Top websites · ${esc(picked.label)}` : 'Top websites, every browser',
      picked ? picked.topSites : o.sites,
      s?.browsers.length
        ? 'No website time yet for this day.'
        : 'No websites yet. Pair a browser under Sync &amp; export.',
      'top-sites',
    )}</div>
    ${barCard(
      picked ? `Categories · ${esc(picked.label)}` : 'Categories, every device',
      picked ? picked.categories : o.categories,
      'No app time to sort into categories yet.',
      'categories',
    )}
    ${dash ? breakdown(dash.breakdown, dash.breakdown[0]?.sessions === null ? 'Ranked by time' : 'Ranked by time · sessions are this Mac’s exact sessions') : ''}
    ${syncSection()}
  </div>`;
}

// ---------- Week / Month ----------

const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Monday first. */
const weekOrder = [1, 2, 3, 4, 5, 6, 0];
/** @param {string} date */
const shortDay = (date) => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

function periodPage() {
  const p = ui.period;
  if (!p) return `<div class="page"><p class="muted">Loading…</p></div>`;
  /** @type {Record<string,number>} */
  const color = {};
  p.devices.forEach((/** @type {Json} */ d, /** @type {number} */ i) => (color[d.key] = i % 4));
  const picked = p.devices.find((/** @type {Json} */ d) => d.key === ui.filter);
  const change =
    p.change === null
      ? ''
      : `<span class="badge ${p.change > 0 ? 'up' : 'down'}" data-testid="period-change" title="Compared with the ${p.count} days before">${p.change > 0 ? '▲' : p.change < 0 ? '▼' : ''} ${Math.abs(p.change)}% vs previous ${p.count} days</span>`;
  const tiles = `<div class="tiles" data-testid="period-tiles">
    <div class="tile lead-tile"><div class="top"><span>Total</span><span>${p.count} days</span></div><div class="big num">${esc(p.total)}</div><div class="small">${change || 'Nothing to compare with yet.'}</div></div>
    <div class="tile"><div class="top"><span>Daily average</span></div><div class="big num">${esc(p.average)}</div><div class="small">Over ${p.activeDays} day${p.activeDays === 1 ? '' : 's'} with data</div></div>
    <div class="tile"><div class="top"><span>Peak hour</span></div><div class="big num">${esc(p.peakHour ?? '—')}</div><div class="small">${p.peakHour ? `${esc(p.peakHourTime)} in that hour over the period` : 'No hourly data yet'}</div></div>
    <div class="tile"><div class="top"><span>Top app</span></div><div class="big" style="font-size:20px">${esc(p.topApp?.name ?? '—')}</div><div class="small">${p.topApp ? esc(p.topApp.time) : 'No apps recorded'}${p.busiest ? ` · busiest day ${esc(p.busiest.label)} (${esc(p.busiest.time)})` : ''}</div></div>
  </div>`;
  const every = p.count > 7 ? 5 : 1;
  const bars = p.trend
    .map((/** @type {Json} */ d, /** @type {number} */ i) => {
      const title = d.known
        ? `${shortDay(d.date)}: ${d.time}${d.parts.length > 1 ? ` (${d.parts.map((/** @type {Json} */ x) => `${x.label} ${x.time}`).join(', ')})` : ''}`
        : `${shortDay(d.date)}: no data`;
      const label =
        p.count <= 7
          ? `${weekdayNames[d.weekday]}<br>${esc(d.label)}`
          : (p.count - 1 - i) % every === 0
            ? esc(d.label)
            : '';
      return `<button class="col" data-act="open-day" data-date="${esc(d.date)}" title="${esc(title)}" aria-label="${esc(title)}" data-testid="trend-day"><span class="plot"><span class="bar ${d.known ? '' : 'unk'}" style="height:${d.known ? Math.max(d.bar * 100, d.bar ? 2 : 0) : 12}%">${d.parts
        .map(
          (/** @type {Json} */ x) =>
            `<i class="dev${color[x.key] ?? 0}" style="flex:${x.share}"></i>`,
        )
        .join('')}</span></span><span class="lbl">${label}</span></button>`;
    })
    .join('');
  const legend =
    p.devices.length > 1 && !picked
      ? `<div class="legend">${p.devices.map((/** @type {Json} */ d) => `<span><i class="dev${color[d.key]}"></i>${esc(d.label)}</span>`).join('')}<span><i class="unk"></i>No data</span></div>`
      : `<div class="legend"><span><i class="unk"></i>No data</span></div>`;
  const hours = Array.from({ length: 24 }, (_, h) =>
    h % 3 === 0
      ? `<span>${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}</span>`
      : '<span></span>',
  ).join('');
  const heat = weekOrder
    .map((w) => {
      const row = p.heatmap[w];
      return `<span class="wd">${weekdayNames[w]}</span>${row
        .map((/** @type {Json} */ c, /** @type {number} */ h) => {
          const at = `${weekdayNames[w]} ${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
          return c === null
            ? `<i class="unk" title="${at}: no data"></i>`
            : `<i style="opacity:${c.level ? 0.12 + c.level * 0.88 : 0.06}" title="${at}: ${esc(c.time)} average" data-level="${c.level}"></i>`;
        })
        .join('')}`;
    })
    .join('');
  return `<div class="page">
    <div class="head">
      <div><div class="eyebrow">${esc(shortDay(p.from))} – ${esc(shortDay(p.to))}${p.to === today() ? ' · through today' : ''}</div><h1>${picked ? esc(picked.label) : 'All devices'}</h1></div>
      <div style="display:contents">${deviceControls(p.devices)}${spanControls(p.to)}</div>
    </div>
    ${syncNotes()}
    ${tiles}
    ${insightStrip(p.insights, 'period-insights')}
    <section class="card" data-testid="trend-card">
      <div class="head" style="align-items:baseline"><h2>Time per day</h2>${legend}</div>
      <div class="trend ${p.count > 7 ? 'dense' : ''}">${bars}</div>
      <p class="small muted">Click a day to open it.</p>
    </section>
    <section class="card" data-testid="heatmap-card">
      <div class="head" style="align-items:baseline"><h2>When you use your screens</h2><div class="legend"><span>Average per hour, darkest ${esc(p.heatmapMax)}</span><span><i class="unk"></i>No data</span></div></div>
      <div class="heatmap"><span></span>${hours}${heat}</div>
    </section>
    <div class="grid top">
    <div class="stack">
    <section class="card" data-testid="period-distribution"><h2>Distribution</h2>${donut(p.slices, 'period-donut')}</section>
    <section class="card" data-testid="weekday-card"><h2>Average by weekday</h2>${weekOrder
      .map((w) => {
        const d = p.weekdays[w];
        return `<div class="list-item bar-item" data-testid="weekday-row"><span class="what"><span>${weekdayNames[w]}</span><span class="share">${d.time ? `<i data-share="${d.bar}"></i>` : ''}</span></span><span class="num ${d.time ? '' : 'muted'}">${esc(d.time ?? 'No data')}</span></div>`;
      })
      .join(
        '',
      )}<p class="small muted">Averaged over the days in this period that have data.</p></section>
    </div>
    ${barCard(picked ? `Top apps · ${esc(picked.label)}` : 'Top apps, every device', p.apps, 'No apps recorded in this period.', 'period-apps', true)}
    </div>
    ${syncSection()}
  </div>`;
}

/** Position timeline bars from their data attributes. */
function placeBars() {
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (
    main.querySelectorAll('.track span[data-from]')
  )) {
    const from = Number(el.dataset.from),
      to = Number(el.dataset.to);
    const gap = el.dataset.gap ? 1 : 0;
    el.style.left = `calc(${(from / 24) * 100}% + ${gap}px)`;
    el.style.width = `calc(${(Math.max(to - from, 0.02) / 24) * 100}% - ${gap * 2}px)`;
    if (el.dataset.level) el.style.opacity = String(0.25 + Number(el.dataset.level) * 0.6);
  }
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (main.querySelectorAll('i[data-avg]')))
    el.style.bottom = `calc(${Number(el.dataset.avg)} * (100% - 2.4em - 6px) + 2.4em + 6px)`;
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (main.querySelectorAll('i[data-share]')))
    el.style.width = `${Math.max(1, Number(el.dataset.share) * 100)}%`;
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (main.querySelectorAll('.legend i.half')))
    el.style.opacity = '0.5';
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (main.querySelectorAll('.legend i.unk')))
    el.style.background = 'var(--empty)';
}

// ---------- Sync & export (the bottom of the one page) ----------

/** What changing the cloud sync key does, for the confirmation. @param {string} here */
const rotateText = (here) =>
  `A new key replaces the current one and the recovery key. Removed devices, and anyone with the old key or recovery key, can't read anything synced after this. Your other devices stop syncing until they join again with a code from this ${here}.`;

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Node icons for the flow diagram (stroke, 24-unit box). */
const nodeGlyphs = /** @type {Record<string,string>} */ ({
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.5 4.25 4.25 0 0 0 7 18z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  off: '<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>',
});
/** @param {string} name */
const nodeIcon = (name) =>
  `<span class="node-icon" aria-hidden="true"><svg class="glyph" viewBox="0 0 24 24">${nodeGlyphs[name] ?? nodeGlyphs.laptop}</svg></span>`;

/** "07:00" from minutes after midnight. @param {number} m */
const clock = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Last part of a path. @param {string} path */
const baseName = (path) => path.split('/').filter(Boolean).pop() ?? path;

/** Which way this Mac syncs now. @param {Json} s @returns {'cloud'|'icloud'|'folder'|'none'} */
const syncMethod = (s) =>
  s.sync.cloud.on ? 'cloud' : s.sync.folder ? (s.sync.icloud ? 'icloud' : 'folder') : 'none';

/** The hub's state: ok, warn (a problem to fix) or off. @param {Json} s */
function hubState(s) {
  const m = syncMethod(s);
  if (m === 'none') return 'off';
  if (m === 'cloud') return s.sync.cloud.error || !s.sync.cloud.pro ? 'warn' : 'ok';
  const h = s.sync.health;
  return h.state !== 'ok' && h.state !== 'none' ? 'warn' : 'ok';
}

/** Collapsible part that stays open across redraws (`ui.open`).
 * @param {string} key @param {string} summary @param {string} body @param {string} [cls] */
const disclosure = (key, summary, body, cls = '') =>
  `<details class="disclosure ${cls}" data-open="${key}" data-testid="disclosure-${key}" ${ui.open.has(key) ? 'open' : ''}><summary>${summary}</summary><div class="disclosure-body">${body}</div></details>`;

/** One device in the flow: name, when its data last arrived, and a freshness dot. @param {Json} d */
function deviceNode(d) {
  const tone = d.own
    ? 'live'
    : d.about
      ? 'idle'
      : !d.files
        ? 'off'
        : d.health?.state === 'fresh'
          ? 'ok'
          : 'warn';
  const detail = d.own
    ? 'This Mac · tracking now'
    : d.about
      ? `View only · seen ${ago(d.about.seenAt)}`
      : !d.files
        ? 'Files deleted'
        : d.lastDate
          ? `Latest ${shortDay(d.lastDate)} · ${ago(d.updatedAt)}`
          : 'No data yet';
  const browsers =
    d.own && ui.state.browsers.length
      ? `<span class="node-sub"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">${nodeGlyphs.globe}</svg>${ui.state.browsers
          .map((/** @type {Json} */ b) => esc(b.name || browserName(b.browser)))
          .join(' · ')}</span>`
      : '';
  return `<div class="node device-node tone-${tone}" data-testid="flow-device" data-device="${esc(d.info.id)}">
    ${nodeIcon(d.info.kind === 'phone' ? 'phone' : 'laptop')}
    <span class="node-text"><strong title="${esc(d.label)}">${esc(d.label)}</strong><span class="small muted">${esc(detail)}</span>${browsers}</span>
    <span class="node-dot" title="${esc(d.health?.label ?? detail)}"></span>
  </div>`;
}

/** Devices → sync → daily note, drawn as a flow with live wires. */
function flowDiagram() {
  const s = ui.state;
  const ex = s.export;
  /** @type {Json[]} */
  const on = ex.automations.filter((/** @type {Json} */ a) => a.schedule.enabled);
  const lead = on[0];
  const folder = lead?.folder ?? ex.folder;
  const method = syncMethod(s);
  const hub = hubState(s);
  const devices = [
    ...ui.devices,
    ...ui.viewOnly.map((/** @type {Json} */ a) => ({ ...a, about: a, files: true })),
  ];
  const ghost =
    devices.length < 2
      ? `<div class="node device-node ghost" data-testid="flow-device-ghost">${nodeIcon('phone')}<span class="node-text"><strong>Your iPhone</strong><span class="small muted">${method === 'none' ? 'Turn on sync to add it' : 'Waiting for it to join'}</span></span></div>`
      : '';
  const rows = [...devices.map(deviceNode), ghost].filter(Boolean);
  const n = rows.length;
  const flowing = hub === 'ok' ? 'flowing' : '';
  // Each device row is the same height, so its wire leaves from the middle of its slot.
  const fanIn = rows
    .map((_, i) => {
      const y = ((i + 0.5) / n) * 100;
      return `<path class="wire-path ${i === n - 1 && ghost ? 'ghost' : ''}" d="M0,${y} C55,${y} 45,50 100,50"/>`;
    })
    .join('');
  const hubNode =
    method === 'cloud'
      ? `${nodeIcon('cloud')}<span class="node-text"><strong>screentime.md Cloud</strong><span class="small muted">${s.sync.cloud.lastAt ? `Synced ${esc(ago(new Date(s.sync.cloud.lastAt).toISOString()))}` : 'Not synced yet'}</span><span class="node-sub"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">${nodeGlyphs.lock}</svg>End-to-end encrypted</span></span>`
      : method === 'none'
        ? `${nodeIcon('off')}<span class="node-text"><strong>Not syncing</strong><span class="small muted">Only this Mac is counted</span></span>`
        : `${nodeIcon('folder')}<span class="node-text"><strong title="${esc(s.sync.folder.path)}">${method === 'icloud' ? 'iCloud Drive' : 'Sync folder'}</strong><span class="small muted mono" title="${esc(s.sync.folder.path)}">${esc(baseName(s.sync.folder.path))}</span>${s.sync.downloading ? `<span class="node-sub">${s.sync.downloading} downloading</span>` : hub === 'warn' ? `<span class="node-sub warn-text">${esc(s.sync.health.message)}</span>` : ''}</span>`;
  const writes = ex.runsHere && folder;
  // The note's folder: the first automation that is on, else Export once's.
  const shown = lead ?? ex;
  const notesNode = !ex.runsHere
    ? `${nodeIcon('note')}<span class="node-text"><strong>Another device</strong><span class="small muted">writes the daily note</span></span>`
    : !folder
      ? `${nodeIcon('note')}<span class="node-text"><strong>No notes folder</strong><span class="small muted">Choose one below</span></span>`
      : `${nodeIcon('note')}<span class="node-text"><strong title="${esc(folder.path)}">${esc(baseName(folder.path))}${shown.subfolder ? `<span class="muted">/${esc(shown.subfolder)}</span>` : ''}</strong><span class="small muted">${
          on.length > 1
            ? `${on.length} automations`
            : lead
              ? `${cadenceWord(lead)} at ${clock(lead.schedule.minuteOfDay)}`
              : 'Only when you export'
        }</span><span class="node-sub">${['md', 'json', 'csv']
          .filter((f) => shown.formats[f])
          .map((f) => `<span class="fmt">${f === 'md' ? 'Markdown' : f.toUpperCase()}</span>`)
          .join('')}</span></span>`;
  return `<section class="card flow-card" data-testid="flow">
    <div class="flow">
      <span class="flow-label">Devices <span class="muted">${devices.length}</span></span><span></span><span class="flow-label">Sync</span><span></span><span class="flow-label">Daily note</span>
      <div class="flow-col devices" style="--rows:${n}">${rows.map((r) => `<div class="flow-slot">${r}</div>`).join('')}</div>
      <svg class="wire ${flowing}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${fanIn}</svg>
      <div class="flow-col"><div class="node hub-node tone-${hub}" data-testid="flow-hub" data-method="${method}">${hubNode}<span class="node-dot"></span></div></div>
      <svg class="wire ${writes ? 'flowing' : 'idle'}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="wire-path ${writes ? '' : 'ghost'}" d="M0,50 L100,50"/></svg>
      <div class="flow-col"><div class="node notes-node tone-${writes ? (lead ? 'ok' : 'idle') : 'off'}" data-testid="flow-notes">${notesNode}<span class="node-dot"></span></div></div>
    </div>
  </section>`;
}

/** screentime.md Cloud controls: end-to-end encrypted sync without a shared folder
 * (docs/cloud-sync.md). @param {Json} s */
function cloudControls(s) {
  const c = s.sync.cloud;
  if (!c.on)
    return `<p class="small">Your devices encrypt everything before it leaves them, and only they hold the key: the server can't see device names, apps, sites or times.</p>
      ${c.pro ? '' : '<div class="note small">Cloud sync is part of Pro.</div>'}
      <div class="inline"><button class="btn primary" data-act="cloud-start" data-testid="cloud-start" ${c.pro ? '' : 'disabled'}>Start cloud sync</button></div>
      <form data-form="cloud-join" class="inline"><input type="text" name="code" placeholder="Code from another device, or recovery key" aria-label="Pairing code or recovery key" maxlength="100" autocomplete="off" spellcheck="false" data-testid="cloud-code" class="grow" /><button class="btn" type="submit" data-testid="cloud-join">Join</button></form>
      <p class="small muted">On your iPhone: Export › Sync with your computer › Add a device, then type the code here.${s.sync.folder ? ' Cloud sync replaces the sync folder on this Mac.' : ''}</p>`;
  const link =
    ui.cloudLink && ui.cloudLink.expiresAt > Date.now()
      ? `<div class="row flat"><span class="label"><span>Type this code on the other device</span><span class="small muted">Works once, for 15 minutes.</span></span><span class="pair-code mono" data-testid="cloud-link-code">${esc(ui.cloudLink.code)}</span></div>`
      : '';
  const recovery = ui.cloudRecovery
    ? `<div class="note small" data-testid="cloud-recovery"><strong>Recovery key.</strong> Save it in your password manager. It's the only way back in if you lose every device, and anyone with it can read your synced screen time.<div class="mono select-all">${esc(ui.cloudRecovery)}</div><div class="inline"><button class="btn" data-act="cloud-recovery-hide">I saved it</button></div></div>`
    : '';
  const confirm =
    ui.cloudConfirm === 'leave'
      ? `<div class="warn small">This Mac stops cloud sync and its files are removed from the cloud. Your other devices keep syncing. The sync key isn’t revoked: anyone who has it can still read new files. To shut them out, change the key from a device that stays.<div class="inline"><button class="btn danger" data-act="cloud-leave" data-testid="cloud-leave-confirm">Stop on this Mac</button><button class="btn" data-act="cloud-cancel">Cancel</button></div></div>`
      : ui.cloudConfirm === 'destroy'
        ? `<div class="warn small">Every device's synced files are deleted from screentime.md Cloud and the key stops working everywhere. Data on each device stays.<div class="inline"><button class="btn danger" data-act="cloud-destroy" data-testid="cloud-destroy-confirm">Delete cloud data</button><button class="btn" data-act="cloud-cancel">Cancel</button></div></div>`
        : ui.cloudConfirm === 'rotate'
          ? `<div class="warn small">${esc(rotateText('Mac'))}<div class="inline"><button class="btn danger" data-act="cloud-rotate" data-testid="cloud-rotate-confirm">Change key</button><button class="btn" data-act="cloud-cancel">Cancel</button></div></div>`
          : '';
  return `<div class="row flat"><span class="label"><span>On, end-to-end encrypted</span><span class="small muted" data-testid="cloud-last">${c.lastAt ? `Last synced ${esc(ago(new Date(c.lastAt).toISOString()))}` : 'Not synced yet'}</span></span><button class="btn" data-act="cloud-sync" data-testid="cloud-sync">Sync now</button></div>
    ${c.error ? `<div class="warn small" data-testid="cloud-error">${esc(c.error)}</div>` : ''}
    ${!c.pro ? '<div class="warn small">Pro has ended, so cloud sync is paused.</div>' : ''}
    ${recovery}${link}${confirm}
    <div class="inline"><button class="btn primary" data-act="cloud-link" data-testid="cloud-link">Add a device</button><button class="btn" data-act="cloud-recovery" data-testid="cloud-show-recovery">Recovery key</button><button class="btn" data-act="cloud-ask-rotate" data-testid="cloud-rotate">Change key</button><button class="btn" data-act="cloud-ask-leave" data-testid="cloud-leave">Stop on this Mac</button><button class="btn danger" data-act="cloud-ask-destroy" data-testid="cloud-destroy">Delete cloud data</button></div>`;
}

/** The sync folder's place, health and the phone it waits for. @param {Json} s */
function folderControls(s) {
  const folder = s.sync.folder;
  const health = s.sync.health;
  const problem = health.state !== 'ok' && health.state !== 'none';
  const phones = ui.devices.some((/** @type {Json} */ d) => !d.own && d.info.kind === 'phone');
  return `<div class="row flat"><span class="label"><span class="small muted">${s.sync.icloud ? 'iCloud Drive' : 'Folder'}</span><span class="mono small" data-testid="sync-folder-path" title="${esc(folder.path)}">${s.sync.icloud ? `iCloud Drive › ${esc(baseName(folder.path))}` : esc(folder.path)}</span></span><button class="btn" data-act="sync-folder">Change</button></div>
    ${problem ? `<div class="warn small" data-testid="folder-problem" data-state="${esc(health.state)}">${esc(health.message)}<div class="inline"><button class="btn" data-act="check-folder">Check again</button><button class="btn" data-act="sync-folder">Choose folder</button></div></div>` : ''}
    ${s.sync.downloading ? `<div class="note small" data-testid="icloud-downloading">${esc(downloadingText(s.sync.downloading))}</div>` : ''}
    ${s.sync.downloadError ? `<div class="warn small">${esc(s.sync.downloadError)}</div>` : ''}
    ${
      phones || ui.viewOnly.length
        ? ''
        : `<div class="note small" data-testid="waiting-phone"><strong>Waiting for your iPhone…</strong> Open screentime.md on your iPhone › Export › Sync with your computer and choose the same folder${s.sync.icloud ? ` (iCloud Drive › ${esc(baseName(folder.path))})` : ''}.</div>`
    }`;
}

/** Device table with rename, archive and delete, the archive, and this Mac's name. @param {Json} s */
function manageDevices(s) {
  /** @param {string} attrs @param {string} name @param {string} meta @param {string} status @param {string} actions @param {string} extra */
  const row = (attrs, name, meta, status, actions, extra) =>
    `<div class="device-row" ${attrs}><div class="device-main"><div class="device-name">${name}</div><div class="small muted">${meta}</div></div><div class="device-side">${status}${actions}</div>${extra}</div>`;
  const rows = ui.devices
    .map((/** @type {Json} */ d) =>
      row(
        `data-testid="device-row" data-device="${esc(d.info.id)}"`,
        `${deviceName(d.info, d.label, d.nickname)}${d.own ? ' <span class="badge live">This Mac</span>' : ''}`,
        `${esc(d.info.platform)} · ${esc(!d.files ? 'files deleted' : d.granularity === 'none' ? 'no data yet' : d.granularity)}${d.lastDate ? ` · latest ${esc(shortDay(d.lastDate))}, ${esc(ago(d.updatedAt))}` : ''}${d.downloading ? ` · ${d.downloading} newer file${d.downloading === 1 ? '' : 's'} downloading` : ''}`,
        d.own ? '<span class="badge live">Tracking</span>' : d.health ? healthBadge(d.health) : '',
        d.own ? '' : deviceActions(d.info.id, d.label, 'active', d.files),
        deviceExtra(d.info.id, d.label, d.nickname),
      ),
    )
    .join('');
  // iPhones without Screen Time data access: they read the folder and write only their settings.
  const viewOnlyRows = ui.viewOnly
    .map((/** @type {Json} */ a) =>
      row(
        `data-testid="device-row" data-device="${esc(a.info.id)}" data-view-only="1"`,
        `${deviceName(a.info, a.label, a.nickname)} <span class="badge">View only</span>`,
        `${esc(a.info.platform)} · no Screen Time data access · seen ${esc(ago(a.seenAt))}`,
        '',
        deviceActions(a.info.id, a.label, 'active', false),
        deviceExtra(a.info.id, a.label, a.nickname),
      ),
    )
    .join('');
  const archivedRows = ui.archived
    .map((/** @type {Json} */ d) =>
      row(
        `data-testid="archived-row" data-device="${esc(d.info.id)}"`,
        deviceName(d.info, d.label, d.nickname),
        `${esc(d.info.platform)} · archived · ${d.lastDate ? `latest day ${esc(shortDay(d.lastDate))}` : 'files kept'}`,
        '<span class="badge">Archived</span>',
        deviceActions(d.info.id, d.label, 'archived', !d.about),
        deviceExtra(d.info.id, d.label, d.nickname),
      ),
    )
    .join('');
  return `<div class="device-list">${rows}${viewOnlyRows}${archivedRows ? `<div class="device-list archived" data-testid="archived-devices">${archivedRows}</div>` : ''}</div>
    <p class="small muted">A nickname shows on all your devices. Archive leaves a device out of totals and exports and keeps its files. Delete files removes its day files through today from the sync folder for every device.</p>
    <label class="field"><span class="small muted">This Mac's name</span><input type="text" value="${esc(s.device.name)}" data-change="device-name" aria-label="This Mac's name" maxlength="60" /></label>`;
}

function syncCard() {
  const s = ui.state;
  const method = syncMethod(s);
  const pick = method === 'cloud' || ui.syncPick === 'cloud' ? 'cloud' : method;
  const methods = [
    ['icloud', 'iCloud Drive'],
    ['folder', 'Other folder'],
    ['cloud', 'Cloud'],
  ];
  const body =
    pick === 'cloud'
      ? cloudControls(s)
      : method === 'none'
        ? `<p class="small">Keep your iPhone and this Mac together through a folder you already sync. iCloud Drive is the easiest: one click creates “screentime.md sync” there. Dropbox, OneDrive, Google Drive, Syncthing or an Obsidian vault work too.</p>
           <div class="inline"><button class="btn primary" data-act="icloud-folder" data-testid="use-icloud">Use iCloud Drive</button><button class="btn" data-act="sync-folder" data-testid="choose-folder">Choose another folder</button></div>`
        : folderControls(s);
  const dupOptions = [
    ['computer', 'This app', 'Exact sessions, browser sites included. Recommended.'],
    ['phone', 'iPhone', 'Hourly totals only. For Macs without the desktop app.'],
    ['both', 'Both', 'Side by side to compare, never added.'],
  ];
  const pairing =
    ui.pairing && ui.pairing.expiresAt > Date.now()
      ? `<div class="row flat"><span class="label"><span>Type this code in the extension popup</span><span class="small muted">Valid for 5 minutes. Chrome, Edge, Brave, Firefox and Safari.</span></span><span class="pair-code">${esc(ui.pairing.code.slice(0, 3))} ${esc(ui.pairing.code.slice(3))}</span></div>`
      : '';
  const browsers = s.browsers
    .map(
      (/** @type {Json} */ b) =>
        `<div class="mini-row"><span class="label"><span>${esc(b.name || browserName(b.browser))}</span><span class="small muted">Last sent ${esc(ago(b.lastSeen))}</span></span><span class="inline"><button class="btn" data-act="forget-browser" data-id="${esc(b.id)}">Unpair</button><button class="btn danger" data-act="forget-browser" data-id="${esc(b.id)}" data-delete="1">Unpair and delete data</button></span></div>`,
    )
    .join('');
  const count = ui.devices.length + ui.viewOnly.length + ui.archived.length;
  return `<section class="card control-card" data-testid="sync-card">
    <div class="card-head"><h2>Sync</h2><div class="seg" role="radiogroup" aria-label="Sync method">${methods
      .map(
        ([k, label]) =>
          `<button role="radio" aria-checked="${pick === k}" data-act="sync-method" data-method="${k}" data-testid="sync-method-${k}">${label}</button>`,
      )
      .join('')}</div></div>
    <div class="card-body">${body}</div>
    <div class="field-row"><span class="label"><span>When iPhone also reports this Mac, count</span><span class="small muted">${esc(dupOptions.find(([k]) => k === s.sync.duplicates)?.[2] ?? '')}</span></span><div class="seg" role="radiogroup" aria-label="Which copy to use">${dupOptions
      .map(
        ([k, label]) =>
          `<button role="radio" aria-checked="${s.sync.duplicates === k}" data-act="duplicates" data-mode="${k}">${label}</button>`,
      )
      .join('')}</div></div>
    ${disclosure(
      'browsers',
      `<span>Browsers</span><span class="small muted">${s.browsers.length ? `${s.browsers.length} paired` : 'Add website time'}</span>`,
      `${browsers || '<p class="small muted">No browser paired yet. Install the screentime.md extension, then pair it here.</p>'}${pairing}
       <div class="inline"><button class="btn primary" data-act="pair">Show pairing code</button></div>
       <p class="small muted">The extension sends only site names (like github.com) to this app, over 127.0.0.1:${s.bridge.port}. Never full addresses or page content.</p>
       ${s.bridge.error ? `<div class="warn small">${esc(s.bridge.error)}</div>` : ''}`,
    )}
    ${disclosure('devices', `<span>Manage devices</span><span class="small muted">${count}</span>`, manageDevices(s))}
  </section>`;
}

/** The last 14 days of exports as a strip: written, failed, or nothing. @param {Json[]} history */
function exportStrip(history) {
  /** @type {Map<string,Json>} */
  const byDate = new Map();
  for (const r of history) if (!byDate.has(r.date)) byDate.set(r.date, r);
  const days = Array.from({ length: 14 }, (_, i) => shift(today(), i - 14));
  return `<div class="strip" data-testid="export-strip" role="img" aria-label="Exports over the last 14 days">${days
    .map((d) => {
      const r = byDate.get(d);
      const title = `${shortDay(d)}: ${r ? `${r.ok ? 'written' : 'failed'} · ${r.message}` : 'not exported'}`;
      return `<i class="${r ? (r.ok ? 'ok' : 'fail') : ''}" title="${esc(title)}"></i>`;
    })
    .join(
      '',
    )}</div><div class="strip-axis small muted"><span>${esc(shortDay(days[0] ?? today()))}</span><span>Yesterday</span></div>`;
}

/** "Daily", "Weekly", "Every 2 weeks". @param {Json} a an automation from the state */
const cadenceWord = (a) =>
  a.schedule.repeat === 'daily' ? 'Daily' : a.schedule.repeat === 'weekly' ? 'Weekly' : a.cadence;
/** @param {Json} a */
const toMyself = (a) => a.destination === 'myselfmd';
/** "Notes" for a folder named Notes, "myself.md", or "no folder". @param {Json} a */
const folderShort = (a) =>
  toMyself(a) ? 'myself.md' : a.folder ? baseName(a.folder.path) : 'no folder';
/** ".md, .json", or "records" for myself.md. @param {Json} job */
const formatsLabel = (job) =>
  toMyself(job)
    ? 'records'
    : ['md', 'json', 'csv']
        .filter((f) => job.formats[f])
        .map((f) => `.${f}`)
        .join(', ') || 'no format';
/** Its name, or "Daily to Notes". @param {Json} a */
const automationTitle = (a) => a.name || `${cadenceWord(a)} to ${folderShort(a)}`;
/** "09:00 daily · .md · Notes". @param {Json} a */
const automationLine = (a) =>
  `${clock(a.schedule.minuteOfDay)} ${cadenceWord(a).toLowerCase()} · ${formatsLabel(a)} · ${folderShort(a)}`;
/** "Every day at 09:00, writes yesterday from all devices to Notes as .md." @param {Json} a */
function automationSentence(a) {
  const s = a.schedule;
  const when =
    s.repeat === 'weekly'
      ? `Every ${weekdays[s.weekday]} at ${clock(s.minuteOfDay)}`
      : s.repeat === 'daily'
        ? `Every day at ${clock(s.minuteOfDay)}`
        : `${a.cadence} at ${clock(s.minuteOfDay)}`;
  if (toMyself(a))
    return `${when}, sends ${a.window.toLowerCase()} from This Mac to myself.md as records.`;
  const from =
    a.devices === null
      ? 'all devices'
      : `${a.devices.length} device${a.devices.length === 1 ? '' : 's'}`;
  return `${when}, writes ${a.window.toLowerCase()} from ${from} to ${a.folder ? baseName(a.folder.path) : 'a folder you choose'} as ${formatsLabel(a)}.`;
}
/** "Mon 9:00 AM". @param {string} iso */
const runTime = (iso) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
/** The automation open on its own page, or null. */
const openAutomation = () =>
  ui.auto
    ? (ui.state?.export.automations.find((/** @type {Json} */ a) => a.id === ui.auto?.id) ?? null)
    : null;

/** Data, formats, folder and file rule: Export once's (`id` null) or an automation's.
 * @param {Json} job @param {string|null} id */
function exportOptions(job, id) {
  const knownDevices = ui.devices.map((/** @type {Json} */ d) => d.info);
  const included = (/** @type {string} */ dev) => job.devices === null || job.devices.includes(dev);
  const more = id ? `auto-more` : 'export-more';
  return `<div class="field-row"><span class="label"><span>Notes folder</span><span class="mono small muted" title="${esc(job.folder?.path ?? '')}" data-testid="${id ? 'automation-folder' : 'export-folder-path'}">${job.folder ? esc(job.folder.path) : 'Not chosen'}</span></span><span class="inline">${job.folder ? '<button class="btn" data-act="open-export">Open</button>' : ''}<button class="btn ${job.folder ? '' : 'primary'}" data-act="export-folder" data-testid="${id ? 'automation-choose-folder' : 'export-folder'}">${job.folder ? 'Change' : 'Choose folder'}</button></span></div>
    <div class="field-row"><span class="label"><span>Formats</span></span><span class="chips">${[
      'md',
      'json',
      'csv',
    ]
      .map(
        (f) =>
          `<button class="pill" aria-pressed="${job.formats[f]}" data-act="format" data-format="${f}" data-testid="${id ? 'automation-' : ''}format-${f}">${f === 'md' ? 'Markdown' : f.toUpperCase()}</button>`,
      )
      .join('')}</span></div>
    ${disclosure(
      more,
      '<span>More options</span><span class="small muted">Layout, devices, files</span>',
      `${id ? '' : `<div class="field-row"><span class="label"><span>Runs on this Mac</span><span class="small muted">Turn off if another device writes the notes. Applies to every automation.</span></span>${sw('Runs on this Mac', ui.state.export.runsHere, 'runs-here')}</div>`}
       <div class="field-row"><span class="label"><span>One note for</span></span><span class="seg" role="radiogroup" aria-label="Note layout"><button role="radio" aria-checked="${job.layout === 'combined'}" data-act="layout" data-layout="combined" title="A section per device, plus a combined line that says it adds devices.">All devices</button><button role="radio" aria-checked="${job.layout === 'split'}" data-act="layout" data-layout="split" title="One folder per device.">Each device</button></span></div>
       <div class="field-row stack"><span class="label"><span>Devices included</span></span><span class="chips">${
         knownDevices
           .map(
             (/** @type {Json} */ d) =>
               `<button class="pill" aria-pressed="${included(d.id)}" data-act="include-device" data-id="${esc(d.id)}">${esc(d.name)}</button>`,
           )
           .join('') || '<span class="small muted">Devices appear here once they sync.</span>'
       }</span></div>
       <div class="field-row"><span class="label"><span>Subfolder</span></span><input type="text" value="${esc(job.subfolder)}" data-change="subfolder" aria-label="Subfolder" maxlength="80" /></div>
       <div class="field-row"><span class="label"><span>When the file exists</span></span><span class="seg">${[
         ['replace', 'Replace'],
         ['keep', 'Keep both'],
         ['skip', 'Skip'],
       ]
         .map(
           ([k, l]) =>
             `<button role="radio" aria-checked="${job.conflict === k}" data-act="conflict" data-mode="${k}">${l}</button>`,
         )
         .join('')}</span></div>`,
    )}`;
}

/** "Nov 24". @param {string} date YYYY-MM-DD */
const monthDay = (date) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** The fix a failed myself.md run or status offers: Sign in (connects again), Manage storage,
 * Open myself.md (a parent's approval) or Restore Pro. @param {Json} fix @param {string} testId */
function myselfFix(fix, testId) {
  if (!fix) return '';
  const url = fix.url || ui.myself.status?.openUrl || '';
  if (fix.kind === 'signin')
    return `<button class="btn" data-act="myself-connect" data-provider="" data-testid="${testId}">Sign in</button>`;
  if (fix.kind === 'restore')
    return `<button class="btn" data-act="restore" data-testid="${testId}">Restore Pro</button>`;
  if ((fix.kind === 'storage' || fix.kind === 'consent' || fix.kind === 'plan') && url)
    return `<button class="btn" data-act="myself-open" data-url="${esc(url)}" data-testid="${testId}">${fix.kind === 'storage' ? 'Manage storage' : 'Open myself.md'}</button>`;
  return '';
}

/** The myself.md destination on an automation's page: Connect (canvas wording), or the account
 * with its storage, and "Also send history from [date]" until it has gone. @param {Json} a */
function myselfOptions(a) {
  const st = ui.myself.id === a.id ? ui.myself.status : null;
  const signing = ui.myself.id === a.id && ui.myself.signing;
  const connected = st ? st.connected : !!a.account;
  const history =
    !connected || a.historyFrom
      ? `<div class="field-row"><span class="label"><span>Also send history from ${esc(monthDay(a.historyFrom ?? ui.state.export.historyStart))}</span><span class="small muted" data-testid="myselfmd-history-hint">${a.historyFrom ? (connected ? 'Sending in the background.' : 'Sent once, in the background, right after you connect.') : 'Screen Time on this Mac from before you connect.'}</span></span>${sw('Also send history', !!a.historyFrom, 'myself-history', 'data-testid="myselfmd-history"')}</div>`
      : '';
  const account = connected
    ? `<div class="field-row"><span class="label"><span data-testid="myselfmd-account">${esc(st?.email || a.account || 'myself.md')}</span><span class="small ${st?.error ? 'warn-text' : 'muted'}" data-testid="myselfmd-account-hint">${esc(st?.error || usedLabel(st?.usedBytes ?? null) || 'myself.md')}</span></span><span class="inline">${st?.error ? myselfFix(st.fix, 'myselfmd-status-fix') : ''}${st?.openUrl ? `<button class="btn" data-act="myself-open" data-url="${esc(st.openUrl)}" data-testid="myselfmd-storage">Storage</button>` : ''}</span></div>`
    : signing
      ? `<div class="field-row" data-testid="myselfmd-signing"><span class="label"><span>Finish signing in in your browser</span><span class="small muted">myself.md opened in your browser. Come back here when it says you're connected.</span></span><button class="btn" data-act="myself-cancel" data-testid="myselfmd-cancel">Cancel</button></div>`
      : `<div class="field-row stack" data-testid="myselfmd-connect"><span class="label"><span>Connect to myself.md</span><span class="small muted">Send your exports to your own myself.md account, where you explore them on the web and your agents can find patterns in them. Encrypted at rest; unlike screentime.md Cloud, myself.md can read it. Nothing is shared until you choose who sees what.</span></span><span class="inline"><button class="btn primary" data-act="myself-connect" data-provider="apple" data-testid="myselfmd-continue-apple">Continue with Apple</button><button class="btn" data-act="myself-connect" data-provider="google" data-testid="myselfmd-continue-google">Continue with Google</button></span><span class="small muted">Already use myself.md? <button class="link" data-act="myself-connect" data-provider="" data-testid="myselfmd-continue-other">Sign in with the same account.</button></span></div>`;
  return `${account}
    <div class="field-row stack"><span class="label"><span class="small muted">Sends this Mac's screen time as myself.md records. Days myself.md already has are skipped.</span></span></div>
    ${history}`;
}

/** "1.2 GB used" (shared/core/myselfmd.js usedLabel). @param {number|null} bytes */
function usedLabel(bytes) {
  if (bytes === null) return '';
  if (bytes < 1e6) return `${Math.max(0, Math.round(bytes / 1e3))} KB used`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB used`;
  return `${(bytes / 1e9).toFixed(1)} GB used`;
}

/** Read the open automation's myself.md account and storage. */
async function loadMyself() {
  const a = openAutomation();
  if (!a || !toMyself(a)) return;
  const id = a.id;
  try {
    const status = await api.myselfStatus(id);
    if (ui.auto?.id !== id) return;
    ui.myself = { ...ui.myself, id, status };
  } catch {
    // Shown from the saved account until the next try.
  }
  render();
}

/** An automation's schedule, as in Health.md: repeat (daily, weekly, custom every N days, weeks
 * or months from a start day), time, days per run, include today, refresh today, retry, notify.
 * @param {Json} a */
function scheduleOptions(a) {
  const sch = a.schedule;
  const sends = toMyself(a);
  return `<div class="field-row"><span class="label"><span>Repeat</span></span><span class="seg" role="radiogroup" aria-label="Repeat">${[
    ['daily', 'Daily'],
    ['weekly', 'Weekly'],
    ['custom', 'Custom'],
  ]
    .map(
      ([k, l]) =>
        `<button role="radio" aria-checked="${sch.repeat === k}" data-act="sched" data-key="repeat" data-value="${k}" data-testid="sched-repeat-${k}">${l}</button>`,
    )
    .join('')}</span></div>
    ${
      sch.repeat === 'custom'
        ? `<div class="field-row"><span class="label"><span>Every</span></span><span class="inline"><input type="number" min="1" max="365" value="${sch.every}" data-change="sched-num" data-key="every" aria-label="Every" data-testid="sched-every" style="width:64px" /><select data-change="sched-text" data-key="unit" aria-label="Unit" data-testid="sched-unit">${[
            ['day', 'days'],
            ['week', 'weeks'],
            ['month', 'months'],
          ]
            .map(
              ([k, l]) => `<option value="${k}" ${sch.unit === k ? 'selected' : ''}>${l}</option>`,
            )
            .join('')}</select></span></div>
    <div class="field-row"><span class="label"><span>Starting</span></span><input type="date" value="${esc(sch.anchor ?? '')}" data-change="sched-text" data-key="anchor" aria-label="Starting" data-testid="sched-anchor" /></div>`
        : ''
    }
    <div class="field-row"><span class="label"><span>${sch.repeat === 'weekly' ? 'Day and time' : 'Time'}</span></span><span class="inline">${
      sch.repeat === 'weekly'
        ? `<select data-change="weekday" aria-label="Weekday" data-testid="sched-weekday">${weekdays.map((w, i) => `<option value="${i}" ${i === sch.weekday ? 'selected' : ''}>${w}</option>`).join('')}</select>`
        : ''
    }<input type="time" value="${clock(sch.minuteOfDay)}" data-change="time" aria-label="Time" data-testid="sched-time" /></span></div>
    <div class="field-row"><span class="label"><span>Days per run</span><span class="small muted" data-testid="sched-window">${esc(a.window)}.</span></span><select data-change="sched-num" data-key="lookbackDays" aria-label="Days per run" data-testid="sched-lookback"><option value="" ${sch.lookbackDays === null ? 'selected' : ''}>Match the schedule</option>${Array.from(
      { length: 31 },
      (_, i) =>
        `<option value="${i + 1}" ${sch.lookbackDays === i + 1 ? 'selected' : ''}>${i + 1} day${i ? 's' : ''}</option>`,
    ).join('')}</select></div>
    <div class="field-row"><span class="label"><span>Include today</span><span class="small muted">${sends ? 'Also sends today so far; the next run sends it again once the day is complete.' : 'Also writes today so far; the next run rewrites it once the day is complete.'}</span></span>${sw('Include today', sch.includeToday, 'sched-toggle', 'data-key="includeToday" data-testid="sched-include-today"')}</div>
    <div class="field-row"><span class="label"><span>${sends ? 'Refresh today' : "Refresh today's note"}</span><span class="small muted">${sends ? 'Sends today again during the day, only when it changed.' : 'Rewrites today during the day.'}</span></span><span class="inline">${
      sch.refreshToday
        ? `<select data-change="sched-num" data-key="refreshMinutes" aria-label="Refresh interval" data-testid="sched-refresh-minutes">${[
            30, 60, 120, 180, 360, 720,
          ]
            .map(
              (m) =>
                `<option value="${m}" ${sch.refreshMinutes === m ? 'selected' : ''}>${m < 60 ? `Every ${m} min` : m === 60 ? 'Every hour' : `Every ${m / 60} hours`}</option>`,
            )
            .join('')}</select>`
        : ''
    }${sw("Refresh today's note", sch.refreshToday, 'sched-toggle', 'data-key="refreshToday" data-testid="sched-refresh-today"')}</span></div>
    <div class="field-row"><span class="label"><span>Retry failed days</span></span>${sw('Retry failed days', sch.retryFailed, 'sched-toggle', 'data-key="retryFailed" data-testid="sched-retry"')}</div>
    <div class="field-row"><span class="label"><span>Notify on failure</span></span>${sw('Notify on failure', sch.notifyOnFailure, 'sched-toggle', 'data-key="notifyOnFailure" data-testid="sched-notify"')}</div>`;
}

/** "History" for a myself.md history send; other reasons as they are. @param {string} reason */
const reasonLabel = (reason) => (reason === 'backfill' ? 'History' : reason);

/** One automation on its own page: what it does, run now, pause, its settings (saved as you
 * change them), its schedule, recent runs and remove. */
function automationPage() {
  const a = openAutomation();
  if (!a) return `<div class="page"><p class="muted">This automation was removed.</p></div>`;
  const ex = ui.state.export;
  const runs = ex.history.filter((/** @type {Json} */ r) => r.automationId === a.id).slice(0, 10);
  const on = a.schedule.enabled;
  const myself = toMyself(a);
  const status = !on
    ? 'Paused'
    : myself
      ? !a.account
        ? 'Connect to myself.md to start'
        : a.next
          ? `Next: ${esc(runTime(a.next))}`
          : '—'
      : !ex.runsHere
        ? 'Another device writes the notes'
        : !a.folder
          ? 'Choose a folder to start'
          : a.next
            ? `Next: ${esc(runTime(a.next))}`
            : '—';
  const others = ex.automations.filter((/** @type {Json} */ x) => x.id !== a.id);
  const removeText = myself
    ? `This automation stops.${others[0] ? ` Your other automations, like ${esc(automationTitle(others[0]))}, keep running.` : ''} Days already sent stay in your myself.md account. To delete them, go to myself.md › Apps and storage.`
    : 'This automation stops. Your other automations keep running. Files and days it already exported stay where they are.';
  const confirm = ui.auto?.confirm
    ? `<div class="warn small" data-testid="automation-remove-dialog">${removeText}<div class="inline"><button class="btn danger" data-act="auto-remove" data-testid="automation-remove-confirm">Remove automation</button><button class="btn" data-act="auto-remove-cancel" data-testid="automation-remove-cancel">Cancel</button></div></div>`
    : '';
  return `<div class="page automation-page" data-testid="automation-page">
    <div class="head"><div><button class="link back-link" data-act="auto-close" data-testid="automation-back">‹ Sync &amp; export</button><h1 data-testid="automation-title">${esc(automationTitle(a))}</h1><p class="small muted" data-testid="automation-sentence">${esc(automationSentence(a))}</p></div></div>
    ${a.blocked.length ? '<div class="warn small">Scheduled exports need Pro.</div>' : ''}
    ${a.failed ? `<div class="warn small" data-testid="automation-failed">${a.failed} failed day${a.failed === 1 ? '' : 's'} to retry.<div class="inline"><button class="btn" data-act="auto-retry" data-testid="automation-retry">Retry now</button></div></div>` : ''}
    <div class="grid top">
      <section class="card control-card" data-testid="automation-summary">
        <div class="card-head"><h2>Automation</h2><span class="inline"><button class="btn primary" data-act="auto-run" data-testid="automation-run" ${(myself ? a.account : a.folder) ? '' : 'disabled'}>Run now</button><button class="btn" data-act="auto-pause" data-testid="automation-pause">${on ? 'Pause' : 'Resume'}</button></span></div>
        <div class="field-row"><span class="label"><span>Name</span><span class="small muted">Empty: named after its schedule and ${myself ? 'destination' : 'folder'}.</span></span><input type="text" value="${esc(a.name)}" placeholder="${esc(`${cadenceWord(a)} to ${folderShort(a)}`)}" data-change="auto-name" aria-label="Name" maxlength="60" data-testid="automation-name" /></div>
        <div class="field-row"><span class="label"><span>Run automatically</span><span class="small muted" data-testid="automation-next">${status}</span></span>${sw('Run automatically', on, 'sched-toggle', 'data-key="enabled" data-testid="automation-enabled"')}</div>
        <div class="field-row"><span class="label"><span>Sends to</span></span><span class="seg" role="radiogroup" aria-label="Destination"><button role="radio" aria-checked="${!myself}" data-act="auto-dest" data-kind="folder" data-testid="automation-dest-folder">A folder</button><button role="radio" aria-checked="${myself}" data-act="auto-dest" data-kind="myselfmd" data-testid="automation-dest-myselfmd" ${ui.state.entitlement.pro ? '' : 'title="Needs Pro"'}>myself.md</button></span></div>
        ${myself ? myselfOptions(a) : exportOptions(a, a.id)}
        <div class="field-row"><span class="label"><span>Remove automation</span><span class="small muted">${myself ? 'Days it sent stay in your myself.md account.' : 'Files it wrote stay where they are.'}</span></span><button class="btn danger" data-act="auto-ask-remove" data-testid="automation-remove">Remove</button></div>
        ${confirm}
      </section>
      <section class="card control-card" data-testid="automation-schedule">
        <div class="card-head"><h2>Schedule</h2></div>
        ${scheduleOptions(a)}
      </section>
    </div>
    <section class="card control-card" data-testid="automation-runs">
      <div class="card-head"><h2>Recent runs</h2><span class="small muted">${runs.length ? '' : 'None yet'}</span></div>
      ${runs
        .map(
          (/** @type {Json} */ r, /** @type {number} */ i) =>
            `<div class="mini-row" data-testid="automation-run-${i}"><span class="label"><span>${esc(shortDay(r.date))} · ${r.ok ? (myself ? 'sent' : 'written') : 'failed'}</span><span class="small muted">${esc(r.message)} · ${esc(reasonLabel(r.reason))} · ${esc(ago(r.at))}</span></span><span class="inline">${r.ok ? '' : myselfFix(r.fix, `automation-fix-${i}`)}<span class="badge ${r.ok ? 'ok' : 'stale'}">${r.ok ? 'Done' : 'Failed'}</span></span></div>`,
        )
        .join('')}
    </section>
  </div>`;
}

function exportCard() {
  const s = ui.state;
  const ex = s.export;
  /** @type {Json[]} */
  const autos = ex.automations;
  const blocked = ex.blockedManual.length
    ? `<div class="warn small">Needs Pro: ${esc(ex.blockedManual.join(', '))}.</div>`
    : '';
  const ok = ex.history.filter((/** @type {Json} */ r) => r.ok).length;
  const last = ex.history[0];
  /** @type {Map<string,Json>} */
  const lastRuns = new Map();
  for (const r of ex.history)
    if (r.automationId && !lastRuns.has(r.automationId)) lastRuns.set(r.automationId, r);
  const rows = autos
    .map((/** @type {Json} */ a, /** @type {number} */ i) => {
      const r = lastRuns.get(a.id);
      const status = !a.schedule.enabled
        ? 'Paused'
        : r
          ? `Last ${shortDay(r.date)} · ${r.ok ? 'written' : 'failed'}`
          : a.next
            ? `Next ${runTime(a.next)}`
            : '—';
      return `<button class="mini-row automation-row" data-act="auto-open" data-id="${esc(a.id)}" data-testid="automation-${i}"><span class="label"><span>${esc(automationTitle(a))}</span><span class="small muted">${esc(automationLine(a))}</span></span><span class="small ${a.failed ? 'warn-text' : 'muted'}">${esc(a.failed ? `${a.failed} failed` : status)} ›</span></button>`;
    })
    .join('');
  return `<section class="card control-card" data-testid="export-card">
    <div class="card-head"><h2>Daily notes</h2><button class="btn primary" data-act="auto-new" data-testid="automation-new" ${autos.length >= 10 ? 'disabled' : ''}>New automation</button></div>
    ${blocked}
    <div class="export-status">
      <div><span class="small muted">Last export</span><strong>${last ? `${esc(shortDay(last.date))} · ${last.ok ? 'written' : 'failed'}` : 'None yet'}</strong></div>
      <div><span class="small muted">Next</span><strong data-testid="export-next">${ex.runsHere && ex.next ? esc(runTime(ex.next)) : '—'}</strong></div>
      <div><span class="small muted">Written</span><strong class="num">${ok}</strong></div>
    </div>
    ${exportStrip(ex.history)}
    <div class="field-row stack"><span class="label"><span>Automations</span><span class="small muted">${autos.length ? 'Each writes notes on its own schedule, with its own folder and formats.' : 'None yet. An automation writes notes on its own schedule.'}</span></span></div>
    <div class="automation-list" data-testid="automation-list">${rows}</div>
    <div class="field-row"><span class="label"><span>Export once</span><span class="small muted">A one-off export by hand, outside your automations.</span></span><button class="btn" data-act="export-now" data-testid="export-now" ${ex.folder ? '' : 'disabled'}>Export yesterday</button></div>
    ${exportOptions(ex, null)}
    ${disclosure(
      'preview',
      "<span>Preview yesterday's note</span>",
      ui.preview === null
        ? '<p class="muted small">Loading…</p>'
        : ui.preview.length
          ? ui.preview
              .map(
                (/** @type {Json} */ f) =>
                  `<div class="code-file">${esc(ex.subfolder)}/${esc(f.name)}</div><pre class="code">${esc(f.content)}</pre>`,
              )
              .join('')
          : '<p class="muted small">Choose at least one format.</p>',
    )}
  </section>`;
}

/** The section under the charts: where the data comes from, how it syncs, where notes go. */
function syncSection() {
  if (!ui.state) return '';
  return `<section class="sync-export" id="sync" data-testid="sync-export">
    <div class="section-head"><h2 class="section-title">Sync &amp; export</h2><span class="small muted">Each device writes its own files; every app reads them all. Your usage leaves your devices only through your own folder or end-to-end encrypted Cloud.</span></div>
    ${flowDiagram()}
    <div class="grid top">${syncCard()}${exportCard()}</div>
  </section>`;
}

/** A device's name, with its own name under a nickname.
 * @param {Json} info @param {string} label @param {string} nickname */
function deviceName(info, label, nickname) {
  return `<strong>${esc(label ?? info.name)}</strong>${nickname ? `<div class="small muted">${esc(info.name)}</div>` : ''}`;
}

/** Row buttons: rename, archive or restore, delete files. @param {string} id @param {string} label
 * @param {'active'|'archived'} state @param {boolean} files whether there are day files to delete */
function deviceActions(id, label, state, files) {
  const at = `data-id="${esc(id)}"`;
  return `<span class="device-actions">
    <button class="btn" data-act="device-rename" ${at} data-testid="device-rename-${esc(id)}" aria-label="Rename ${esc(label)}">Rename</button>
    ${
      state === 'active'
        ? `<button class="btn" data-act="device-archive" ${at} data-testid="device-archive-${esc(id)}" aria-label="Archive ${esc(label)}">Archive</button>`
        : `<button class="btn" data-act="device-restore" ${at} data-testid="device-restore-${esc(id)}" aria-label="Restore ${esc(label)}">Restore</button>`
    }
    ${
      files || state === 'archived'
        ? `<button class="btn danger" data-act="device-ask-delete" ${at} data-type="${state === 'archived' ? 'delete' : 'deleteFiles'}" data-testid="device-delete-${esc(id)}" aria-label="Delete files of ${esc(label)}">${state === 'archived' ? 'Delete' : 'Delete files'}</button>`
        : ''
    }
  </span>`;
}

/** The rename form or the delete confirmation under a device's row, when open.
 * @param {string} id @param {string} label @param {string} nickname */
function deviceExtra(id, label, nickname) {
  if (ui.deviceEdit === id)
    return `<div class="device-extra"><form class="rename" data-form="device-rename" data-id="${esc(id)}"><input type="text" name="name" value="${esc(nickname)}" placeholder="Nickname for ${esc(label)}" aria-label="Nickname for ${esc(label)}" maxlength="60" data-testid="device-nickname" /><button class="btn primary" type="submit" data-testid="device-nickname-save">Save</button><button class="btn" type="button" data-act="device-cancel">Cancel</button></form><div class="small muted">Leave empty to use the device's own name.</div></div>`;
  if (ui.deviceConfirm?.id === id) {
    const both = ui.deviceConfirm.type === 'delete';
    return `<div class="device-extra"><div class="warn small">${
      both
        ? `Delete the files of ${esc(label)} and remove it? Its day files through today are deleted from the sync folder for every device. This can't be undone.`
        : `Delete the files of ${esc(label)}? Its day files through today are deleted from the sync folder for every device; it stays in your list. If it's still in use, it syncs again from tomorrow. This can't be undone.`
    }<div style="display:flex;gap:6px;margin-top:8px"><button class="btn danger" data-act="device-delete" data-id="${esc(id)}" data-type="${ui.deviceConfirm.type}" data-testid="device-delete-confirm">Delete</button>${
      both
        ? ''
        : `<button class="btn" data-act="device-delete" data-id="${esc(id)}" data-type="delete" data-testid="device-delete-both">Delete files and device</button>`
    }<button class="btn" data-act="device-cancel">Cancel</button></div></div></div>`;
  }
  return '';
}

// ---------- First-run setup and unlock ----------

const setupSteps = 6;
const check =
  '<svg class="setup-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

/** Which screen the window shows: setup (steps 1–5), the unlock screen, or the app. Setup is
 * shown once; after it, everything stays behind the unlock screen until Pro.
 * @param {Json} s @returns {'setup'|'unlock'|'app'} */
function screen(s) {
  if (!s) return 'app';
  if (!s.onboarded && !ui.setup.active) Object.assign(ui.setup, { active: true, step: 1 });
  if (ui.setup.active && ui.setup.step < setupSteps) return 'setup';
  if (!s.entitlement.pro) return 'unlock';
  ui.setup.active = false;
  return 'app';
}

/** Progress dots: done, current (wide), to come. @param {number} step */
const setupDots = (step) =>
  `<div class="setup-dots" aria-hidden="true">${Array.from(
    { length: setupSteps },
    (_, i) => `<span class="${i + 1 < step ? 'done' : i + 1 === step ? 'now' : ''}"></span>`,
  ).join('')}</div>`;

/** @param {number} step @param {string} [extra] Buttons before Continue. @param {string} [next] */
const setupFooter = (step, extra = '', next = 'Continue') =>
  `<footer class="setup-foot" aria-label="Step ${step} of ${setupSteps}">
    <button class="btn quiet" data-act="setup-back" data-testid="setup-back">Back</button>
    ${setupDots(step)}
    ${extra}<button class="btn accent" data-act="${step === 5 ? 'setup-finish' : 'setup-next'}" data-testid="setup-continue">${next}</button>
  </footer>`;

/** @param {number} step @param {string} title @param {string} lead */
const setupIntro = (step, title, lead) =>
  `<span class="setup-step">Step ${step} of ${setupSteps}</span><h1>${title}</h1><p class="setup-lead">${lead}</p>`;

function setupWelcome() {
  const s = ui.state;
  const points = [
    'No permission prompts. It only asks macOS which app is in front.',
    'Never window titles, never the lock screen, never idle time.',
    'Stays on this Mac unless you choose a sync folder or Cloud.',
  ];
  const sample = [12, 30, 54, 44, 20, 62, 36, 8];
  const phone = [3, 5];
  return `<div class="setup-body middle" data-testid="setup-welcome">
    <div class="setup-col">
      <div class="setup-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <h1 class="setup-hero">Your Mac's screen time, next to your phone's</h1>
      <p class="setup-lead big">screentime.md counts the app in front, minute by minute, and writes it down with the rest of your devices.</p>
      <ul class="setup-points">${points.map((p) => `<li>${check}<span>${p}</span></li>`).join('')}</ul>
      <div class="setup-actions">
        <button class="btn accent big" data-act="setup-next" data-testid="setup-start">Get started</button>
        <button class="btn link-btn" data-act="setup-restore" data-testid="setup-restore" ${s.purchases.available ? '' : 'disabled'}>I already have Pro: restore</button>
      </div>
    </div>
    <div class="setup-side" aria-hidden="true">
      <div class="card setup-sample"><div class="setup-sample-top"><span class="dot"></span><span>In front now</span><span class="badge sample">Sample</span></div>
        <div class="setup-sample-app"><strong>Xcode</strong><span class="num">12m</span></div></div>
      <div class="card setup-sample"><span class="setup-sample-label">Today, all devices</span>
        <div class="setup-bars">${sample.map((h, i) => `<i class="${i === 0 || i === 7 ? 'off' : phone.includes(i) ? 'phone' : ''}" style="height:${h}px"></i>`).join('')}</div>
        <div class="legend"><span><i class="s0"></i>This Mac</span><span><i class="s1"></i>iPhone</span></div></div>
    </div>
  </div>`;
}

function setupTracking() {
  const t = ui.state.tracking;
  const recent = ui.recent.filter(
    (/** @type {Json} */ a) =>
      a.identifier !== 'excluded' &&
      !t.excludedApps.some((/** @type {Json} */ x) => x.identifier === a.identifier),
  );
  return `<div class="setup-body" data-testid="setup-tracking">
    <div class="setup-col narrow">${setupIntro(2, 'What counts as screen time?', 'The defaults suit most people.')}</div>
    <section class="card flush setup-card">
      <div class="row"><span class="label"><span>Stop counting when idle</span><span class="small">No keyboard or mouse for this long ends the session.</span></span>
        <span class="seg" role="radiogroup" aria-label="Idle cut-off">${[1, 2, 5, 10]
          .map(
            (m) =>
              `<button role="radio" aria-checked="${t.idleMinutes === m}" data-act="setup-idle" data-n="${m}" data-testid="setup-idle-${m}">${m} min</button>`,
          )
          .join('')}</span></div>
      <div class="row"><span class="label"><span>Count video and music while idle</span><span class="small">A film in front counts even when you are not touching anything.</span></span>${sw('Count video and music while idle', t.countMedia, 'count-media', 'data-testid="setup-media"')}</div>
      <div class="row"><span class="label"><span>Start at login</span><span class="small">So the day is counted from the moment you sit down.</span>${loginApproval(t)}</span>${sw('Start at login', t.startAtLogin, 'login', 'data-testid="setup-login"')}</div>
      <div class="row"><span class="label"><span>Never count these apps</span><span class="small">Their time is left out completely.</span></span>
        <select data-change="exclude-app" aria-label="Add app" data-testid="setup-exclude-app"><option value="">Add app…</option>${recent.map((/** @type {Json} */ a) => `<option value="${esc(a.identifier)}">${esc(a.name)}</option>`).join('')}</select></div>
      ${
        t.excludedApps.length
          ? `<div class="row flat"><span class="chips">${t.excludedApps
              .map(
                (/** @type {Json} */ a) =>
                  `<button class="pill removable" data-act="include-app" data-id="${esc(a.identifier)}" aria-label="Count ${esc(a.name)} again" data-testid="setup-excluded">${esc(a.name)} <span aria-hidden="true">×</span></button>`,
              )
              .join('')}</span></div>`
          : ''
      }
    </section>
  </div>
  ${setupFooter(2)}`;
}

function setupDevices() {
  const s = ui.state;
  const c = s.sync.cloud;
  const folder = s.sync.folder;
  ui.setup.kind ??= c.on ? 'cloud' : 'folder';
  const kinds = [
    ['folder', 'iCloud Drive folder', 'Files move only through your folder. No server.'],
    ['cloud', 'screentime.md Cloud', 'No folder. Pair with a code from your iPhone.'],
    ['solo', 'Only this Mac', 'Skip for now and add devices later.'],
  ];
  const where = folder
    ? s.sync.icloud
      ? `iCloud Drive › ${esc(folder.path.split('/').pop())}`
      : esc(folder.path)
    : '';
  const panel =
    ui.setup.kind === 'folder'
      ? folder && !c.on
        ? `<span class="label"><span data-testid="setup-folder-path">${where}</span><span class="small">This Mac writes its days here. Choose the same folder on your iPhone.</span></span>
           <span class="badge ok" data-testid="setup-folder-on">Connected</span><button class="btn" data-act="sync-folder">Change…</button>`
        : `<span class="label"><span>iCloud Drive › screentime.md sync</span><span class="small">The same folder your iPhone picked. If it already exists, it is used as it is.</span></span>
           <button class="btn" data-act="sync-folder" data-testid="setup-other-folder">Other folder…</button><button class="btn accent" data-act="icloud-folder" data-testid="setup-use-icloud">Use iCloud Drive</button>`
      : ui.setup.kind === 'cloud'
        ? c.on
          ? `<span class="label"><span>screentime.md Cloud is on</span><span class="small">End-to-end encrypted. Your iPhone's days arrive here.</span></span><span class="badge ok" data-testid="setup-cloud-on">Joined</span>`
          : !c.pro
            ? `<span class="label"><span>screentime.md Cloud is part of Pro</span><span class="small">Subscribed on your iPhone? Restore here, then type the code. Or unlock in the last step and join from Sync &amp; export.</span></span>
               <button class="btn accent" data-act="setup-restore-here" data-testid="setup-cloud-restore" ${s.purchases.available ? '' : 'disabled'}>Restore purchase</button>`
            : `<span class="label"><span>Enter the code from your iPhone</span><span class="small">On your iPhone: Sync › screentime.md Cloud › Add a device. Valid for 15 minutes. End-to-end encrypted.</span></span>
               <form data-form="cloud-join" class="setup-join"><label><span class="small muted">Pairing code</span><input type="text" name="code" class="mono" placeholder="XXXX-XXXX-XXXX-XXXX" aria-label="Pairing code" maxlength="100" autocomplete="off" spellcheck="false" data-testid="setup-cloud-code" /></label><button class="btn accent" type="submit" data-testid="setup-cloud-join">Join</button></form>`
        : `<span class="label"><span>Only this Mac</span><span class="small">Overview shows this Mac alone. Add your iPhone any time under Sync &amp; export.</span></span>`;
  return `<div class="setup-body column" data-testid="setup-devices">
    <div class="setup-col wide">${setupIntro(3, 'Join your iPhone', 'Use the same way your iPhone uses, and both apps show every device. Each device writes only its own days, so nothing is ever added twice.')}</div>
    <div class="setup-kinds" role="radiogroup" aria-label="How devices meet">${kinds
      .map(
        ([k, title, hint]) =>
          `<button class="radio tall" role="radio" aria-checked="${ui.setup.kind === k}" data-act="setup-kind" data-kind="${k}" data-testid="setup-kind-${k}"><span class="radio-top"><span class="ring"></span><span class="title">${title}</span></span><span class="small">${hint}</span></button>`,
      )
      .join('')}</div>
    <div class="card setup-panel" data-testid="setup-panel" data-kind="${ui.setup.kind}">${panel}</div>
    ${folder && s.sync.health.state !== 'ok' && s.sync.health.state !== 'none' && ui.setup.kind === 'folder' && !c.on ? `<div class="warn small">${esc(s.sync.health.message)}</div>` : ''}
  </div>
  ${setupFooter(3)}`;
}

/** Browser names as the bridge stores them. @param {string} b */
const browserName = (b) =>
  ({ chrome: 'Chrome', edge: 'Edge', brave: 'Brave', firefox: 'Firefox', safari: 'Safari' })[b] ??
  b[0]?.toUpperCase() + b.slice(1);

function setupBrowser() {
  const s = ui.state;
  const get = [
    ['chrome', 'Chrome, Edge, Brave', 'Chrome Web Store', ''],
    ['firefox', 'Firefox', 'Firefox Add-ons', ''],
    ['safari', 'Safari', 'Open Safari Settings', 'Then Settings › Extensions › screentime.md.'],
  ];
  const live = ui.pairing && ui.pairing.expiresAt > Date.now();
  const code = live
    ? `<span class="setup-code mono" data-testid="setup-pair-code">${esc(ui.pairing?.code.slice(0, 3))} ${esc(ui.pairing?.code.slice(3))}</span>
       <span class="small muted center">Valid for 5 minutes · <button class="link" data-act="setup-new-code" data-testid="setup-new-code">New code</button></span>`
    : `<span class="small muted center">${ui.setup.pairStarted && !s.browsers.length ? 'That code expired.' : ''} <button class="link" data-act="setup-new-code" data-testid="setup-new-code">${s.browsers.length ? 'Code for another browser' : 'Show a code'}</button></span>`;
  return `<div class="setup-body" data-testid="setup-browser">
    <div class="setup-col">${setupIntro(4, 'Add website time', 'Without the extension, all your browser time counts as just “Chrome”. With it, you see which sites. Domain only, never full addresses, never private windows.')}
      <div class="setup-links">${get
        .map(
          ([k, name, label, hint]) =>
            `<div class="setup-link"><span class="label"><span>${name}</span>${hint ? `<span class="small">${hint}</span>` : ''}</span><button class="link" data-act="get-extension" data-browser="${k}" data-testid="setup-get-${k}">${label}</button></div>`,
        )
        .join('')}</div>
    </div>
    <div class="card setup-pair" data-testid="setup-pair">
      <span class="small strong">Then type this code in the extension</span>
      ${code}
      <div class="setup-linked">${s.browsers
        .map(
          (/** @type {Json} */ b) =>
            `<div data-testid="setup-linked-browser" data-browser="${esc(b.browser)}">${check}<span>${esc(b.name || browserName(b.browser))}</span><span class="ok-text">Linked</span></div>`,
        )
        .join(
          '',
        )}<div class="waiting"><span class="dot off"></span><span>${s.browsers.length ? 'Waiting for another browser…' : 'Waiting for a browser…'}</span></div></div>
      ${s.bridge.error ? `<div class="warn small">${esc(s.bridge.error)}</div>` : ''}
    </div>
  </div>
  ${setupFooter(4, `<button class="btn quiet accent-text" data-act="setup-next" data-testid="setup-skip">Skip</button>`)}`;
}

/** Whether another device (a phone) is in the sync folder, so it most likely writes the notes. */
const phoneInFolder = () =>
  ui.devices.some((/** @type {Json} */ d) => !d.own && d.info.kind === 'phone') ||
  ui.viewOnly.length > 0;

function setupNotes() {
  const s = ui.state;
  const ex = s.export;
  const synced = s.sync.cloud.on || !!s.sync.folder;
  const found = synced && phoneInFolder();
  ui.setup.writer ??= found ? 'phone' : 'mac';
  const time = `${String(Math.floor(ex.schedule.minuteOfDay / 60)).padStart(2, '0')}:${String(ex.schedule.minuteOfDay % 60).padStart(2, '0')}`;
  const options = [
    [
      'phone',
      'My iPhone',
      found ? 'Found in your sync folder' : '',
      synced
        ? 'It already writes a note every morning. Keep it that way.'
        : 'Join your iPhone first (step 3), so its notes can include this Mac.',
    ],
    [
      'mac',
      'This Mac',
      '',
      'Write the notes here instead, for example into a vault that lives on this Mac.',
    ],
  ];
  const detail =
    ui.setup.writer === 'mac'
      ? `<section class="card flush setup-card" data-testid="setup-mac-notes">
          <div class="row"><span class="label"><span class="small muted">Folder</span><span class="mono" data-testid="setup-notes-folder">${ex.folder ? esc(ex.folder.path) : 'Not chosen yet'}</span></span><button class="btn" data-act="export-folder" data-testid="setup-notes-choose">Choose…</button></div>
          <div class="row"><span class="label"><span class="small muted">Every morning at</span><input type="time" value="${time}" data-change="time" aria-label="Time" data-testid="setup-notes-time" /></span><span class="small">Markdown · one note for all devices</span></div>
          ${ex.folder ? '' : '<div class="row"><span class="small muted">Without a folder, no notes are written. Choose one here or later under Sync &amp; export.</span></div>'}
        </section>`
      : `<div class="note small setup-info" data-testid="setup-phone-notes">Your iPhone keeps writing its notes. This Mac's time shows up in them through ${s.sync.cloud.on ? 'screentime.md Cloud' : 'your sync folder'}.</div>`;
  return `<div class="setup-body" data-testid="setup-notes">
    <div class="setup-col narrow">${setupIntro(5, 'Who writes the daily note?', "One device writes each morning's note, with every device in it. Two writers would make two copies of the same day.")}</div>
    <div class="setup-col">
      <div role="radiogroup" aria-label="Note writer" class="setup-writers">${options
        .map(
          ([k, title, badge, hint]) =>
            `<button class="radio" role="radio" aria-checked="${ui.setup.writer === k}" data-act="setup-writer" data-writer="${k}" data-testid="setup-writer-${k}" ${k === 'phone' && !synced ? 'disabled' : ''}><span class="ring"></span><span class="label"><span>${title}${badge ? ` <span class="badge ok">${badge}</span>` : ''}</span><span class="small">${hint}</span></span></button>`,
        )
        .join('')}</div>
      ${detail}
    </div>
  </div>
  ${setupFooter(5)}`;
}

/** Under "Start at login": macOS waits for the user's OK in System Settings.
 * @param {Json} t tracking state */
function loginApproval(t) {
  return t.startAtLogin && t.loginItem === 'requires-approval'
    ? '<span class="small" style="color:var(--warn-ink)" data-testid="login-approval">macOS needs your OK: turn screentime.md on in System Settings › General › Login Items.</span>'
    : '';
}

/** "7 days", "1 month": a free trial's length from the App Store (core/plans.js TrialLength).
 * @param {{count:number,unit:string}} t */
const trialSpan = (t) => `${t.count} ${t.unit}${t.count === 1 ? '' : 's'}`;

/** Prices from the App Store, and whether buying is possible yet: never before every price has
 * loaded, so no button offers a purchase without saying what it costs.
 * @param {Json} p the purchases view (main/purchases.js `view`) */
function storePlans(p) {
  const price = (/** @type {string} */ plan) =>
    /** @type {string} */ (p.products[p.ids[plan]]?.price ?? '');
  const trial = (/** @type {string} */ plan) =>
    /** @type {{count:number,unit:string}|null} */ (p.products[p.ids[plan]]?.trial ?? null);
  const ready = !!p.available && !!p.loaded;
  /** While prices load, or a Retry when they failed. @param {string} testid */
  const status = (testid) =>
    !p.available || p.loaded
      ? ''
      : p.loading
        ? `<p class="small muted" data-testid="${testid}-loading">Loading prices from the App Store…</p>`
        : `<div class="warn small" data-testid="${testid}-prices-failed">Prices didn't load, so buying is off for now.${p.error ? ` ${esc(p.error)}` : ''} <button class="link" data-act="load-products" data-testid="${testid}-retry">Retry</button></div>`;
  return { price, trial, ready, status };
}

/** Step 6, and the gate after setup: the app stays behind this until Pro. Restore comes first,
 * since most people arrive from the iPhone (Universal Purchase: the same products). */
function unlockPage() {
  const s = ui.state;
  const p = s.purchases;
  const { price, trial, ready, status: priceStatus } = storePlans(p);
  const yearly = price('yearly');
  const yearlyTrial = trial('yearly');
  const lifetime = price('lifetime');
  const off = p.available ? '' : 'disabled';
  const buyOff = ready ? '' : 'disabled';
  const points = [
    'Same Apple ID, no second purchase',
    'Browser extension included',
    'Usage never leaves your devices unless you turn on Cloud',
  ];
  return `<div class="setup-body middle" data-testid="unlock">
    <div class="setup-col unlock-copy">
      <span class="setup-step">screentime.md Pro</span>
      <h1>One subscription, your iPhone and this Mac</h1>
      <p class="setup-lead big">This Mac tracks the app in front and joins your phone in Today, Trends and your daily notes. Subscribed on your iPhone already? Restore and you're in.</p>
      <ul class="setup-points">${points.map((x) => `<li>${check}<span>${x}</span></li>`).join('')}</ul>
      <p class="small muted" data-testid="unlock-tracking">Tracking keeps running ${s.tracking.menuBar ? 'in the menu bar' : 'with screentime.md in the Dock'}, so no time is lost while you decide.</p>
    </div>
    <div class="card unlock-card">
      <button class="btn accent big" data-act="restore" data-testid="unlock-restore" ${off}>Restore purchase</button>
      <div class="unlock-or"><span></span><span class="small muted">or start here</span><span></span></div>
      <button class="plan primary" data-act="buy" data-plan="yearly" data-testid="unlock-yearly" ${buyOff}><span>${yearlyTrial ? `Yearly · ${trialSpan(yearlyTrial)} free` : 'Yearly'}</span><span class="plan-price" data-testid="unlock-yearly-price">${yearly ? `${yearlyTrial ? 'then ' : ''}${esc(yearly)} a year` : p.loading ? 'Loading price…' : 'Price not loaded'}</span></button>
      <button class="plan" data-act="buy" data-plan="lifetime" data-testid="unlock-lifetime" ${buyOff}><span>Lifetime</span><span class="plan-price">${lifetime ? `${esc(lifetime)} once` : p.loading ? 'Loading price…' : 'Price not loaded'}</span></button>
      ${p.available ? '' : '<p class="small muted center" data-testid="unlock-unavailable">Purchases work in the Mac App Store version of screentime.md.</p>'}
      ${priceStatus('unlock')}
      ${p.error && (p.loaded || !p.available) ? `<div class="warn small" data-testid="unlock-error">${esc(p.error)}</div>` : ''}
      <p class="tiny center">Renews automatically; cancel anytime in App Store › Account › Subscriptions.</p>
      <div class="unlock-legal"><button class="link" data-act="legal" data-which="terms" data-testid="unlock-terms">Terms</button><button class="link" data-act="legal" data-which="privacy" data-testid="unlock-privacy">Privacy</button></div>
    </div>
  </div>
  ${ui.setup.active ? `<footer class="setup-foot" aria-label="Step ${setupSteps} of ${setupSteps}"><button class="btn quiet" data-act="setup-back" data-testid="setup-back">Back</button>${setupDots(setupSteps)}<span class="setup-foot-pad"></span></footer>` : ''}`;
}

/** @param {'setup'|'unlock'} mode */
function setupScreen(mode) {
  const steps = /** @type {Record<number,()=>string>} */ ({
    1: setupWelcome,
    2: setupTracking,
    3: setupDevices,
    4: setupBrowser,
    5: setupNotes,
  });
  const body = mode === 'unlock' ? unlockPage() : (steps[ui.setup.step] ?? setupWelcome)();
  const restoring =
    mode === 'setup' && ui.setup.restoring && !ui.state.entitlement.pro
      ? '<div class="note small setup-banner" data-testid="setup-restoring">Checking the App Store for your purchase. Finish setting up meanwhile.</div>'
      : mode === 'setup' && ui.setup.restoring
        ? '<div class="note small setup-banner" data-testid="setup-restored">Pro is active on this Mac.</div>'
        : '';
  return `<div class="setup" data-testid="${mode === 'unlock' ? 'unlock-screen' : 'setup'}" data-step="${mode === 'unlock' ? setupSteps : ui.setup.step}">${restoring}${body}${mode === 'setup' && ui.setup.step === 1 ? `<footer class="setup-foot only-dots">${setupDots(1)}</footer>` : ''}</div>`;
}

/** Data the current setup step shows. */
async function loadSetup() {
  const step = ui.setup.active ? ui.setup.step : setupSteps;
  if (step === 2) ui.recent = await api.recentApps();
  if (step === 4 && !ui.setup.pairStarted) {
    ui.setup.pairStarted = true;
    ui.pairing = await api.pair();
  }
  if (step === 5) await loadDevices();
}

/** @param {number} step */
function goStep(step) {
  ui.setup.step = Math.max(1, Math.min(setupSteps, step));
  main.scrollTop = 0;
  void refresh();
}

/** Step 5's Continue: save who writes notes, mark setup done, then unlock (or the app). */
async function finishSetup() {
  const s = ui.state;
  const mac = ui.setup.writer === 'mac';
  await api.act({ type: 'runsHere', on: mac });
  if (mac && s.export.folder && !s.export.schedule.enabled)
    await api.act({ type: 'schedule', patch: { enabled: true } });
  await api.act({ type: 'onboarded', on: true });
  goStep(setupSteps);
}

// ---------- Rendering and events ----------

function focusRename() {
  const input = main.querySelector('[data-form="rename"] input, [data-form="device-rename"] input');
  if (input instanceof HTMLInputElement) input.focus();
}

/** The managed device list: devices with files (this Mac first), view-only phones, the archive. */
async function loadDevices() {
  const list = await api.deviceList();
  ui.devices = list.devices.filter((/** @type {Json} */ d) => !d.about);
  ui.viewOnly = list.devices
    .filter((/** @type {Json} */ d) => d.about)
    .map((/** @type {Json} */ d) => ({ ...d.about, label: d.label, nickname: d.nickname }));
  ui.archived = list.archived;
}

async function load() {
  const state = await api.state();
  if (screen(state) !== 'app') {
    ui.state = state;
    return loadSetup();
  }
  // Folder reads first: they update what the state reports (downloads, problems).
  await loadDevices();
  if (ui.span === 1) ui.overview = await api.overview(ui.date);
  else ui.period = await api.period(ui.date, ui.span, ui.filter);
  ui.state = await api.state();
  if (ui.open.has('preview')) ui.preview = await api.preview();
}

/** Key for a text field inside a `data-form` form, so it can be found again after a redraw. */
function fieldKey(/** @type {HTMLInputElement} */ input) {
  const form = input.closest('form[data-form]');
  if (!(form instanceof HTMLElement) || !input.name) return null;
  return `${form.dataset.form}|${form.dataset.id ?? ''}|${input.name}`;
}

/** Remember what was typed into forms (join code, rename) and return a function that puts it
 * back, with focus and caret, after `main.innerHTML` is replaced. */
function saveFormFields() {
  const active = document.activeElement;
  /** @type {Map<string, {value: string, focus: boolean, start: number|null, end: number|null}>} */
  const saved = new Map();
  for (const input of main.querySelectorAll('form[data-form] input[type="text"]')) {
    if (!(input instanceof HTMLInputElement)) continue;
    const key = fieldKey(input);
    if (key && (input.value !== input.defaultValue || input === active))
      saved.set(key, {
        value: input.value,
        focus: input === active,
        start: input.selectionStart,
        end: input.selectionEnd,
      });
  }
  return () => {
    if (!saved.size) return;
    for (const input of main.querySelectorAll('form[data-form] input[type="text"]')) {
      if (!(input instanceof HTMLInputElement)) continue;
      const key = fieldKey(input);
      const was = key && saved.get(key);
      if (!was) continue;
      input.value = was.value;
      if (was.focus && !(document.activeElement instanceof HTMLInputElement)) {
        input.focus();
        if (was.start !== null && was.end !== null) input.setSelectionRange(was.start, was.end);
      }
    }
  };
}

function render() {
  if (!ui.state) return;
  const restoreFields = saveFormFields();
  const keep =
    document.activeElement instanceof HTMLInputElement
      ? document.activeElement.dataset.change
      : null;
  const mode = screen(ui.state);
  // Setup and the unlock screen fill the window: no top bar, nothing behind them.
  document.body.dataset.screen = mode;
  if (mode !== 'app') {
    main.innerHTML = setupScreen(mode);
    restoreFields();
    if (keep)
      /** @type {HTMLElement|null} */ (main.querySelector(`[data-change="${keep}"]`))?.focus();
    return;
  }
  main.innerHTML = ui.auto ? automationPage() : ui.span > 1 ? periodPage() : overviewPage();
  restoreFields();
  placeBars();
  void fillIcons();
  const s = ui.state;
  const hub = hubState(s);
  const method = syncMethod(s);
  syncEl.dataset.state = hub;
  syncEl.innerHTML = `<span class="dot ${hub === 'ok' ? '' : hub}"></span><strong>${
    method === 'none'
      ? 'This Mac only'
      : hub === 'warn'
        ? method === 'cloud'
          ? 'Cloud sync problem'
          : 'Sync folder problem'
        : 'Syncing'
  }</strong><span class="muted">${
    method === 'cloud'
      ? 'screentime.md Cloud'
      : method === 'none'
        ? 'Set up sync'
        : s.sync.downloading
          ? `${s.sync.downloading} downloading`
          : esc(baseName(s.sync.folder.path))
  }</span>`;
  if (keep)
    /** @type {HTMLElement|null} */ (main.querySelector(`[data-change="${keep}"]`))?.focus();
}

/** Fetch the icons this page shows that aren't known yet, then put them in place without a
 * redraw. Apps the helper can't find keep their letter. */
async function fillIcons() {
  const wanted = [
    ...new Set(
      [...main.querySelectorAll('[data-icon]')].map((el) => el.getAttribute('data-icon') ?? ''),
    ),
  ].filter((id) => id && !ui.icons.has(id));
  if (wanted.length) {
    const found = /** @type {Record<string,string|null>} */ (
      await api.icons(wanted).catch(() => ({}))
    );
    for (const id of wanted) ui.icons.set(id, found[id] ?? null);
  }
  for (const el of main.querySelectorAll('[data-icon]')) {
    const src = ui.icons.get(el.getAttribute('data-icon') ?? '');
    if (!src || el.querySelector('img')) continue;
    const img = document.createElement('img');
    img.alt = '';
    img.src = src;
    el.replaceChildren(img);
  }
}

async function refresh() {
  try {
    await load();
    render();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Something went wrong.');
  }
}

/** @param {Promise<unknown>} work @param {string} [ok] */
async function run(work, ok) {
  try {
    await work;
    if (ok) toast(ok);
  } catch (error) {
    toast(
      String(error instanceof Error ? error.message : error).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        '',
      ),
    );
  }
  await refresh();
}

/** @param {Record<string,unknown>} action @param {string} [ok] */
const act = (action, ok) => run(api.act(action), ok);

/** The automation whose page is open, or null for Export once (and setup's first automation). */
const scopeId = () => ui.auto?.id ?? null;
/** What the export controls on screen change: the open automation, or Export once. */
const job = () => openAutomation() ?? ui.state.export;
/** Open an automation's page. @param {string|null} id */
function openPage(id) {
  if (!id) return;
  ui.auto = { id, confirm: false };
  if (ui.myself.id !== id) ui.myself = { id, status: null, signing: false };
  main.scrollTop = 0;
  void refresh().then(loadMyself);
}

/** Bring the Sync & export section into view. */
function showSync() {
  document.getElementById('sync')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.addEventListener('click', (event) => {
  const el = /** @type {HTMLElement|null} */ (
    /** @type {HTMLElement} */ (event.target).closest('[data-act]')
  );
  if (!el || el.hasAttribute('disabled')) return;
  const d = el.dataset;
  const s = ui.state;
  switch (d.act) {
    case 'goto-sync':
      return showSync();
    case 'metric':
      ui.metric = d.key === 'running' ? 'running' : 'focused';
      return render();
    case 'filter':
      ui.filter = d.key ?? 'all';
      return ui.span > 1 ? void refresh() : render();
    case 'day':
      ui.date = d.n === '0' ? today() : shift(ui.date, Number(d.n) * ui.span);
      if (ui.date > today()) ui.date = today();
      return void refresh();
    case 'span':
      ui.span = Number(d.n) || 1;
      return void refresh();
    case 'open-day':
      ui.span = 1;
      ui.date = d.date ?? today();
      main.scrollTop = 0;
      return void refresh();
    case 'sync-method': {
      const now = syncMethod(s);
      ui.syncPick = d.method === 'cloud' ? 'cloud' : '';
      if (d.method === 'cloud' || d.method === now) return render();
      return void run(d.method === 'icloud' ? api.chooseICloudFolder() : api.chooseSyncFolder());
    }
    case 'sync-folder':
      return void run(api.chooseSyncFolder());
    case 'icloud-folder':
      return void run(api.chooseICloudFolder());
    case 'check-folder':
      return void run(api.checkSyncFolder());
    case 'cloud-start':
      return void api.cloudStart().then(
        (/** @type {Json} */ r) => {
          ui.cloudRecovery = r.recovery;
          toast('Cloud sync is on.');
          return refresh();
        },
        (/** @type {unknown} */ e) => run(Promise.reject(e)),
      );
    case 'cloud-link':
      return void run(api.cloudLink().then((/** @type {Json} */ l) => void (ui.cloudLink = l)));
    case 'cloud-recovery':
      return void run(
        api.cloudRecovery().then((/** @type {string|null} */ k) => void (ui.cloudRecovery = k)),
      );
    case 'cloud-recovery-hide':
      ui.cloudRecovery = null;
      return render();
    case 'cloud-sync':
      return void run(api.cloudSyncNow());
    case 'cloud-ask-leave':
    case 'cloud-ask-destroy':
    case 'cloud-ask-rotate':
      ui.cloudConfirm =
        d.act === 'cloud-ask-leave'
          ? 'leave'
          : d.act === 'cloud-ask-destroy'
            ? 'destroy'
            : 'rotate';
      return render();
    case 'cloud-rotate':
      ui.cloudConfirm = '';
      ui.cloudLink = null;
      return void api.cloudRotate().then(
        (/** @type {Json} */ r) => {
          ui.cloudRecovery = r.recovery;
          toast('Cloud sync key changed.');
          return refresh();
        },
        (/** @type {unknown} */ e) => run(Promise.reject(e)),
      );
    case 'cloud-cancel':
      ui.cloudConfirm = '';
      return render();
    case 'cloud-leave':
    case 'cloud-destroy': {
      const everything = d.act === 'cloud-destroy';
      ui.cloudConfirm = '';
      ui.cloudLink = null;
      ui.cloudRecovery = null;
      // Stay on the Cloud panel so Start and Join are right there.
      ui.syncPick = 'cloud';
      return void run(
        api.cloudLeave(everything),
        everything ? 'Cloud data deleted.' : 'Cloud sync is off on this Mac.',
      );
    }
    case 'device-rename':
      ui.deviceEdit = d.id ?? null;
      ui.deviceConfirm = null;
      render();
      return focusRename();
    case 'device-cancel':
      ui.deviceEdit = null;
      ui.deviceConfirm = null;
      return render();
    case 'device-ask-delete':
      ui.deviceEdit = null;
      ui.deviceConfirm = {
        id: d.id ?? '',
        type: d.type === 'delete' ? 'delete' : 'deleteFiles',
      };
      return render();
    case 'device-archive':
    case 'device-restore':
    case 'device-delete': {
      const type = d.act === 'device-delete' ? d.type : (d.act ?? '').slice('device-'.length);
      ui.deviceConfirm = null;
      return void run(
        api.deviceAction(d.id, { type, today: today() }),
        type === 'archive'
          ? 'Archived. Its files are kept.'
          : type === 'restore'
            ? 'Restored.'
            : type === 'delete'
              ? 'Files deleted and device removed.'
              : 'Files deleted.',
      );
    }
    case 'rename':
      ui.renaming = d.id ?? null;
      render();
      return focusRename();
    case 'rename-cancel':
      ui.renaming = null;
      return render();
    case 'export-folder':
      return void run(api.chooseExportFolder(scopeId()));
    case 'open-export':
      return void run(api.openExportFolder(scopeId()));
    case 'auto-new': {
      const before = new Set(s.export.automations.map((/** @type {Json} */ a) => a.id));
      return void run(
        api.act({ type: 'automationNew' }).then((/** @type {Json} */ next) => {
          const made = next.export.automations.find((/** @type {Json} */ a) => !before.has(a.id));
          if (made) openPage(made.id);
        }),
      );
    }
    case 'auto-open':
      return openPage(d.id ?? null);
    case 'auto-close':
      ui.auto = null;
      void refresh().then(showSync);
      return;
    case 'auto-run':
      return void run(
        api.runAutomation(ui.auto?.id).then((/** @type {Json[]} */ runs) => {
          const bad = runs.find((r) => !r.ok);
          if (bad) throw new Error(bad.message);
        }),
        'Run finished.',
      );
    case 'auto-dest':
      return void act({ type: 'automationDestination', id: ui.auto?.id, kind: d.kind }).then(() => {
        ui.myself = { id: ui.auto?.id ?? '', status: null, signing: false };
      });
    case 'myself-history':
      return void act({
        type: 'myselfHistory',
        id: ui.auto?.id,
        on: !openAutomation()?.historyFrom,
      });
    case 'myself-connect': {
      const a = openAutomation();
      if (!a) return;
      ui.myself = {
        id: a.id,
        status: ui.myself.id === a.id ? ui.myself.status : null,
        signing: true,
      };
      render();
      return void api
        .myselfConnect({
          id: a.id,
          provider: d.provider || undefined,
          name: automationTitle(a),
          schedule: automationSentence(a),
        })
        .then(
          () => {
            ui.myself.signing = false;
            toast('Connected to myself.md.');
            return refresh().then(loadMyself);
          },
          (/** @type {unknown} */ e) => {
            ui.myself.signing = false;
            const text = String(e instanceof Error ? e.message : e);
            if (/cancelled/i.test(text)) return refresh();
            return run(Promise.reject(e));
          },
        );
    }
    case 'myself-cancel':
      return void api.myselfCancel();
    case 'myself-open':
      return void api.openExternal(d.url);
    case 'auto-retry':
      return void run(api.retryAutomation(ui.auto?.id), 'Retried failed days.');
    case 'auto-pause':
      return void act({
        type: 'schedule',
        id: ui.auto?.id,
        patch: { enabled: !openAutomation()?.schedule.enabled },
      });
    case 'auto-ask-remove':
    case 'auto-remove-cancel':
      if (ui.auto) ui.auto.confirm = d.act === 'auto-ask-remove';
      return render();
    case 'auto-remove': {
      const id = ui.auto?.id;
      ui.auto = null;
      return void run(api.act({ type: 'automationRemove', id }), 'Automation removed.').then(
        showSync,
      );
    }
    case 'duplicates':
      return void act({ type: 'duplicates', mode: d.mode });
    case 'pair':
      return void api.pair().then((/** @type {Json} */ p) => {
        ui.pairing = p;
        render();
      });
    case 'forget-browser':
      return void run(
        api.forgetBrowser(d.id, d.delete === '1'),
        d.delete ? 'Browser unpaired and its data deleted.' : 'Browser unpaired.',
      );
    case 'layout':
      return void act({ type: 'exportLayout', layout: d.layout, id: scopeId() });
    case 'include-device': {
      const ids = ui.devices.map((/** @type {Json} */ x) => x.info.id);
      const current = job().devices ?? ids;
      const next = current.includes(d.id)
        ? current.filter((/** @type {string} */ x) => x !== d.id)
        : [...current, d.id];
      return void act({
        type: 'exportDevices',
        devices: next.length === ids.length ? null : next,
        id: scopeId(),
      });
    }
    case 'format':
      return void act({
        type: 'exportFormat',
        format: d.format,
        on: !job().formats[d.format ?? ''],
        id: scopeId(),
      });
    case 'conflict':
      return void act({ type: 'exportConflict', mode: d.mode, id: scopeId() });
    case 'sched-toggle':
      return void act({
        type: 'schedule',
        id: scopeId() ?? undefined,
        patch: { [d.key ?? '']: !(openAutomation() ?? s.export).schedule[d.key ?? ''] },
      });
    case 'sched':
      return void act({
        type: 'schedule',
        id: scopeId() ?? undefined,
        patch: { [d.key ?? '']: d.value },
      });
    case 'runs-here':
      return void act({ type: 'runsHere', on: !s.export.runsHere });
    case 'export-now':
      return void run(
        api.exportNow().then((/** @type {Json[]} */ runs) => {
          const r = runs[0];
          if (r && !r.ok) throw new Error(r.message);
        }),
        'Exported yesterday.',
      );
    case 'count-media':
      return void act({ type: 'countMedia', on: !s.tracking.countMedia });
    case 'login':
      return void act({ type: 'startAtLogin', on: !s.tracking.startAtLogin });
    case 'menu-bar':
      return void act({ type: 'menuBar', on: !s.tracking.menuBar });
    case 'include-app':
      return void act({ type: 'includeApp', identifier: d.id });
    case 'buy':
      return void run(api.buy(d.plan));
    case 'restore':
      return void run(api.restore(), 'Checking the App Store…');
    case 'load-products':
      return void run(api.loadProducts());
    case 'setup-next':
      return goStep(ui.setup.step + 1);
    case 'setup-back':
      return goStep(ui.setup.step - 1);
    case 'setup-restore':
      return void api.restore().then(
        () => {
          ui.setup.restoring = true;
          toast('Checking the App Store…');
          goStep(2);
        },
        (/** @type {unknown} */ e) => run(Promise.reject(e)),
      );
    case 'setup-restore-here':
      ui.setup.restoring = true;
      return void run(api.restore(), 'Checking the App Store…');
    case 'setup-idle':
      return void act({ type: 'idle', minutes: Number(d.n) });
    case 'setup-kind':
      ui.setup.kind = /** @type {Setup['kind']} */ (d.kind ?? 'folder');
      return render();
    case 'setup-new-code':
      return void api.pair().then((/** @type {Json} */ p) => {
        ui.pairing = p;
        ui.setup.pairStarted = true;
        render();
      });
    case 'get-extension':
      return void run(api.getExtension(d.browser));
    case 'setup-writer':
      ui.setup.writer = d.writer === 'phone' ? 'phone' : 'mac';
      return render();
    case 'setup-finish':
      return void finishSetup().catch((/** @type {unknown} */ e) => run(Promise.reject(e)));
    case 'legal':
      return void run(api.openLegal(d.which));
    case 'manage-subscription':
      return void run(api.openExternal('https://apps.apple.com/account/subscriptions'));
  }
});

// Disclosures remember being open across redraws; the note preview loads when first opened.
document.addEventListener(
  'toggle',
  (event) => {
    const el = event.target;
    if (!(el instanceof HTMLDetailsElement) || !el.dataset.open) return;
    const key = el.dataset.open;
    if (el.open === ui.open.has(key)) return;
    if (el.open) ui.open.add(key);
    else ui.open.delete(key);
    if (key === 'preview' && el.open) void refresh();
  },
  true,
);

// Scrolling the page over a focused number field would change its value (the browser default);
// let the scroll move the page and keep the value.
document.addEventListener(
  'wheel',
  (event) => {
    const el = /** @type {HTMLElement} */ (event.target);
    if (el instanceof HTMLInputElement && el.type === 'number' && el === document.activeElement)
      el.blur();
  },
  { passive: true },
);

document.addEventListener('change', (event) => {
  const el = /** @type {HTMLInputElement|HTMLSelectElement} */ (event.target);
  const kind = el.dataset?.change;
  if (!kind) return;
  if (kind === 'device-name') return void act({ type: 'deviceName', name: el.value });
  const id = scopeId() ?? undefined;
  if (kind === 'subfolder') return void act({ type: 'exportSubfolder', name: el.value, id });
  if (kind === 'auto-name') return void act({ type: 'automationName', name: el.value, id });
  if (kind === 'weekday')
    return void act({ type: 'schedule', id, patch: { weekday: Number(el.value) } });
  if (kind === 'sched-num')
    return void act({
      type: 'schedule',
      id,
      patch: { [el.dataset.key ?? '']: el.value === '' ? null : Number(el.value) },
    });
  if (kind === 'sched-text' && el.value)
    return void act({ type: 'schedule', id, patch: { [el.dataset.key ?? '']: el.value } });
  if (kind === 'time') {
    const [h = 0, m = 0] = el.value.split(':').map(Number);
    return void act({ type: 'schedule', id, patch: { minuteOfDay: h * 60 + m } });
  }
  if (kind === 'exclude-app' && el.value) {
    const app = ui.recent.find((/** @type {Json} */ a) => a.identifier === el.value);
    return void act(
      { type: 'excludeApp', identifier: el.value, name: app?.name ?? el.value },
      'App excluded.',
    );
  }
});

document.addEventListener('submit', (event) => {
  const form = /** @type {HTMLFormElement} */ (event.target);
  if (form.dataset.form === 'rename') {
    event.preventDefault();
    const input = /** @type {HTMLInputElement} */ (form.elements.namedItem('name'));
    const id = form.dataset.id;
    ui.renaming = null;
    return void run(
      api.rename(id, input.value),
      input.value.trim() ? 'Name saved.' : 'Name cleared.',
    );
  }
  if (form.dataset.form === 'device-rename') {
    event.preventDefault();
    const input = /** @type {HTMLInputElement} */ (form.elements.namedItem('name'));
    ui.deviceEdit = null;
    return void run(
      api.deviceAction(form.dataset.id, { type: 'rename', nickname: input.value }),
      input.value.trim() ? 'Nickname saved.' : 'Nickname cleared.',
    );
  }
  if (form.dataset.form === 'cloud-join') {
    event.preventDefault();
    const input = /** @type {HTMLInputElement} */ (form.elements.namedItem('code'));
    return void run(api.cloudJoin(input.value), 'Joined. Your devices sync through the cloud.');
  }
});

api.onChanged((/** @type {Json} */ detail) => {
  if (detail?.paired) {
    ui.pairing = null;
    toast(`${detail.paired} is paired.`);
  }
  // Don't redraw under the user's typing.
  if (document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text')
    return;
  void refresh();
});
void refresh();
main.focus();
