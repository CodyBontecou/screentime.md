import { APP_STORE_URL, installedBrowserName, isLinked } from './lib/onboarding.js';
import { STATE_KEY } from './lib/runtime.js';
import { TARGET } from './lib/target.js';

const api = /** @type {typeof chrome} */ (
  /** @type {{browser?:unknown}} */ (globalThis).browser ?? globalThis.chrome
);

/** @param {string} id */
function el(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node;
}

const name = installedBrowserName(
  TARGET,
  /** @type {Parameters<typeof installedBrowserName>[1]} */ (globalThis.navigator),
);
el('installed-text').textContent = `Installed in ${name ?? 'your browser'}`;
/** @type {HTMLAnchorElement} */ (el('app-store')).href = APP_STORE_URL;
if (TARGET === 'safari') {
  el('pin-hint').textContent = 'It sits in Safari’s toolbar, next to the address bar.';
}

/** @param {boolean} linked */
function render(linked) {
  el('steps').hidden = linked;
  el('linked').hidden = !linked;
  el('headline').textContent = linked
    ? 'Linked to the screentime.md app on this Mac'
    : 'Now link it to the screentime.md app on this Mac';
}

// Reads the stored state directly (no message to the background), and follows it while the tab
// stays open, so linking from the popup updates this page.
void api.storage.local
  .get(STATE_KEY)
  .then((items) => render(isLinked(items[STATE_KEY])))
  .catch(() => render(false));
api.storage.onChanged.addListener((changes, area) => {
  const change = changes[STATE_KEY];
  if (area === 'local' && change) render(isLinked(change.newValue));
});
