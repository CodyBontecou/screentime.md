/** First-run onboarding: the welcome tab opened on install and the links it shares with the popup. */

/** The extension page opened once, on first install. */
export const WELCOME_PAGE = 'welcome.html';

/** The screentime.md Mac app on the Mac App Store. */
export const APP_STORE_URL = 'https://apps.apple.com/app/id6841074668';

/** The browser's name for "Installed in …", or null when it can't be told apart reliably (then
 * the page says "your browser"). Unlike `detectBrowser`, which needs an id for every Chromium
 * build, this names Chrome only when the browser says it is Google Chrome, so Arc, Vivaldi and
 * other Chromium builds aren't called Chrome.
 * @param {string} target
 * @param {{userAgent?:string,brave?:unknown,userAgentData?:{brands?:{brand:string}[]}}|undefined} nav
 * @returns {string|null} */
export function installedBrowserName(target, nav) {
  if (target === 'firefox') return 'Firefox';
  if (target === 'safari') return 'Safari';
  const ua = nav?.userAgent ?? '';
  const brands = (nav?.userAgentData?.brands ?? []).map((b) => b.brand);
  if (/\bEdg\//.test(ua) || brands.includes('Microsoft Edge')) return 'Edge';
  if (nav?.brave || brands.includes('Brave')) return 'Brave';
  if (/\bOPR\//.test(ua) || brands.includes('Opera')) return 'Opera';
  if (brands.includes('Google Chrome')) return 'Chrome';
  return null;
}

/** Whether stored extension state is linked to the desktop app (it holds a token).
 * @param {unknown} state */
export function isLinked(state) {
  const token = /** @type {{token?:unknown}|null|undefined} */ (state)?.token;
  return typeof token === 'string' && token.length > 0;
}
