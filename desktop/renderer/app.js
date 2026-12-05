/** @typedef {any} Json */
/** The preload bridge (preload/preload.cjs); every call is validated in main. */
const api = /** @type {any} */ (window).screentime;

const main = /** @type {HTMLElement} */ (document.getElementById('main'));
const toastEl = /** @type {HTMLElement} */ (document.getElementById('toast'));
const syncEl = /** @type {HTMLElement} */ (document.getElementById('sync-status'));

/** First-run setup (steps 1–5) and the unlock screen (step 6). `kind`: how this Mac joins the
 * iPhone; `writer`: which device writes the daily note.
 * @typedef {{active:boolean,step:number,kind:'folder'|'cloud'|'solo'|null,writer:'phone'|'mac'|null,restoring:boolean,pairStarted:boolean}} Setup */
/** @type {{page:string,date:string,span:number,filter:string,metric:'focused'|'running',app:{name:string,identifier:string}|null,appSpan:number,appData:Json,appBack:string|null,period:Json,sessions:Json,sessionApp:string|null,sessionLimit:number,state:Json,overview:Json,icons:Map<string,string|null>,devices:Json[],viewOnly:Json[],archived:Json[],deviceEdit:string|null,deviceConfirm:{id:string,type:'deleteFiles'|'delete'}|null,pairing:{code:string,expiresAt:number}|null,cloudLink:{code:string,expiresAt:number}|null,cloudRecovery:string|null,cloudConfirm:''|'leave'|'destroy',confirmDelete:boolean,recent:Json[],preview:Json[]|null,renaming:string|null,weekly:{title:string,body:string}|null,progress:Json[],setup:Setup}} */
const ui = {
  page: 'overview',
  date: today(),
  span: 1,
  filter: 'all',
  /** Top apps by time in front ('focused') or time open ('running'). @type {'focused'|'running'} */
  metric: 'focused',
  app: null,
  appSpan: 30,
  appData: null,
  appBack: null,
  period: null,
  sessions: null,
  sessionApp: null,
  sessionLimit: 200,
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
  confirmDelete: false,
  recent: [],
  preview: null,
  renaming: null,
  weekly: null,
  progress: [],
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
/** Attributes that make an app row open its detail page (click, or Enter/Space when focused).
 * @param {string} name @param {string|null|undefined} id */
const opensApp = (name, id) =>
  name && name !== 'Other'
    ? `data-act="open-app" data-name="${esc(name)}" data-id="${esc(id ?? '')}" role="link" tabindex="0" title="${esc(`Details for ${name}`)}"`
    : '';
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
      ? `<div class="warn small" data-testid="folder-problem" data-state="${esc(h.state)}">${esc(h.message)} <a href="#devices">Devices &amp; sync</a></div>`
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
              `<div class="list-item bar-item ${icons ? 'opens' : ''}" data-testid="category-row" data-name="${esc(t.name)}" ${icons ? opensApp(t.name, t.identifier) : ''}>${icons ? appIcon(t.identifier, t.name) : ''}<span class="what"><span>${esc(t.name)}</span><span class="share"><i data-share="${t.bar}"></i></span>${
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
      return `<path class="slice s${s.slot}" ${opensApp(s.name, s.identifier).replace(/ role="link" tabindex="0"/, '')} d="M${pt(a0)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1)}">${title}</path>`;
    })
    .join('');
  return `<div class="donut-wrap" data-testid="${id}"><svg class="donut" viewBox="0 0 100 100" role="img" aria-label="Share of time by app">${arcs}</svg><div class="donut-legend">${slices
    .map(
      (/** @type {Json} */ s) =>
        `<div class="legend-row ${s.slot === 'other' ? '' : 'opens'}" data-testid="slice-row" ${opensApp(s.name, s.identifier)}><i class="s${s.slot}"></i><span class="name" title="${esc(s.name)}">${esc(s.name)}</span><span class="num">${esc(s.time)}</span><span class="num muted pct">${esc(s.pct)}</span></div>`,
    )
    .join('')}</div></div>`;
}

/** Every app ranked, with time, sessions (this Mac only) and share, in a disclosure.
 * @param {Json[]} rows @param {string} subtitle */
const breakdown = (rows, subtitle) =>
  rows?.length
    ? `<details class="card breakdown" data-testid="breakdown"><summary><span><h2>Detailed breakdown</h2><span class="small muted">${esc(subtitle)}</span></span><span class="small muted count">${rows.length} app${rows.length === 1 ? '' : 's'}</span></summary>
    <table><thead><tr><th class="rank">#</th><th>App</th><th class="r">Time</th>${rows[0].sessions === null ? '' : '<th class="r">Sessions</th>'}<th class="r">%</th></tr></thead><tbody>${rows
      .map(
        (/** @type {Json} */ a) =>
          `<tr class="opens" data-testid="breakdown-row" ${opensApp(a.name, a.identifier)}><td class="rank num muted">${a.rank}</td><td><span class="app-cell"><i class="swatch s${a.slot}"></i>${appIcon(a.identifier, a.name)}<span>${esc(a.name)}</span></span><span class="share thin"><i class="s${a.slot}" data-share="${a.share}"></i></span></td><td class="r num">${esc(a.time)}</td>${a.sessions === null ? '' : `<td class="r num muted">${a.sessions}</td>`}<td class="r num muted">${esc(a.pct)}</td></tr>`,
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
                `<div class="list-item ${icons ? 'opens' : ''}" data-testid="list-row" data-name="${esc(t.name)}" ${icons ? opensApp(t.name, t.identifier) : ''}>${icons ? appIcon(t.identifier, t.name) : ''}<span class="what"><span>${esc(t.name)} ${naming(t)}</span><span class="chips">${t.chips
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
        } <a href="#devices">Change</a></div>`,
    )
    .join('');
  const noFolder =
    !s?.sync.folder && !s?.sync.cloud.on
      ? `<div class="note small">Only this Mac is shown. To add your phone and other computers, <a href="#devices">set up sync</a> (one click with iCloud Drive).</div>`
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
        : 'No websites yet. Add a browser in Devices &amp; sync.',
      'top-sites',
    )}</div>
    ${barCard(
      picked ? `Categories · ${esc(picked.label)}` : 'Categories, every device',
      picked ? picked.categories : o.categories,
      'No app time to sort into categories yet.',
      'categories',
    )}
    ${dash ? breakdown(dash.breakdown, dash.breakdown[0]?.sessions === null ? 'Ranked by time' : 'Ranked by time · sessions are this Mac’s exact sessions') : ''}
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
  </div>`;
}

// ---------- One app ----------

/** Neighbour apps (came from / went to), each opening its own page. @param {Json[]} list @param {string} empty */
const neighbours = (list, empty) =>
  list.length
    ? list
        .map(
          (/** @type {Json} */ n) =>
            `<div class="list-item opens" data-testid="neighbour-row" ${opensApp(n.name, n.identifier)}>${appIcon(n.identifier, n.name)}<span class="what"><span>${esc(n.name)}</span></span><span class="num">${n.count}×</span></div>`,
        )
        .join('')
    : `<p class="muted small">${empty}</p>`;

function appPage() {
  const a = ui.appData;
  const back = `<button class="link back" data-act="app-back" data-testid="app-back">‹ Back</button>`;
  if (!a) return `<div class="page">${back}<p class="muted">Loading…</p></div>`;
  /** @type {Record<string,number>} */
  const color = {};
  a.filters.forEach((/** @type {Json} */ d, /** @type {number} */ i) => (color[d.key] = i % 4));
  const dayWord = a.today ? 'Today' : shortDay(a.date);
  const change =
    a.change === null
      ? ''
      : `<span class="badge ${a.change > 0 ? 'up' : a.change < 0 ? 'down' : ''}" data-testid="app-change" title="Compared with the ${a.count} days before">${a.change > 0 ? '▲' : a.change < 0 ? '▼' : '='} ${Math.abs(a.change)}% vs previous ${a.count} days</span>`;
  const vsAvg =
    a.day.vsAverage === null || a.today
      ? ''
      : ` · ${a.day.vsAverage >= 0 ? '+' : '−'}${Math.abs(a.day.vsAverage)}% vs average`;
  const tiles = `<div class="tiles" data-testid="app-tiles">
    <div class="tile lead-tile"><div class="top"><span>${esc(dayWord)}</span><span>${a.day.rank ? `#${a.day.rank} app` : ''}</span></div><div class="big num" data-testid="app-day-time">${a.day.known ? esc(a.day.time) : 'No data'}</div><div class="small">${a.day.known ? `${esc(a.day.share)} of ${esc(a.day.of ?? '0m')}${esc(vsAvg)}` : 'No device files for this day.'}</div></div>
    <div class="tile"><div class="top"><span>Daily average</span><span data-testid="app-period">${a.count} days</span></div><div class="big num">${esc(a.average)}</div><div class="small">Used on ${a.usedDays} of ${a.knownDays} day${a.knownDays === 1 ? '' : 's'} with data</div></div>
    <div class="tile"><div class="top"><span>Total</span><span>${esc(a.totalShare)} of screen time</span></div><div class="big num" data-testid="app-total">${esc(a.total)}</div><div class="small">${change || 'Nothing to compare with yet.'}</div></div>
    <div class="tile"><div class="top"><span>Streak</span><span>best ${a.longestStreak} day${a.longestStreak === 1 ? '' : 's'}</span></div><div class="big num">${a.streak} day${a.streak === 1 ? '' : 's'}</div><div class="small">${a.bestRank ? `Highest rank #${a.bestRank}` : 'Not used in this period'}${a.busiest ? ` · most ${esc(a.busiest.time)} on ${esc(a.busiest.label)}` : ''}</div></div>
  </div>`;
  const every = a.count > 7 ? 5 : 1;
  const bars = a.trend
    .map((/** @type {Json} */ d, /** @type {number} */ i) => {
      const title = d.known
        ? `${shortDay(d.date)}: ${d.time}${d.share ? ` (${d.share} of the day)` : ''}${d.parts.length > 1 ? ` · ${d.parts.map((/** @type {Json} */ x) => `${x.label} ${x.time}`).join(', ')}` : ''}`
        : `${shortDay(d.date)}: no data`;
      const label =
        a.count <= 7
          ? `${weekdayNames[d.weekday]}<br>${esc(d.label)}`
          : (a.count - 1 - i) % every === 0
            ? esc(d.label)
            : '';
      return `<button class="col ${d.date === a.date ? 'current' : ''}" data-act="app-day" data-date="${esc(d.date)}" title="${esc(title)}" aria-label="${esc(title)}" data-testid="app-trend-day"><span class="plot"><span class="bar ${d.known ? '' : 'unk'}" style="height:${d.known ? Math.max(d.bar * 100, d.bar ? 2 : 0) : 12}%">${d.parts
        .slice()
        // Same device order every day, so a device's colour sits at the same height.
        .sort(
          (/** @type {Json} */ p, /** @type {Json} */ q) =>
            (color[p.key] ?? 0) - (color[q.key] ?? 0),
        )
        .map(
          (/** @type {Json} */ x) =>
            `<i class="dev${color[x.key] ?? 0}" style="flex:${x.share}"></i>`,
        )
        .join('')}</span></span><span class="lbl">${label}</span></button>`;
    })
    .join('');
  const legend =
    a.devices.length > 1
      ? `<div class="legend">${a.devices.map((/** @type {Json} */ d) => `<span><i class="dev${color[d.key] ?? 0}"></i>${esc(d.label)}</span>`).join('')}<span><i class="avg"></i>Average</span></div>`
      : `<div class="legend"><span><i class="avg"></i>Average ${esc(a.average)}</span><span><i class="unk"></i>No data</span></div>`;
  const hoursAxis = Array.from({ length: 24 }, (_, h) =>
    h % 3 === 0
      ? `<span>${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}</span>`
      : '<span></span>',
  ).join('');
  const heat = weekOrder
    .map((w) => {
      const row = a.heatmap[w];
      return `<span class="wd">${weekdayNames[w]}</span>${row
        .map((/** @type {Json} */ c, /** @type {number} */ h) => {
          const at = `${weekdayNames[w]} ${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
          return c === null
            ? `<i class="unk" title="${at}: no data"></i>`
            : `<i style="opacity:${c.level ? 0.12 + c.level * 0.88 : 0.06}" title="${at}: ${esc(c.time)} average"></i>`;
        })
        .join('')}`;
    })
    .join('');
  const x = a.sessions;
  const sessions = x
    ? `<section class="card" data-testid="app-sessions"><div class="head" style="align-items:baseline"><h2>Sessions on this Mac · ${esc(dayWord)}</h2><span class="small muted">${x.count ? `${x.count} session${x.count === 1 ? '' : 's'} · ${esc(x.total)} · first ${esc(x.first)}, last ${esc(x.last)}` : 'None this day'}</span></div>
      ${
        x.count
          ? `<div class="tiles mini-tiles"><div class="tile"><div class="top"><span>Sessions</span></div><div class="big num">${x.count}</div></div><div class="tile"><div class="top"><span>Average</span></div><div class="big num">${esc(x.average)}</div></div><div class="tile"><div class="top"><span>Longest</span></div><div class="big num">${esc(x.longest?.time ?? '—')}</div><div class="small">${x.longest ? `at ${esc(x.longest.at)}` : ''}</div></div></div>
      <div class="timeline"><div class="inner"><div class="tl-row"><span class="name">${esc(a.name)}</span><div class="track" role="img" aria-label="${esc(a.name)} sessions by time of day">${x.track
        .map(
          (/** @type {Json} */ t) =>
            `<span data-from="${t.from}" data-to="${t.to}" title="${esc(t.title)}"></span>`,
        )
        .join(
          '',
        )}</div><span class="total num">${esc(x.total)}</span></div><div class="tl-row"><span></span><div class="axis mono"><span>12a</span><span>3a</span><span>6a</span><span>9a</span><span>12p</span><span>3p</span><span>6p</span><span>9p</span><span>12a</span></div><span></span></div></div></div>`
          : '<p class="muted small">This Mac recorded no sessions of this app on this day.</p>'
      }
    </section>
    ${
      x.count
        ? `<div class="grid top">
      <section class="card" data-testid="app-from"><h2>Came from</h2>${neighbours(x.from, 'Opened after a break, not straight from another app.')}</section>
      <section class="card" data-testid="app-to"><h2>Went to</h2>${neighbours(x.to, 'Left for a break, not straight to another app.')}</section>
      <section class="card" data-testid="app-lengths"><h2>Session lengths</h2>${x.lengths
        .map(
          (/** @type {Json} */ b) =>
            `<div class="list-item bar-item"><span class="what"><span>${esc(b.label)}</span><span class="share"><i data-share="${b.bar}"></i></span></span><span class="num">${b.count}${b.count ? ` <span class="muted small">· ${esc(b.time)}</span>` : ''}</span></div>`,
        )
        .join('')}</section>
    </div>
    <section class="card" data-testid="app-session-list"><h2>Every session</h2>${x.list
      .slice(0, 100)
      .map(
        (/** @type {Json} */ s) =>
          `<div class="list-item session"><span class="when mono">${esc(s.start)} – ${esc(s.end)}</span><span class="what"><span>${esc(s.time)}${s.open ? ' <span class="badge live">now</span>' : ''}</span><span class="share"><i data-share="${s.bar}"></i></span></span></div>`,
      )
      .join(
        '',
      )}${x.list.length > 100 ? `<p class="small muted">Showing the latest 100 of ${x.list.length}.</p>` : ''}</section>`
        : ''
    }`
    : `<p class="note small">Exact sessions come from this Mac. Pick “All devices” or this Mac to see them.</p>`;
  return `<div class="page app-page" data-testid="app-page">
    ${back}
    <div class="head">
      <div class="app-title">${appIcon(a.identifier, a.name).replace('class="app-icon"', 'class="app-icon big"')}<div><div class="eyebrow">${esc(shortDay(a.from))} – ${esc(shortDay(a.date))}${a.category ? ` · ${esc(a.category)}` : ''}</div><h1 data-testid="app-name">${esc(a.name)}</h1>${a.identifier && a.identifier !== a.name ? `<div class="small muted mono" title="${esc(a.identifiers.join(', '))}">${esc(a.identifier)}${a.identifiers.length > 1 ? ` +${a.identifiers.length - 1}` : ''}</div>` : ''}</div></div>
      <div style="display:contents">${deviceControls(a.filters)}<div class="seg" role="radiogroup" aria-label="Period">${[
        [7, '7 days'],
        [30, '30 days'],
      ]
        .map(
          ([n, label]) =>
            `<button role="radio" aria-checked="${ui.appSpan === n}" data-act="app-span" data-n="${n}" data-testid="app-span-${n}">${label}</button>`,
        )
        .join(
          '',
        )}</div><div class="seg"><button aria-label="Previous day" data-act="day" data-n="-1">‹</button><button data-act="day" data-n="0" aria-checked="${ui.date === today()}">Today</button><button aria-label="Next day" data-act="day" data-n="1" ${a.date >= today() ? 'disabled' : ''}>›</button></div></div>
    </div>
    ${tiles}
    ${insightStrip(a.insights, 'app-insights')}
    <section class="card" data-testid="app-trend">
      <div class="head" style="align-items:baseline"><h2>Time per day</h2>${legend}</div>
      <div class="trend-wrap"><div class="trend ${a.count > 7 ? 'dense' : ''}">${bars}</div><i class="avg-line" data-avg="${a.averageBar}" title="Average ${esc(a.average)}"></i></div>
      <p class="small muted">Click a day to show it below. <button class="link" data-act="open-day" data-date="${esc(a.date)}">Open ${esc(dayWord.toLowerCase() === 'today' ? 'today' : shortDay(a.date))} in Overview</button></p>
    </section>
    <div class="grid top">
      <div class="stack">
      <section class="card" data-testid="app-hours"><div class="head" style="align-items:baseline"><h2>By hour · ${esc(dayWord)}</h2><div class="legend"><span><i></i>Observed</span><span><i class="unk"></i>No data</span></div></div>${
        a.hours.some((/** @type {Json} */ h) => h.minutes)
          ? areaChart(a.hours, a.hourMax)
          : `<p class="empty">Not used ${a.today ? 'yet today' : 'on this day'}.</p>`
      }</section>
      <section class="card" data-testid="app-heatmap"><div class="head" style="align-items:baseline"><h2>When you use it</h2><div class="legend"><span>Average per hour, darkest ${esc(a.heatmapMax)}</span></div></div>
        <div class="heatmap"><span></span>${hoursAxis}${heat}</div>
        <p class="small muted">${a.peakHour ? `Most used ${esc(a.peakHour)} over the last ${a.count} days.` : 'No hourly data yet.'}</p>
      </section>
      </div>
      <div class="stack">
      <section class="card" data-testid="app-devices"><h2>By device</h2>${
        a.devices.length
          ? a.devices
              .map(
                (/** @type {Json} */ d) =>
                  `<div class="list-item bar-item" data-testid="app-device-row"><span class="what"><span>${esc(d.label)} <span class="muted small">${esc(d.platform)} · ${d.days} day${d.days === 1 ? '' : 's'}</span></span><span class="share"><i class="dev${color[d.key] ?? 0}" data-share="${d.share}"></i></span></span><span class="num">${esc(d.time)} <span class="muted small">${esc(d.pct)}</span></span></div>`,
              )
              .join('')
          : '<p class="muted small">Not used on any device in this period.</p>'
      }</section>
      <section class="card" data-testid="app-weekdays"><h2>Average by weekday</h2>${weekOrder
        .map((w) => {
          const d = a.weekdays[w];
          return `<div class="list-item bar-item"><span class="what"><span>${weekdayNames[w]}</span><span class="share">${d.time ? `<i data-share="${d.bar}"></i>` : ''}</span></span><span class="num ${d.time ? '' : 'muted'}">${esc(d.time ?? 'No data')}</span></div>`;
        })
        .join('')}</section>
      </div>
    </div>
    ${sessions}
  </div>`;
}

// ---------- Sessions ----------

function sessionsPage() {
  const x = ui.sessions;
  if (!x) return `<div class="page"><p class="muted">Loading…</p></div>`;
  const list = ui.sessionApp
    ? x.sessions.filter((/** @type {Json} */ s) => s.identifier === ui.sessionApp)
    : x.sessions;
  const shown = list.slice(0, ui.sessionLimit);
  const chips = [{ identifier: '', name: 'All apps' }, ...x.appFilters]
    .map(
      (/** @type {Json} */ a) =>
        `<button class="pill" aria-pressed="${(ui.sessionApp ?? '') === a.identifier}" data-act="session-app" data-id="${esc(a.identifier)}">${a.identifier ? appIcon(a.identifier, a.name) : ''}${esc(a.name)}</button>`,
    )
    .join('');
  const rows = shown
    .map(
      (/** @type {Json} */ s) =>
        `<div class="list-item session" data-testid="session-row"><span class="when mono">${esc(s.start)} – ${esc(s.end)}</span>${appIcon(s.identifier, s.name)}<span class="what"><span>${esc(s.name)}${s.open ? ' <span class="badge live">now</span>' : ''}</span><span class="share"><i data-share="${s.bar}"></i></span></span><span class="num">${esc(s.time)}</span></div>`,
    )
    .join('');
  const switches = x.switchesByHour
    .map(
      (/** @type {Json} */ h) =>
        `<span class="col" title="${h.hour % 12 === 0 ? 12 : h.hour % 12}${h.hour < 12 ? 'a' : 'p'}: ${h.count} switch${h.count === 1 ? '' : 'es'}"><span class="plot"><span class="bar" style="height:${Math.max(h.bar * 100, h.count ? 3 : 0)}%"><i class="dev0" style="flex:1"></i></span></span></span>`,
    )
    .join('');
  return `<div class="page">
    <div class="head">
      <div><div class="eyebrow">${esc(longDate(ui.date))}${ui.date === today() ? ' · today' : ''}</div><h1>Sessions on this Mac</h1></div>
      <div class="seg"><button aria-label="Previous day" data-act="day" data-n="-1">‹</button><button data-act="day" data-n="0" aria-checked="${ui.date === today()}">Today</button><button aria-label="Next day" data-act="day" data-n="1" ${ui.date >= today() ? 'disabled' : ''}>›</button></div>
    </div>
    <div class="tiles" data-testid="session-tiles">
      <div class="tile"><div class="top"><span>Sessions</span><span>${x.apps} app${x.apps === 1 ? '' : 's'}</span></div><div class="big num">${x.count}</div><div class="small">${esc(x.total)} in front</div></div>
      <div class="tile"><div class="top"><span>Average session</span></div><div class="big num">${esc(x.average)}</div><div class="small">From the app coming to the front until the next switch, idle or sleep</div></div>
      <div class="tile"><div class="top"><span>Longest session</span></div><div class="big num">${esc(x.longest?.time ?? '—')}</div><div class="small">${x.longest ? `${esc(x.longest.name)} at ${esc(x.longest.at)}` : 'None yet'}</div></div>
      <div class="tile"><div class="top"><span>App switches</span></div><div class="big num">${x.switches}</div><div class="small">${x.peakSwitchHour ? `Most at ${esc(x.peakSwitchHour.label)} (${x.peakSwitchHour.count})` : 'None yet'}</div></div>
    </div>
    <div class="grid top">
      <section class="card" data-testid="switches-card"><h2>Switches by hour</h2>
        <div class="trend mini">${switches}</div>
        <div class="axis mono"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div>
      </section>
      <section class="card" data-testid="transitions-card"><h2>Top switches</h2>${
        x.transitions.length
          ? x.transitions
              .map(
                (/** @type {Json} */ t) =>
                  `<div class="list-item" data-testid="transition-row"><span class="what"><span class="pair">${appIcon(t.fromId, t.from)}${esc(t.from)} <span class="muted">→</span> ${appIcon(t.toId, t.to)}${esc(t.to)}</span></span><span class="num">${t.count}×</span></div>`,
              )
              .join('')
          : '<p class="muted small">No app switches recorded for this day.</p>'
      }</section>
    </div>
    <div class="grid top">
      <section class="card flush" data-testid="app-breakdown"><h2>By app</h2>${
        x.byApp.length
          ? `<table><thead><tr><th>App</th><th>Sessions</th><th>Longest</th><th>Share</th><th>Time</th></tr></thead><tbody>${x.byApp
              .map(
                (/** @type {Json} */ a) =>
                  `<tr class="opens" data-testid="app-breakdown-row" ${opensApp(a.name, a.identifier)}><td><span class="pair">${appIcon(a.identifier, a.name)}${esc(a.name)}</span><div class="share"><i data-share="${a.bar}"></i></div></td><td class="num">${a.count}</td><td class="num">${esc(a.longest)}</td><td class="num">${a.share}%</td><td class="num">${esc(a.time)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="muted small" style="padding:0 18px 16px">No sessions recorded for this day.</p>'
      }</section>
      <section class="card" data-testid="lengths-card"><h2>Session lengths</h2>${x.lengths
        .map(
          (/** @type {Json} */ b) =>
            `<div class="list-item bar-item" data-testid="length-row"><span class="what"><span>${esc(b.label)}</span><span class="share"><i data-share="${b.bar}"></i></span></span><span class="num">${b.count}${b.count ? ` <span class="muted small">· ${esc(b.time)}</span>` : ''}</span></div>`,
        )
        .join('')}</section>
    </div>
    <section class="card" data-testid="sessions-card"><h2>Timeline</h2>
      <div class="chips">${chips}</div>
      ${rows || '<p class="muted small">No sessions recorded for this day.</p>'}
      ${list.length > shown.length ? `<div><button class="btn" data-act="more-sessions">Show ${Math.min(200, list.length - shown.length)} more</button></div>` : ''}
      <p class="small muted">Only this Mac records exact sessions. Phones report hourly totals, so they aren't listed here.</p>
    </section>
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

// ---------- Devices & sync ----------

/** screentime.md Cloud: end-to-end encrypted sync without a shared folder (docs/cloud-sync.md).
 * @param {Json} s */
function cloudCard(s) {
  const c = s.sync.cloud;
  const intro = `<p class="small">Sync your devices through screentime.md Cloud instead of a shared folder. Your devices encrypt everything before it leaves them, and only they hold the key: the server can't see device names, apps, sites or times.</p>`;
  if (!c.on && !c.pro)
    return `<section class="card" data-testid="cloud-card" data-state="pro"><h2>screentime.md Cloud</h2>${intro}
      <div class="note small">Part of Pro. <a href="#pro">See Pro</a></div></section>`;
  if (!c.on)
    return `<section class="card" data-testid="cloud-card" data-state="off"><h2>screentime.md Cloud</h2>${intro}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="cloud-start" data-testid="cloud-start">Start cloud sync</button></div>
      <form data-form="cloud-join" style="display:flex;gap:6px;margin-top:10px"><input type="text" name="code" placeholder="Code from another device, or recovery key" aria-label="Pairing code or recovery key" maxlength="100" autocomplete="off" spellcheck="false" data-testid="cloud-code" style="flex:1" /><button class="btn" type="submit" data-testid="cloud-join">Join</button></form>
      <p class="small muted">Already using cloud sync on your iPhone? There: Export › Sync with your computer › Add a device, then type the code here.${s.sync.folder ? ' Cloud sync replaces the sync folder on this Mac.' : ''}</p></section>`;
  const link =
    ui.cloudLink && ui.cloudLink.expiresAt > Date.now()
      ? `<div class="row flat"><span class="label"><span>Type this code on the other device</span><span class="small muted">Works once, for 15 minutes.</span></span><span class="pair-code mono" data-testid="cloud-link-code">${esc(ui.cloudLink.code)}</span></div>`
      : '';
  const recovery = ui.cloudRecovery
    ? `<div class="note small" data-testid="cloud-recovery"><strong>Recovery key.</strong> Save it in your password manager. It's the only way back in if you lose every device, and anyone with it can read your synced screen time.<div class="mono" style="margin-top:6px;user-select:all">${esc(ui.cloudRecovery)}</div><div style="margin-top:8px"><button class="btn" data-act="cloud-recovery-hide">I saved it</button></div></div>`
    : '';
  const confirm =
    ui.cloudConfirm === 'leave'
      ? `<div class="warn small">This Mac stops cloud sync and its files are removed from the cloud. Your other devices keep syncing. The sync key isn’t revoked: anyone who has it can still read new files. To shut them out, delete cloud data and start a new group.<div style="display:flex;gap:6px;margin-top:8px"><button class="btn danger" data-act="cloud-leave" data-testid="cloud-leave-confirm">Stop on this Mac</button><button class="btn" data-act="cloud-cancel">Cancel</button></div></div>`
      : ui.cloudConfirm === 'destroy'
        ? `<div class="warn small">Every device's synced files are deleted from screentime.md Cloud and the key stops working everywhere. Data on each device stays.<div style="display:flex;gap:6px;margin-top:8px"><button class="btn danger" data-act="cloud-destroy" data-testid="cloud-destroy-confirm">Delete cloud data</button><button class="btn" data-act="cloud-cancel">Cancel</button></div></div>`
        : '';
  return `<section class="card" data-testid="cloud-card" data-state="on"><h2>screentime.md Cloud</h2>
    <div class="row flat"><span class="label"><span>On, end-to-end encrypted</span><span class="small muted" data-testid="cloud-last">${c.lastAt ? `Last synced ${esc(ago(new Date(c.lastAt).toISOString()))}` : 'Not synced yet'}</span></span><button class="btn" data-act="cloud-sync" data-testid="cloud-sync">Sync now</button></div>
    ${c.error ? `<div class="warn small" data-testid="cloud-error">${esc(c.error)}</div>` : ''}
    ${!c.pro ? `<div class="warn small">Pro has ended, so cloud sync is paused. <a href="#pro">See Pro</a></div>` : ''}
    ${recovery}${link}${confirm}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="cloud-link" data-testid="cloud-link">Add a device</button><button class="btn" data-act="cloud-recovery" data-testid="cloud-show-recovery">Show recovery key</button><button class="btn" data-act="cloud-ask-leave" data-testid="cloud-leave">Stop on this Mac</button><button class="btn danger" data-act="cloud-ask-destroy" data-testid="cloud-destroy">Delete cloud data</button></div>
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
  return `<span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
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
 * @param {string} id @param {string} label @param {string} nickname @param {'active'|'archived'} state */
function deviceExtra(id, label, nickname, state) {
  const cols = state === 'archived' ? 3 : 5;
  if (ui.deviceEdit === id)
    return `<tr><td colspan="${cols}"><form class="rename" data-form="device-rename" data-id="${esc(id)}"><input type="text" name="name" value="${esc(nickname)}" placeholder="Nickname for ${esc(label)}" aria-label="Nickname for ${esc(label)}" maxlength="60" data-testid="device-nickname" /><button class="btn primary" type="submit" data-testid="device-nickname-save">Save</button><button class="btn" type="button" data-act="device-cancel">Cancel</button></form><div class="small muted">Leave empty to use the device's own name.</div></td></tr>`;
  if (ui.deviceConfirm?.id === id) {
    const both = ui.deviceConfirm.type === 'delete';
    return `<tr><td colspan="${cols}"><div class="warn small">${
      both
        ? `Delete the files of ${esc(label)} and remove it? Its day files through today are deleted from the sync folder for every device. This can't be undone.`
        : `Delete the files of ${esc(label)}? Its day files through today are deleted from the sync folder for every device; it stays in your list. If it's still in use, it syncs again from tomorrow. This can't be undone.`
    }<div style="display:flex;gap:6px;margin-top:8px"><button class="btn danger" data-act="device-delete" data-id="${esc(id)}" data-type="${ui.deviceConfirm.type}" data-testid="device-delete-confirm">Delete</button>${
      both
        ? ''
        : `<button class="btn" data-act="device-delete" data-id="${esc(id)}" data-type="delete" data-testid="device-delete-both">Delete files and device</button>`
    }<button class="btn" data-act="device-cancel">Cancel</button></div></div></td></tr>`;
  }
  return '';
}

function devicesPage() {
  const s = ui.state;
  const folder = s.sync.folder;
  const dupOptions = [
    [
      'computer',
      "Use the desktop app's copy",
      'Exact sessions, browser sites included. Recommended.',
    ],
    [
      'phone',
      "Use the phone's Screen Time copy",
      'Hourly totals only. For Macs without the desktop app.',
    ],
    ['both', 'Show both, never added', 'Side by side to compare.'],
  ];
  const rows = ui.devices
    .map(
      (/** @type {Json} */ d) => `<tr data-testid="device-row" data-device="${esc(d.info.id)}">
      <td>${deviceName(d.info, d.label, d.nickname)}${d.own ? ' <span class="badge live">This Mac</span>' : ''}<div class="small muted">${esc(d.info.platform)} · ${esc(d.info.kind)}</div></td>
      <td class="mono small">${esc(!d.files ? 'files deleted' : d.granularity === 'none' ? 'no data yet' : d.granularity)}</td>
      <td class="small">${d.lastDate ? `${esc(d.lastDate)} · ${esc(ago(d.updatedAt))}` : '—'}${d.downloading ? `<div class="small muted">${d.downloading} newer file${d.downloading === 1 ? '' : 's'} downloading</div>` : ''}</td>
      <td>${d.own ? '<span class="badge live">Tracking</span>' : d.health ? healthBadge(d.health) : ''}</td>
      <td>${d.own ? '' : deviceActions(d.info.id, d.label, 'active', d.files)}</td></tr>${deviceExtra(d.info.id, d.label, d.nickname, 'active')}`,
    )
    .join('');
  // iPhones without Screen Time data access: they read the folder and write only their settings.
  const viewOnlyRows = ui.viewOnly
    .map(
      (
        /** @type {Json} */ a,
      ) => `<tr data-testid="device-row" data-device="${esc(a.info.id)}" data-view-only="1">
      <td>${deviceName(a.info, a.label, a.nickname)} <span class="badge">View only</span><div class="small muted">${esc(a.info.platform)} · ${esc(a.info.kind)}</div></td>
      <td class="mono small">no Screen Time data access</td>
      <td class="small">seen ${esc(ago(a.seenAt))}</td>
      <td></td>
      <td>${deviceActions(a.info.id, a.label, 'active', false)}</td></tr>${deviceExtra(a.info.id, a.label, a.nickname, 'active')}`,
    )
    .join('');
  const archivedRows = ui.archived
    .map(
      (/** @type {Json} */ d) => `<tr data-testid="archived-row" data-device="${esc(d.info.id)}">
      <td>${deviceName(d.info, d.label, d.nickname)}<div class="small muted">${esc(d.info.platform)} · ${esc(d.info.kind)}</div></td>
      <td class="small">${d.lastDate ? `Latest day ${esc(d.lastDate)}` : 'Files kept'}</td>
      <td>${deviceActions(d.info.id, d.label, 'archived', !d.about)}</td></tr>${deviceExtra(d.info.id, d.label, d.nickname, 'archived')}`,
    )
    .join('');
  const phones = ui.devices.filter((/** @type {Json} */ d) => !d.own && d.info.kind === 'phone');
  const health = s.sync.health;
  const problem = folder && health.state !== 'ok' && health.state !== 'none';
  const waiting = !folder
    ? ''
    : phones.length || ui.viewOnly.length
      ? phones
          .map(
            (/** @type {Json} */ p) =>
              `<div class="row flat" data-testid="phone-status"><span class="label"><span>${esc(p.label)}</span><span class="small muted">Latest day ${esc(p.lastDate)}</span></span>${healthBadge(p.health)}</div>`,
          )
          .join('') +
        ui.viewOnly
          .map(
            (/** @type {Json} */ a) =>
              `<div class="row flat" data-testid="phone-status" data-view-only="1"><span class="label"><span>${esc(a.label)}</span><span class="small muted">Reads only: no Screen Time data access · seen ${esc(ago(a.seenAt))}</span></span><span class="badge">View only</span></div>`,
          )
          .join('')
      : `<div class="note small" data-testid="waiting-phone"><strong>Waiting for your iPhone…</strong> Open screentime.md on your iPhone › Export › Sync with your computer and choose the same folder${s.sync.icloud ? ` (iCloud Drive › ${esc(folder.path.split('/').pop())})` : ''}.</div>`;
  const where = folder
    ? s.sync.icloud
      ? `iCloud Drive › ${esc(folder.path.split('/').pop())}`
      : esc(folder.path)
    : '';
  const browsers = s.browsers
    .map(
      (
        /** @type {Json} */ b,
      ) => `<div class="row"><span class="label"><span>${esc(b.name)}</span><span class="small muted">Paired ${esc(ago(b.pairedAt))} · last sent ${esc(ago(b.lastSeen))}</span></span>
      <span style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><button class="btn" data-act="forget-browser" data-id="${esc(b.id)}">Unpair</button><button class="btn danger" data-act="forget-browser" data-id="${esc(b.id)}" data-delete="1">Unpair and delete its data</button></span></div>`,
    )
    .join('');
  const pairing =
    ui.pairing && ui.pairing.expiresAt > Date.now()
      ? `<div class="row"><span class="label"><span>Type this code in the extension popup</span><span class="small muted">Valid for 5 minutes. Works for Chrome, Edge, Brave, Firefox and Safari.</span></span><span class="pair-code">${esc(ui.pairing.code.slice(0, 3))} ${esc(ui.pairing.code.slice(3))}</span></div>`
      : '';
  return `<div class="page">
    <div class="head"><div><h1>Devices &amp; sync</h1><p class="lead">Each device writes its own files; every app reads them all. Sync them through a folder you already sync, or through screentime.md Cloud, end-to-end encrypted.</p></div></div>
    <div class="grid">
      ${cloudCard(s)}
      <section class="card" data-testid="sync-card"><h2>Sync folder</h2>
        ${
          s.sync.cloud.on
            ? `<p class="small muted" data-testid="sync-folder-cloud">Not used while screentime.md Cloud is on. Choosing a folder stops cloud sync on this Mac.</p>
               <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="icloud-folder">Use iCloud Drive instead</button><button class="btn" data-act="sync-folder">Choose a folder instead</button></div>`
            : folder
              ? `<div class="row flat"><span class="label"><span class="small muted">Folder</span><span class="mono small" data-testid="sync-folder-path">${where}</span></span><button class="btn" data-act="sync-folder">Change</button></div>
               ${problem ? `<div class="warn small" data-testid="folder-problem" data-state="${esc(health.state)}">${esc(health.message)}<div style="display:flex;gap:6px;margin-top:8px"><button class="btn" data-act="check-folder">Check again</button><button class="btn" data-act="sync-folder">Choose folder</button></div></div>` : ''}
               ${s.sync.downloading ? `<div class="note small" data-testid="icloud-downloading">${esc(downloadingText(s.sync.downloading))}</div>` : ''}
               ${s.sync.downloadError ? `<div class="warn small">${esc(s.sync.downloadError)}</div>` : ''}
               ${waiting}
               <pre class="code">${esc(folder.path.split('/').pop())}/
  screentime.md/
    devices/
      ${esc(s.device.id)}/  ← this Mac
      &lt;your phone&gt;/
    settings/            names you give apps
    notes/</pre>`
              : `<p class="small">Keep your iPhone and this Mac together through a folder you already sync. iCloud Drive is the easiest: one click creates “screentime.md sync” there.</p>
               <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="icloud-folder" data-testid="use-icloud">Use iCloud Drive</button><button class="btn" data-act="sync-folder" data-testid="choose-folder">Choose another folder</button></div>
               <p class="small muted">Dropbox, OneDrive, Google Drive, Syncthing or an Obsidian vault work too.</p>`
        }
        <p class="small muted">A device only writes inside its own folder, so nothing conflicts. On the iPhone, choose the same folder in Export › Sync with your computer.</p>
      </section>
      <section class="card"><h2>When a device shows up twice</h2>
        <p class="small">iPhone Screen Time can also report your Macs. One copy is used so nothing is counted twice.</p>
        <div role="radiogroup" aria-label="Which copy to use" style="display:flex;flex-direction:column;gap:6px">${dupOptions
          .map(
            ([k, label, hint]) =>
              `<button class="radio" role="radio" aria-checked="${s.sync.duplicates === k}" data-act="duplicates" data-mode="${k}"><span class="ring"></span><span class="label"><span>${label}</span><span class="small">${hint}</span></span></button>`,
          )
          .join('')}</div>
      </section>
    </div>
    <section class="card flush"><h2>Devices</h2>${
      ui.devices.length || ui.viewOnly.length
        ? `<div style="overflow-x:auto"><table><thead><tr><th>Device</th><th>Detail</th><th>Last data</th><th>Status</th><th></th></tr></thead><tbody>${rows}${viewOnlyRows}</tbody></table></div>`
        : `<p class="empty">No device files yet.</p>`
    }
      <div class="row"><span class="small muted">Rename a device to give it a nickname on all your devices. Archive leaves it out of views, totals and exports and keeps its files. Delete files removes its day files through today from the sync folder for every device.</span></div>
      <div class="row"><span class="label"><span>This Mac's name</span><span class="small muted">Shown on your other devices and in notes.</span></span><input type="text" value="${esc(s.device.name)}" data-change="device-name" aria-label="This Mac's name" maxlength="60" /></div>
    </section>
    ${
      archivedRows
        ? `<section class="card flush" data-testid="archived-devices"><h2>Archived devices</h2><div style="overflow-x:auto"><table><thead><tr><th>Device</th><th>Files</th><th></th></tr></thead><tbody>${archivedRows}</tbody></table></div>
      <div class="row"><span class="small muted">Hidden from your views. Restore one to bring it back, or delete its files to remove it for good.</span></div></section>`
        : ''
    }
    <section class="card flush"><h2>Browsers</h2>
      ${browsers || '<div class="row"><span class="small muted">No browser paired yet. Install the screentime.md extension, then pair it here.</span></div>'}
      ${pairing}
      <div class="row"><span class="label"><span>Add a browser</span><span class="small muted">The extension sends only site names (like github.com) to this app, over 127.0.0.1:${s.bridge.port}. Never full addresses or page content.</span></span><button class="btn primary" data-act="pair">Show pairing code</button></div>
      ${s.bridge.error ? `<div class="row"><span class="warn small">${esc(s.bridge.error)}</span></div>` : ''}
    </section>
  </div>`;
}

// ---------- Export ----------

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function exportPage() {
  const s = ui.state;
  const ex = s.export;
  const sch = ex.schedule;
  const time = `${String(Math.floor(sch.minuteOfDay / 60)).padStart(2, '0')}:${String(sch.minuteOfDay % 60).padStart(2, '0')}`;
  const knownDevices = ui.devices.map((/** @type {Json} */ d) => d.info);
  const included = (/** @type {string} */ id) => ex.devices === null || ex.devices.includes(id);
  const blocked = ex.blockedManual.length
    ? `<div class="warn small">The free version includes one Markdown export. Needs Pro: ${esc(ex.blockedManual.join(', '))}. <a href="#pro">See Pro</a></div>`
    : '';
  const blockedSchedule =
    sch.enabled && ex.blockedScheduled.length
      ? `<div class="warn small">Scheduled exports need Pro. <a href="#pro">See Pro</a></div>`
      : '';
  const history = ex.history.slice(0, 8);
  return `<div class="page">
    <div class="head"><div><h1>Export</h1><p class="lead">Scheduled exports run on one device, so the same note is never written twice.</p></div>
      <button class="btn primary" data-act="export-now" ${ex.folder ? '' : 'disabled'}>Export yesterday now</button></div>
    ${blocked}${blockedSchedule}
    <div class="grid">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <section class="card"><h2>One note for</h2>
          <div role="radiogroup" aria-label="Note layout" style="display:flex;flex-direction:column;gap:8px">
            <button class="radio" role="radio" aria-checked="${ex.layout === 'combined'}" data-act="layout" data-layout="combined"><span class="ring"></span><span class="label"><span>All devices, one note per day</span><span class="small">A section per device, plus a combined line that says it adds devices.</span></span></button>
            <button class="radio" role="radio" aria-checked="${ex.layout === 'split'}" data-act="layout" data-layout="split"><span class="ring"></span><span class="label"><span>Each device, its own note</span><span class="small">One folder per device.</span></span></button>
          </div>
          <div class="small" style="font-weight:500">Devices included</div>
          <div class="chips">${
            knownDevices
              .map(
                (/** @type {Json} */ d) =>
                  `<button class="pill" aria-pressed="${included(d.id)}" data-act="include-device" data-id="${esc(d.id)}">${esc(d.name)}</button>`,
              )
              .join('') || '<span class="small muted">Devices appear here once they sync.</span>'
          }</div>
        </section>
        <section class="card flush"><h2>Schedule</h2>
          <div class="row"><span class="label"><span>Export automatically</span><span class="small muted" data-testid="sched-next">${sch.enabled ? `Next: ${ex.next ? esc(new Date(ex.next).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : '—'}` : 'Off'}</span></span>${sw('Export automatically', sch.enabled, 'sched-toggle', 'data-key="enabled" data-testid="sched-enabled"')}</div>
          <div class="row"><span class="label"><span>Runs on this Mac</span><span class="small muted">Turn off if another device writes the notes.</span></span>${sw('Runs on this Mac', ex.runsHere, 'runs-here')}</div>
          <div class="row"><span>Repeat</span><span class="seg">${[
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
              ? `<div class="row"><span>Every</span><span style="display:flex;gap:8px"><input type="number" min="1" max="365" value="${sch.every}" data-change="sched-num" data-key="every" aria-label="Every" data-testid="sched-every" style="width:64px" /><select data-change="sched-text" data-key="unit" aria-label="Unit" data-testid="sched-unit">${[
                  ['day', 'days'],
                  ['week', 'weeks'],
                  ['month', 'months'],
                ]
                  .map(
                    ([k, l]) =>
                      `<option value="${k}" ${sch.unit === k ? 'selected' : ''}>${l}</option>`,
                  )
                  .join('')}</select></span></div>
          <div class="row"><span>Starting</span><input type="date" value="${esc(sch.anchor ?? '')}" data-change="sched-text" data-key="anchor" aria-label="Starting" data-testid="sched-anchor" /></div>`
              : ''
          }
          <div class="row"><span>${sch.repeat === 'weekly' ? 'Day and time' : 'Time'}</span><span style="display:flex;gap:8px">${
            sch.repeat === 'weekly'
              ? `<select data-change="weekday" aria-label="Weekday">${weekdays.map((w, i) => `<option value="${i}" ${i === sch.weekday ? 'selected' : ''}>${w}</option>`).join('')}</select>`
              : ''
          }<input type="time" value="${time}" data-change="time" aria-label="Time" /></span></div>
          <div class="row"><span class="label"><span>Days per run</span><span class="small muted" data-testid="sched-window">${esc(ex.window)}.</span></span><select data-change="sched-num" data-key="lookbackDays" aria-label="Days per run" data-testid="sched-lookback"><option value="" ${sch.lookbackDays === null ? 'selected' : ''}>Match the schedule</option>${Array.from(
            { length: 31 },
            (_, i) =>
              `<option value="${i + 1}" ${sch.lookbackDays === i + 1 ? 'selected' : ''}>${i + 1} day${i ? 's' : ''}</option>`,
          ).join('')}</select></div>
          <div class="row"><span class="label"><span>Include today</span><span class="small muted">Also writes today so far; the next run rewrites it once the day is complete.</span></span>${sw('Include today', sch.includeToday, 'sched-toggle', 'data-key="includeToday" data-testid="sched-include-today"')}</div>
          <div class="row"><span class="label"><span>Refresh today's note</span><span class="small muted">Rewrites today during the day.</span></span><span style="display:flex;gap:8px;align-items:center">${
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
          <div class="row"><span class="label"><span>Retry failed days</span></span>${sw('Retry failed days', sch.retryFailed, 'sched-toggle', 'data-key="retryFailed"')}</div>
          <div class="row"><span class="label"><span>Notify on failure</span></span>${sw('Notify on failure', sch.notifyOnFailure, 'sched-toggle', 'data-key="notifyOnFailure"')}</div>
        </section>
        <section class="card flush"><h2>Where</h2>
          <div class="row"><span class="label"><span>Folder</span><span class="mono small muted">${ex.folder ? esc(ex.folder.path) : 'Not chosen'}</span></span><span style="display:flex;gap:6px">${ex.folder ? '<button class="btn" data-act="open-export">Open</button>' : ''}<button class="btn ${ex.folder ? '' : 'primary'}" data-act="export-folder">${ex.folder ? 'Change' : 'Choose folder'}</button></span></div>
          <div class="row"><span>Subfolder</span><input type="text" value="${esc(ex.subfolder)}" data-change="subfolder" aria-label="Subfolder" maxlength="80" /></div>
          <div class="row"><span>Formats</span><span class="chips">${['md', 'json', 'csv']
            .map(
              (f) =>
                `<button class="pill" aria-pressed="${ex.formats[f]}" data-act="format" data-format="${f}">${f === 'md' ? 'Markdown' : f.toUpperCase()}</button>`,
            )
            .join('')}</span></div>
          <div class="row"><span>When the file exists</span><span class="seg">${[
            ['replace', 'Replace'],
            ['keep', 'Keep both'],
            ['skip', 'Skip'],
          ]
            .map(
              ([k, l]) =>
                `<button role="radio" aria-checked="${ex.conflict === k}" data-act="conflict" data-mode="${k}">${l}</button>`,
            )
            .join('')}</span></div>
        </section>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <section class="card"><h2>Preview · yesterday</h2>${
          ui.preview === null
            ? '<p class="muted small">Loading…</p>'
            : ui.preview.length
              ? ui.preview
                  .map(
                    (/** @type {Json} */ f) =>
                      `<div class="code-file">${esc(ex.subfolder)}/${esc(f.name)}</div><pre class="code">${esc(f.content)}</pre>`,
                  )
                  .join('')
              : '<p class="muted small">Choose at least one format.</p>'
        }</section>
        <section class="card flush"><h2>History</h2>${
          history.length
            ? history
                .map(
                  (/** @type {Json} */ r) =>
                    `<div class="row"><span class="label"><span>${esc(r.date)} · ${esc(r.reason)}</span><span class="small muted">${esc(r.message)}</span></span><span class="badge ${r.ok ? 'ok' : ''}">${r.ok ? 'Done' : 'Failed'}</span></div>`,
                )
                .join('')
            : '<div class="row"><span class="small muted">No exports yet. History keeps dates and file counts only.</span></div>'
        }</section>
      </div>
    </div>
  </div>`;
}

// ---------- Tracking & privacy ----------

function trackingPage() {
  const t = ui.state.tracking;
  const paused = t.pausedUntil && t.pausedUntil > Date.now();
  const status = t.status;
  const recent = ui.recent.filter(
    (/** @type {Json} */ a) =>
      a.identifier !== 'excluded' &&
      !t.excludedApps.some((/** @type {Json} */ x) => x.identifier === a.identifier),
  );
  return `<div class="page">
    <div class="head"><div><h1>Tracking &amp; privacy</h1><p class="lead">What this Mac records, and what it never does.</p></div>
      <button class="btn ${paused ? 'primary' : ''}" data-act="pause" data-minutes="${paused ? 0 : 60}">${paused ? 'Resume tracking' : 'Pause for 1 hour'}</button></div>
    <section class="card"><h2>Right now</h2>
      <p class="small">${
        status.paused
          ? `Paused (${esc(status.reason)}).`
          : status.front
            ? `Recording <strong>${esc(status.front.name)}</strong> as the app in front.`
            : 'Waiting for the first app switch.'
      } ${status.helper ? '' : '<span class="warn small">The app tracker is not running; it restarts automatically.</span>'}</p>
      <div class="tiles">
        <div class="tile"><strong>App in front</strong><span class="small">Recorded each time you switch apps. Needs no permission.</span></div>
        <div class="tile"><strong>No window titles</strong><span class="small">Only app names are recorded, never window titles, keystrokes or screen content.</span></div>
        <div class="tile"><strong>iPhone overlap</strong><span class="small">Screen Time may also report this Mac. Choose which copy counts in Devices &amp; sync.</span></div>
      </div>
    </section>
    <div class="grid">
      <section class="card flush"><h2>Recording</h2>
        <div class="row"><span class="label"><span>Stop counting when idle</span><span class="small muted">No keyboard or mouse input</span></span>
          <select data-change="idle" aria-label="Idle after">${[1, 2, 5, 10].map((m) => `<option value="${m}" ${m === t.idleMinutes ? 'selected' : ''}>After ${m} minute${m === 1 ? '' : 's'}</option>`).join('')}</select></div>
        <div class="row"><span class="label"><span>Count video and calls while idle</span><span class="small muted">When an app keeps the display awake.</span></span>${sw('Count video and calls while idle', t.countMedia, 'count-media')}</div>
        <div class="row"><span class="label"><span>Start at login</span><span class="small muted">Starts recording without opening the window.</span>${loginApproval(t)}</span>${sw('Start at login', t.startAtLogin, 'login', 'data-testid="login-switch"')}</div>
        <div class="row"><span class="label"><span>Show in menu bar</span><span class="small muted" data-testid="menu-bar-note">${t.menuBar ? "Today's total, pause and quit." : 'Recording runs with screentime.md in the Dock. Click it to see this window; quit with ⌘Q.'}</span></span>${sw('Show in menu bar', t.menuBar, 'menu-bar', 'data-testid="menu-bar-switch"')}</div>
      </section>
      <section class="card flush"><h2>Never track</h2>
        <div class="row"><span class="small muted">Time in these is recorded as “Excluded”, with no name. Private browser windows are never tracked.</span></div>
        ${t.excludedApps.map((/** @type {Json} */ a) => `<div class="row"><span class="label"><span>${esc(a.name)}</span><span class="small muted">App</span></span><button class="btn" data-act="include-app" data-id="${esc(a.identifier)}">Remove</button></div>`).join('')}
        ${t.excludedDomains.map((/** @type {string} */ d) => `<div class="row"><span class="label"><span>${esc(d)}</span><span class="small muted">Website</span></span><button class="btn" data-act="include-domain" data-domain="${esc(d)}">Remove</button></div>`).join('')}
        <div class="row"><select data-change="exclude-app" aria-label="Exclude an app"><option value="">Exclude an app used today…</option>${recent.map((/** @type {Json} */ a) => `<option value="${esc(a.identifier)}">${esc(a.name)}</option>`).join('')}</select>
          <form data-form="exclude-domain" style="display:flex;gap:6px"><input type="text" name="domain" placeholder="example.com" aria-label="Exclude a website" /><button class="btn" type="submit">Add site</button></form></div>
      </section>
    </div>
    <section class="card flush"><div class="row"><span class="label"><span>This Mac's data</span><span class="small muted">Stored on this Mac and in your sync folder. Exported notes are yours and are never deleted.</span></span>
      <span style="display:flex;gap:8px"><button class="btn" data-act="open-data">Show raw files</button>${
        ui.confirmDelete
          ? `<button class="btn danger" data-act="delete-data">Delete everything recorded on this Mac</button><button class="btn" data-act="cancel-delete">Cancel</button>`
          : `<button class="btn danger" data-act="ask-delete">Delete this Mac's data</button>`
      }</span></div></section>
  </div>`;
}

// ---------- Goals & nudges ----------

/** @param {number|null} m */
const goalOptions = (m) =>
  [null, 30, 60, 90, 120, 180, 240, 300, 360, 480]
    .map(
      (v) =>
        `<option value="${v ?? ''}" ${v === m ? 'selected' : ''}>${v === null ? 'No goal' : `${Math.floor(v / 60) ? `${Math.floor(v / 60)}h` : ''}${v % 60 ? ` ${v % 60}m` : ''}`.trim()}</option>`,
    )
    .join('');

function nudgesPage() {
  const n = ui.state.nudges;
  const paused = ui.state.tracking.pausedUntil && ui.state.tracking.pausedUntil > Date.now();
  const set = Object.entries(n.goals.categories);
  const free = n.categories.filter((/** @type {string} */ c) => !(c in n.goals.categories));
  return `<div class="page">
    <div class="head"><div><h1>Goals &amp; nudges</h1><p class="lead">Gentle notifications about your time on every device. Off until you turn them on.</p></div></div>
    ${paused ? '<div class="note small">Tracking is paused, so no goal alerts or summaries are sent until it resumes.</div>' : ''}
    ${n.notifyError ? `<div class="warn small">${esc(n.notifyError)} Allow notifications for screentime.md in System Settings › Notifications.</div>` : ''}
    <div class="grid">
      <section class="card flush" data-testid="weekly-card"><h2>Weekly summary</h2>
        <div class="row"><span class="label"><span>Weekly summary</span><span class="small muted">Monday at 9:00 (or when this Mac is next on): last week's daily average across all devices, the change from the week before and where the time went.</span></span>${sw('Weekly summary', n.weekly, 'weekly', 'data-testid="weekly-toggle"')}</div>
        <div class="row"><span class="label"><span>Preview</span><span class="small muted" data-testid="weekly-preview">${ui.weekly ? `<strong data-testid="weekly-preview-title">${esc(ui.weekly.title)}</strong> · ${esc(ui.weekly.body)}` : 'See what last week’s summary says.'}</span></span><button class="btn" data-act="weekly-preview" data-testid="weekly-preview-btn">Preview</button></div>
      </section>
      <section class="card flush" data-testid="goals-card"><h2>Daily goals</h2>
        <div class="row"><span class="small muted">One alert as you near a goal (80%) and one when you pass it, at most once a day each. Counts every device.</span></div>
        <div class="row"><span class="label"><span>All screen time</span></span><select data-change="goal-daily" aria-label="Daily goal" data-testid="goal-daily">${goalOptions(n.goals.dailyMinutes)}</select></div>
        ${set.map(([name, m]) => `<div class="row" data-testid="goal-category" data-name="${esc(name)}"><span class="label"><span>${esc(name)}</span><span class="small muted">Category</span></span><select data-change="goal-category" data-name="${esc(name)}" aria-label="${esc(name)} goal">${goalOptions(/** @type {number} */ (m))}</select></div>`).join('')}
        ${free.length ? `<div class="row stack"><span class="label"><span>Add a category goal</span><span class="small muted">Starts at 1 hour; change it above.</span></span><span class="chips">${free.map((/** @type {string} */ c) => `<button class="pill" data-act="goal-add" data-name="${esc(c)}" data-testid="goal-add-${esc(c.toLowerCase().replace(/[^a-z]+/g, '-'))}">+ ${esc(c)}</button>`).join('')}</span></div>` : ''}
      </section>
    </div>
    <section class="card" data-testid="goal-progress"><h2>Today</h2>${
      ui.progress.length
        ? ui.progress
            .map(
              (/** @type {Json} */ g) =>
                `<div class="list-item bar-item" data-testid="goal-row" data-state="${esc(g.state)}"><span class="what"><span>${esc(g.label)}</span><span class="share ${g.state}"><i data-share="${Math.min(1, g.pct / 100)}"></i></span></span><span class="num">${esc(g.time)} of ${esc(g.limit)}</span></div>`,
            )
            .join('')
        : '<p class="muted small">Set a goal to see today’s progress.</p>'
    }</section>
  </div>`;
}

// ---------- Pro ----------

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

function proPage() {
  const s = ui.state;
  const e = s.entitlement;
  const p = s.purchases;
  const { price, trial, ready, status: priceStatus } = storePlans(p);
  const rows = [
    ['Today, trends and every device', '✓', '✓'],
    ['Exports', '1 to try', 'Unlimited'],
    ['Daily or weekly schedule', '—', '✓'],
    ['JSON and CSV', 'Markdown', '✓'],
    ['Browser extension', '✓ free', '✓'],
  ];
  const status = e.pro
    ? `<section class="card" style="background:var(--ok-soft)"><h2 style="color:var(--ok)">Pro${e.plan ? ` · ${esc(e.plan[0].toUpperCase() + e.plan.slice(1))}` : ''}</h2><p class="small" data-testid="pro-status">Scheduled exports, every format and unlimited exports are on.${e.plan === 'lifetime' ? ' Yours for good.' : e.expiresAt ? ` Renews or ends ${esc(new Date(e.expiresAt).toLocaleDateString())}.` : ''}</p>
      <div style="display:flex;gap:8px">${e.plan === 'lifetime' ? '' : '<button class="btn" data-act="manage-subscription" data-testid="pro-manage">Manage subscription</button>'}<button class="btn" data-act="restore" data-testid="pro-restore" ${p.available ? '' : 'disabled'}>Restore purchases</button></div></section>`
    : '';
  /** @param {string} plan @param {string} every */
  const billed = (plan, every) => {
    const t = trial(plan);
    return t ? `${trialSpan(t)} free, then billed ${every}` : `Billed ${every}`;
  };
  const plans = [
    ['yearly', 'Yearly', billed('yearly', 'yearly')],
    ['weekly', 'Weekly', billed('weekly', 'weekly')],
    ['lifetime', 'Lifetime', 'Pay once, keep Pro forever'],
  ];
  return `<div class="page">
    <div class="head"><div><div class="eyebrow">screentime.md Pro</div><h1>Your screen time, kept every day</h1><p class="lead">One purchase covers your iPhone and this Mac.</p></div></div>
    ${status}
    <section class="card"><div class="compare"><div></div><div class="c muted">Free</div><div class="c" style="color:var(--accent)">Pro</div>${rows
      .map(
        ([l, f, pr]) =>
          `<div>${l}</div><div class="c muted">${f}</div><div class="c" style="font-weight:600;color:var(--accent)">${pr}</div>`,
      )
      .join('')}</div></section>
    ${
      e.pro && e.plan === 'lifetime'
        ? ''
        : `<section class="card"><h2>Plans</h2><div class="plans">${plans
            .map(
              ([k, name, sub]) =>
                `<div class="row" style="border:1px solid var(--border);border-radius:12px"><span class="label"><span>${name}</span><span class="small muted">${sub}</span></span><span style="display:flex;gap:10px;align-items:center"><span class="num">${esc(price(String(k)))}</span><button class="btn ${k === 'yearly' ? 'primary' : ''}" data-act="buy" data-plan="${k}" data-testid="pro-buy-${k}" ${ready && price(String(k)) ? '' : 'disabled'}>${k === 'lifetime' ? 'Buy' : trial(String(k)) ? 'Start free trial' : 'Subscribe'}</button></span></div>`,
            )
            .join('')}</div>
          ${p.available ? '' : `<p class="small muted">Purchases work in the Mac App Store version of screentime.md.</p>`}
          ${priceStatus('pro')}
          ${p.error && (p.loaded || !p.available) ? `<div class="warn small">${esc(p.error)}</div>` : ''}
          <div><button class="btn" data-act="restore" ${p.available ? '' : 'disabled'}>Restore purchases</button></div></section>`
    }
  </div>`;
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
    <div class="setup-col narrow">${setupIntro(2, 'What counts as screen time?', 'The defaults suit most people. You can change all of this later in Tracking &amp; privacy.')}</div>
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
            ? `<span class="label"><span>screentime.md Cloud is part of Pro</span><span class="small">Subscribed on your iPhone? Restore here, then type the code. Or unlock in the last step and join from Devices &amp; sync.</span></span>
               <button class="btn accent" data-act="setup-restore-here" data-testid="setup-cloud-restore" ${s.purchases.available ? '' : 'disabled'}>Restore purchase</button>`
            : `<span class="label"><span>Enter the code from your iPhone</span><span class="small">On your iPhone: Sync › screentime.md Cloud › Add a device. Valid for 15 minutes. End-to-end encrypted.</span></span>
               <form data-form="cloud-join" class="setup-join"><label><span class="small muted">Pairing code</span><input type="text" name="code" class="mono" placeholder="XXXX-XXXX-XXXX-XXXX" aria-label="Pairing code" maxlength="100" autocomplete="off" spellcheck="false" data-testid="setup-cloud-code" /></label><button class="btn accent" type="submit" data-testid="setup-cloud-join">Join</button></form>`
        : `<span class="label"><span>Only this Mac</span><span class="small">Overview shows this Mac alone. Add your iPhone any time in Devices &amp; sync.</span></span>`;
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
          ${ex.folder ? '' : '<div class="row"><span class="small muted">Without a folder, no notes are written. Choose one here or later in Export.</span></div>'}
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
  ui.page = 'overview';
  if (location.hash && location.hash !== '#overview') location.hash = '#overview';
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
  // Page data first: reading the folder updates what the state reports (downloads, problems).
  if (ui.page === 'devices' || ui.page === 'export') await loadDevices();
  ui.state = await api.state();
  if (ui.page === 'overview' && ui.span === 1) ui.overview = await api.overview(ui.date);
  if (ui.page === 'overview' && ui.span > 1)
    ui.period = await api.period(ui.date, ui.span, ui.filter);
  if (ui.page === 'sessions') ui.sessions = await api.sessions(ui.date);
  if (ui.page === 'app' && ui.app)
    ui.appData = await api.app(ui.app, ui.date, ui.appSpan, ui.filter);
  if (ui.page === 'export') ui.preview = await api.preview();
  if (ui.page === 'tracking') ui.recent = await api.recentApps();
  if (ui.page === 'nudges') ui.progress = await api.goalProgress();
}

function render() {
  if (!ui.state) return;
  const pages = /** @type {Record<string,()=>string>} */ ({
    overview: overviewPage,
    sessions: sessionsPage,
    app: appPage,
    devices: devicesPage,
    export: exportPage,
    tracking: trackingPage,
    nudges: nudgesPage,
    pro: proPage,
  });
  const keep =
    document.activeElement instanceof HTMLInputElement
      ? document.activeElement.dataset.change
      : null;
  const mode = screen(ui.state);
  // Setup and the unlock screen fill the window: no sidebar, nothing behind them.
  document.body.dataset.screen = mode;
  if (mode !== 'app') {
    main.innerHTML = setupScreen(mode);
    if (keep)
      /** @type {HTMLElement|null} */ (main.querySelector(`[data-change="${keep}"]`))?.focus();
    return;
  }
  main.innerHTML = (pages[ui.page] ?? overviewPage)();
  placeBars();
  void fillIcons();
  for (const a of document.querySelectorAll('[data-nav]'))
    (a.toggleAttribute('aria-current', a.getAttribute('data-nav') === ui.page),
      a.setAttribute('aria-current', a.getAttribute('data-nav') === ui.page ? 'page' : 'false'));
  const s = ui.state;
  const problem = s.sync.folder && s.sync.health.state !== 'ok' && s.sync.health.state !== 'none';
  syncEl.innerHTML = s.sync.cloud.on
    ? s.sync.cloud.error || !s.sync.cloud.pro
      ? `<strong><span class="dot warn"></span>Cloud sync problem</strong><span class="muted">${esc(s.sync.cloud.pro ? s.sync.cloud.error : 'Pro has ended')}</span>`
      : `<strong><span class="dot"></span>Syncing</strong><span class="muted">screentime.md Cloud</span>`
    : !s.sync.folder
      ? `<strong><span class="dot off"></span>This Mac only</strong><span class="muted">Set up sync</span>`
      : problem
        ? `<strong><span class="dot warn"></span>Sync folder problem</strong><span class="muted">${esc(s.sync.folder.path.split('/').pop())}</span>`
        : `<strong><span class="dot"></span>Syncing</strong><span class="muted">${s.sync.downloading ? `${s.sync.downloading} downloading from iCloud` : esc(s.sync.folder.path.split('/').pop())}</span>`;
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

document.addEventListener('click', (event) => {
  const el = /** @type {HTMLElement|null} */ (
    /** @type {HTMLElement} */ (event.target).closest('[data-act]')
  );
  if (!el || el.hasAttribute('disabled')) return;
  const d = el.dataset;
  const s = ui.state;
  // Typing in a row's rename form doesn't open the app.
  if (d.act === 'open-app' && /** @type {HTMLElement} */ (event.target).closest('form, input'))
    return;
  switch (d.act) {
    case 'open-app': {
      const params = new URLSearchParams({ name: d.name ?? '', id: d.id ?? '' });
      location.hash = `app?${params}`;
      return;
    }
    case 'app-back':
      return ui.appBack ? history.back() : void (location.hash = 'overview');
    case 'app-span':
      ui.appSpan = Number(d.n) === 7 ? 7 : 30;
      return void refresh();
    case 'app-day':
      ui.date = d.date ?? today();
      return void refresh();
    case 'metric':
      ui.metric = d.key === 'running' ? 'running' : 'focused';
      return render();
    case 'filter':
      ui.filter = d.key ?? 'all';
      return ui.span > 1 || ui.page === 'app' ? void refresh() : render();
    case 'day': {
      const step = ui.page === 'overview' ? ui.span : 1;
      ui.date = d.n === '0' ? today() : shift(ui.date, Number(d.n) * step);
      if (ui.date > today()) ui.date = today();
      ui.sessionLimit = 200;
      return void refresh();
    }
    case 'span':
      ui.span = Number(d.n) || 1;
      return void refresh();
    case 'open-day':
      ui.span = 1;
      ui.date = d.date ?? today();
      if (ui.page !== 'overview') return void (location.hash = 'overview');
      return void refresh();
    case 'session-app':
      ui.sessionApp = d.id || null;
      ui.sessionLimit = 200;
      return render();
    case 'more-sessions':
      ui.sessionLimit += 200;
      return render();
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
      ui.cloudConfirm = d.act === 'cloud-ask-leave' ? 'leave' : 'destroy';
      return render();
    case 'cloud-cancel':
      ui.cloudConfirm = '';
      return render();
    case 'cloud-leave':
    case 'cloud-destroy': {
      const everything = d.act === 'cloud-destroy';
      ui.cloudConfirm = '';
      ui.cloudLink = null;
      ui.cloudRecovery = null;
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
    case 'goal-add':
      return void act({ type: 'goalCategory', name: d.name, minutes: 60 });
    case 'weekly':
      return void act({ type: 'weeklySummary', on: !s.nudges.weekly });
    case 'weekly-preview':
      return void api.weeklyPreview().then((/** @type {Json} */ w) => {
        ui.weekly = w;
        render();
      });
    case 'export-folder':
      return void run(api.chooseExportFolder());
    case 'open-export':
      return void run(api.openExportFolder());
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
      return void act({ type: 'exportLayout', layout: d.layout });
    case 'include-device': {
      const ids = ui.devices.map((/** @type {Json} */ x) => x.info.id);
      const current = s.export.devices ?? ids;
      const next = current.includes(d.id)
        ? current.filter((/** @type {string} */ x) => x !== d.id)
        : [...current, d.id];
      return void act({ type: 'exportDevices', devices: next.length === ids.length ? null : next });
    }
    case 'format':
      return void act({
        type: 'exportFormat',
        format: d.format,
        on: !s.export.formats[d.format ?? ''],
      });
    case 'conflict':
      return void act({ type: 'exportConflict', mode: d.mode });
    case 'sched-toggle':
      return void act({
        type: 'schedule',
        patch: { [d.key ?? '']: !s.export.schedule[d.key ?? ''] },
      });
    case 'sched':
      return void act({ type: 'schedule', patch: { [d.key ?? '']: d.value } });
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
    case 'pause':
      return void act(
        { type: 'pause', minutes: Number(d.minutes) },
        Number(d.minutes) ? 'Paused for 1 hour.' : 'Tracking resumed.',
      );
    case 'count-media':
      return void act({ type: 'countMedia', on: !s.tracking.countMedia });
    case 'login':
      return void act({ type: 'startAtLogin', on: !s.tracking.startAtLogin });
    case 'menu-bar':
      return void act({ type: 'menuBar', on: !s.tracking.menuBar });
    case 'include-app':
      return void act({ type: 'includeApp', identifier: d.id });
    case 'include-domain':
      return void act({ type: 'includeDomain', domain: d.domain });
    case 'open-data':
      return void run(api.openData());
    case 'ask-delete':
      ui.confirmDelete = true;
      return render();
    case 'cancel-delete':
      ui.confirmDelete = false;
      return render();
    case 'delete-data':
      ui.confirmDelete = false;
      return void run(api.deleteData(), "This Mac's recorded data was deleted.");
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

document.addEventListener('keydown', (event) => {
  const el = /** @type {HTMLElement} */ (event.target);
  if ((event.key === 'Enter' || event.key === ' ') && el.dataset?.act === 'open-app') {
    event.preventDefault();
    el.click();
  }
});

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
  if (kind === 'subfolder') return void act({ type: 'exportSubfolder', name: el.value });
  if (kind === 'idle') return void act({ type: 'idle', minutes: Number(el.value) });
  if (kind === 'weekday')
    return void act({ type: 'schedule', patch: { weekday: Number(el.value) } });
  if (kind === 'sched-num')
    return void act({
      type: 'schedule',
      patch: { [el.dataset.key ?? '']: el.value === '' ? null : Number(el.value) },
    });
  if (kind === 'sched-text' && el.value)
    return void act({ type: 'schedule', patch: { [el.dataset.key ?? '']: el.value } });
  if (kind === 'time') {
    const [h = 0, m = 0] = el.value.split(':').map(Number);
    return void act({ type: 'schedule', patch: { minuteOfDay: h * 60 + m } });
  }
  if (kind === 'goal-daily')
    return void act({ type: 'goalDaily', minutes: el.value ? Number(el.value) : null });
  if (kind === 'goal-category')
    return void act({
      type: 'goalCategory',
      name: el.dataset.name,
      minutes: el.value ? Number(el.value) : null,
    });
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
  if (form.dataset.form !== 'exclude-domain') return;
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (form.elements.namedItem('domain'));
  void act({ type: 'excludeDomain', domain: input.value }, 'Website excluded.');
});

/** Whether a page was shown before: an app page opened first has nothing to go back to. */
let routed = false;
function route() {
  const [page = '', query = ''] = (location.hash.replace('#', '') || 'overview').split('?');
  const from = ui.page;
  if (page === 'app') {
    const q = new URLSearchParams(query);
    const name = q.get('name') ?? '';
    const identifier = q.get('id') ?? '';
    const same = ui.app && ui.app.name === name && ui.app.identifier === identifier;
    if (!same) ui.appData = null;
    // Back returns to the page the app was opened from (another app counts too).
    if (from !== 'app' || !same) ui.appBack = routed ? from : null;
    ui.app = name || identifier ? { name, identifier } : null;
  }
  ui.page = ['overview', 'sessions', 'devices', 'export', 'tracking', 'nudges', 'pro'].includes(
    page,
  )
    ? page
    : page === 'app' && ui.app
      ? 'app'
      : 'overview';
  routed = true;
  ui.preview = null;
  main.scrollTop = 0;
  void refresh();
  main.focus();
}
window.addEventListener('hashchange', route);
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
route();
