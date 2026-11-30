import { dayKey } from './lib/day.js';
import { formatDuration } from './lib/format.js';
import { APP_STORE_URL } from './lib/onboarding.js';
import { popupState } from './lib/popup-state.js';

/** @typedef {Awaited<ReturnType<import('./lib/tracker.js').Tracker['view']>>} View */
/** @typedef {import('./lib/runtime.js').Message} Message */

const api = /** @type {typeof chrome} */ (
  /** @type {{browser?:unknown}} */ (globalThis).browser ?? globalThis.chrome
);

/** @param {string} id */
function el(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node;
}

/** @template T @param {Message} msg @returns {Promise<T>} */
async function send(msg) {
  return /** @type {T} */ (await api.runtime.sendMessage(msg));
}

/** @type {View|null} */
let view = null;
/** @type {{ok:boolean,pairing?:boolean}|null} */
let status = null;
/** This popup just linked the browser: show the one-time confirmation until it closes. */
let justLinked = false;

function renderMain() {
  if (!view) return;
  const { current } = view;
  const hasSite = current.domain !== null;
  el('site-name').textContent = hasSite ? current.domain : 'Not a website';
  el('site-label').textContent =
    current.status === 'inactive' ? 'Not tracking right now' : 'On this site now';
  /** @type {Record<string, string>} */
  const timeLabel = { paused: 'paused', excluded: 'not tracked' };
  el('site-time').textContent = hasSite
    ? (timeLabel[current.status] ?? formatDuration(current.todayMs))
    : '';

  const toggle = /** @type {HTMLButtonElement} */ (el('site-toggle'));
  const never = /** @type {HTMLButtonElement} */ (el('site-never'));
  toggle.hidden = !hasSite;
  never.hidden = !hasSite || current.status === 'excluded';
  toggle.classList.toggle('btn-dark', current.status === 'paused');
  if (current.status === 'paused') {
    toggle.textContent = `Resume tracking on ${current.domain}`;
  } else if (current.status === 'excluded') {
    toggle.textContent = current.excludedByApp
      ? 'Not tracked (set in the desktop app)'
      : 'Track this site again';
  } else {
    toggle.textContent = 'Pause on this site for 1 hour';
  }
  toggle.disabled = current.status === 'excluded' && current.excludedByApp;

  el('today-title').textContent = `Today in ${view.browser.name}`;
  el('today-total').textContent = formatDuration(view.todayMs);
  const list = el('sites');
  list.replaceChildren();
  const max = view.top[0]?.ms ?? 1;
  for (const site of view.top) {
    const li = document.createElement('li');
    const line = document.createElement('span');
    line.className = 'line';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = site.domain;
    const time = document.createElement('span');
    time.className = 'time mono';
    time.textContent = formatDuration(site.ms);
    line.append(name, time);
    const bar = document.createElement('span');
    bar.className = 'bar';
    const fill = document.createElement('span');
    fill.style.width = `${Math.max(2, Math.round((site.ms / max) * 100))}%`;
    bar.append(fill);
    li.append(line, bar);
    list.append(li);
  }
  renderLink();
}

function renderLink() {
  if (!view) return;
  const ui = popupState(view, status, justLinked);
  const badge = el('badge');
  badge.textContent = ui.badge;
  badge.classList.toggle('linked', ui.badgeLinked);

  el('pair-view').hidden = !ui.pairing;
  el('counting').hidden = !ui.counting;
  el('counting-site').textContent = view.current.domain ?? '';
  el('counting-time').textContent = formatDuration(view.current.todayMs);
  el('pair-footer').hidden = !ui.pairing;
  el('site-card').hidden = !ui.siteCard;
  el('today-row').hidden = !ui.today;
  el('sites').hidden = !ui.today;
  el('sites-empty').hidden = !ui.today || view.top.length > 0;
  el('note-just-linked').hidden = !ui.justLinked;
  el('note-linked').hidden = !ui.linkedNote;
  el('standalone').hidden = !ui.standalone;
  el('standalone-note').textContent = ui.standaloneText;
  el('download-footer').hidden = !ui.downloadFooter;
  el('unlink').hidden = !ui.unlink;
}

function renderExcluded() {
  if (!view) return;
  const list = el('excluded-list');
  list.replaceChildren();
  for (const domain of view.excluded) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = domain;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-btn accent';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => void act({ type: 'allow-track', domain }));
    li.append(name, remove);
    list.append(li);
  }
  if (view.excluded.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted small';
    li.textContent = 'No sites yet.';
    list.append(li);
  }
  const remote = el('remote-list');
  remote.replaceChildren();
  for (const domain of view.remoteExcluded) {
    const li = document.createElement('li');
    li.textContent = domain;
    remote.append(li);
  }
  el('remote-block').hidden = view.remoteExcluded.length === 0;
}

async function load() {
  view = await send({ type: 'view' });
  renderMain();
  renderExcluded();
}

/** @param {Message} msg */
async function act(msg) {
  await send(msg);
  await load();
}

async function checkStatus() {
  const res = /** @type {{status:{ok:boolean,pairing?:boolean},linked:boolean}} */ (
    await send({ type: 'status' })
  );
  status = res.status;
  // The status check also syncs with the app (sends sessions, fetches the app's exclusions),
  // so reload the whole view rather than just the linked flag.
  if (res.status.ok && res.linked) await load();
  else if (view) view = { ...view, linked: res.linked };
  renderLink();
}

async function download() {
  const data = await send({ type: 'export' });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `screentime-sites-${dayKey(Date.now())}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

el('site-toggle').addEventListener('click', () => {
  const current = view?.current;
  if (!current?.domain) return;
  if (current.status === 'paused') void act({ type: 'resume-site', domain: current.domain });
  else if (current.status === 'excluded') void act({ type: 'allow-track', domain: current.domain });
  else void act({ type: 'pause-site', domain: current.domain });
});
el('site-never').addEventListener('click', () => {
  const domain = view?.current.domain;
  if (domain) void act({ type: 'never-track', domain });
});
el('download').addEventListener('click', () => void download());
el('download-footer').addEventListener('click', () => void download());
el('open-excluded').addEventListener('click', () => {
  el('main').hidden = true;
  el('excluded-view').hidden = false;
});
el('back').addEventListener('click', () => {
  el('excluded-view').hidden = true;
  el('main').hidden = false;
});
el('unlink').addEventListener('click', () => {
  void act({ type: 'unlink' }).then(checkStatus);
});

el('add-excluded').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (el('excluded-input'));
  void send({ type: 'never-track', domain: input.value }).then(async (ok) => {
    el('excluded-error').textContent = ok ? '' : 'Enter a site like example.com.';
    if (ok) input.value = '';
    await load();
  });
});

el('pair').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ (el('pair-code'));
  const submit = /** @type {HTMLButtonElement} */ (el('pair-submit'));
  submit.disabled = true;
  void send({ type: 'pair', code: input.value })
    .then(async (res) => {
      const result = /** @type {{ok:boolean,error?:string}} */ (res);
      /** @type {Record<string, string>} */
      const errors = {
        invalid: 'Type the 6 digits shown in the app.',
        rejected: 'That code didn’t work. Codes last 5 minutes; get a new one in the app.',
        unreachable: 'The desktop app stopped answering. Open it and try again.',
      };
      el('pair-error').textContent = result.ok ? '' : (errors[result.error ?? ''] ?? 'Failed.');
      if (result.ok) {
        input.value = '';
        justLinked = true;
      }
      // After a wrong code, select it so typing the next one replaces it.
      else input.select();
      await load();
      await checkStatus();
    })
    .finally(() => {
      submit.disabled = false;
    });
});

/** @type {HTMLAnchorElement} */ (el('get-mac-app')).href = APP_STORE_URL;

void load().then(checkStatus);
