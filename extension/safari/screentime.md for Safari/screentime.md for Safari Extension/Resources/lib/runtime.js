import { createBridge } from './bridge.js';
import { domainOf } from './domain.js';
import { WELCOME_PAGE } from './onboarding.js';
import { TARGET } from './target.js';
import { IDLE_SECONDS, createTracker } from './tracker.js';

/** @typedef {import('./tracker.js').RawFront} RawFront */
/** @typedef {import('./tracker.js').BrowserInfo} BrowserInfo */

export const ALARM = 'checkpoint';
/** Storage key of the tracker state (the welcome page reads it to see whether it's linked). */
export const STATE_KEY = 'state';

/** Name the browser. One Chromium build serves Chrome, Edge and Brave.
 * @param {string} target @param {{userAgent?:string,brave?:unknown}|undefined} nav
 * @returns {BrowserInfo} */
export function detectBrowser(target, nav) {
  if (target === 'firefox') return { id: 'firefox', name: 'Firefox' };
  if (target === 'safari') return { id: 'safari', name: 'Safari' };
  const ua = nav?.userAgent ?? '';
  if (/\bEdg\//.test(ua)) return { id: 'edge', name: 'Edge' };
  if (nav?.brave) return { id: 'brave', name: 'Brave' };
  if (/\bOPR\//.test(ua)) return { id: 'opera', name: 'Opera' };
  return { id: 'chrome', name: 'Chrome' };
}

/** @typedef {{type:'view'}|{type:'status'}|{type:'pause-site',domain:string}|{type:'resume-site',domain:string}|{type:'never-track',domain:string}|{type:'allow-track',domain:string}|{type:'pair',code:string}|{type:'unlink'}|{type:'export'}} Message */

/** Register every listener synchronously (MV3 service workers only get events for listeners
 * added on the first turn) and start tracking.
 * @param {typeof chrome} api
 * @param {{fetch:typeof fetch,now:()=>number,browser?:BrowserInfo}} deps */
export function startExtension(api, deps) {
  const browser =
    deps.browser ??
    detectBrowser(TARGET, /** @type {{userAgent?:string,brave?:unknown}} */ (globalThis.navigator));
  const bridge = createBridge({ fetch: deps.fetch });
  const idleApi = /** @type {typeof chrome.idle|undefined} */ (api.idle);
  const tracker = createTracker({
    now: deps.now,
    bridge,
    browser,
    storage: {
      load: async () => (await api.storage.local.get(STATE_KEY))[STATE_KEY],
      save: (state) => api.storage.local.set({ [STATE_KEY]: state }),
    },
  });

  /** @param {{idle?:string,windowId?:number}} hint @returns {Promise<RawFront>} */
  async function readFront(hint) {
    // Safari has no idle API; there, window focus and the 1-minute gap check stop the count.
    const idle = hint.idle ?? (idleApi ? await idleApi.queryState(IDLE_SECONDS) : 'active');
    if (idle === 'locked') return { domain: null, reason: 'locked' };
    if (idle !== 'active') return { domain: null, reason: 'idle' };
    if (hint.windowId === api.windows.WINDOW_ID_NONE) return { domain: null, reason: 'blur' };
    /** @type {chrome.windows.Window|null} */
    let win;
    if (hint.windowId !== undefined) {
      // A window the extension may not see (private, with incognito not allowed) fails here.
      win = await api.windows.get(hint.windowId).catch(() => null);
      if (!win) return { domain: null, reason: 'private' };
    } else {
      win = await api.windows
        .getLastFocused({ windowTypes: ['normal', 'popup'] })
        .catch(() => null);
      if (!win || !win.focused) return { domain: null, reason: 'blur' };
    }
    if (win.incognito) return { domain: null, reason: 'private' };
    if (win.id === undefined) return { domain: null, reason: 'no-tab' };
    const [tab] = await api.tabs.query({ active: true, windowId: win.id });
    if (!tab) return { domain: null, reason: 'no-tab' };
    if (tab.incognito) return { domain: null, reason: 'private' };
    const domain = domainOf(tab.url ?? tab.pendingUrl);
    return domain ? { domain } : { domain: null, reason: 'not-web' };
  }

  /** @param {{idle?:string,windowId?:number}} [hint] */
  async function refresh(hint = {}) {
    const time = deps.now();
    const raw = await readFront(hint).catch(
      () => /** @type {RawFront} */ ({ domain: null, reason: 'no-tab' }),
    );
    await tracker.observe(raw, time);
  }

  async function ensureAlarm() {
    const existing = await api.alarms.get(ALARM);
    if (!existing) await api.alarms.create(ALARM, { periodInMinutes: 1 });
  }

  /** @param {Message} msg */
  async function handle(msg) {
    switch (msg.type) {
      case 'view':
        await refresh();
        return tracker.view();
      case 'status': {
        const status = await bridge.status();
        const view = await tracker.view();
        // The app answered and this browser is paired: send what waited while it was closed.
        if (status.ok && view.linked) await tracker.flush();
        return { status, linked: (await tracker.view()).linked };
      }
      case 'pause-site':
        return tracker.pauseSite(msg.domain);
      case 'resume-site':
        return tracker.resumeSite(msg.domain);
      case 'never-track':
        return tracker.neverTrack(msg.domain);
      case 'allow-track':
        return tracker.allowTrack(msg.domain);
      case 'pair':
        return tracker.pair(msg.code);
      case 'unlink':
        return tracker.unlink();
      case 'export':
        return tracker.exportData();
      default:
        return { error: 'unknown message' };
    }
  }

  api.tabs.onActivated.addListener(() => void refresh());
  api.tabs.onUpdated.addListener((_id, change, tab) => {
    if (tab.active && (change.url !== undefined || change.status === 'complete')) void refresh();
  });
  api.windows.onFocusChanged.addListener((windowId) => void refresh({ windowId }));
  idleApi?.onStateChanged.addListener((idle) => void refresh({ idle }));
  api.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void refresh().then(() => tracker.checkpoint());
  });
  api.runtime.onStartup.addListener(() => {
    void tracker.startup().then(() => refresh());
  });
  api.runtime.onInstalled.addListener((details) => {
    void ensureAlarm();
    // First install only: an update or a browser update must not reopen it.
    if (details.reason === 'install') {
      void api.tabs.create({ url: api.runtime.getURL(WELCOME_PAGE) }).catch(() => {});
    }
  });
  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== api.runtime.id) return false;
    handle(/** @type {Message} */ (msg)).then(sendResponse, (error) =>
      sendResponse({ error: String(error) }),
    );
    return true;
  });

  idleApi?.setDetectionInterval(IDLE_SECONDS);
  const ready = Promise.all([ensureAlarm(), refresh()]).then(() => undefined);
  return { tracker, refresh, handle, ready, browser };
}
