/** Login item and Dock rules, kept free of Electron so they can be tested. */

/** How long after the user logs in a launch still counts as "opened at login". */
export const loginWindowMs = 2 * 60000;

/** What to do with the login item: register (true), unregister (false) or nothing (null).
 * screentime.md is registered only after setup, and only when the user turned it on, so macOS
 * never shows its "login item added" notice before the user agreed to it.
 * @param {{onboarded:boolean,tracking:{startAtLogin:boolean}}} settings
 * @param {boolean} registered whether macOS has it as a login item now */
export function loginItemChange(settings, registered) {
  const wanted = settings.onboarded && settings.tracking.startAtLogin;
  return wanted === registered ? null : wanted;
}

/** Whether macOS opened the app at login, not the user. `wasOpenedAtLogin` may stay false for
 * apps registered with SMAppService (the default since macOS 13), so a launch shortly after
 * the user logged in counts too, when the login item is enabled.
 * @param {{wasOpenedAtLogin:boolean,status?:string,openAtLogin:boolean}} item
 *   `app.getLoginItemSettings()`
 * @param {number|null} sinceLoginMs time since the user logged in, null when unknown */
export function openedAtLogin(item, sinceLoginMs) {
  if (item.wasOpenedAtLogin) return true;
  const enabled = item.status ? item.status === 'enabled' : item.openAtLogin;
  return enabled && sinceLoginMs !== null && sinceLoginMs >= 0 && sinceLoginMs <= loginWindowMs;
}

/** The Dock icon shows while the window is open, and always when there is no menu bar item:
 * the app never records with nothing of it on screen. `windowVisible` is null before the window
 * exists (at launch): then the Dock is left as it is (null), unless it must show.
 * @param {{windowVisible:boolean|null,menuBar:boolean}} state @returns {boolean|null} */
export function dockVisible(state) {
  if (!state.menuBar) return true;
  return state.windowVisible;
}
