import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { hostname, uptime, userInfo } from 'node:os';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dateKey, localDays, localHourSlots } from '../shared/core/days.js';
import { formatMinutes } from '../shared/core/summary.js';
import { categories } from '../shared/core/categories.js';
import { goalStatus, parseGoals } from '../shared/core/insights.js';
import { deviceId } from '../shared/core/sync.js';
import {
  cadenceLabel,
  failedDays,
  nextOccurrence,
  occurrenceDays,
  windowLabel,
} from '../shared/core/schedule.js';
import { exportTarget, settingsChange } from './actions.js';
import { Bridge, bridgePort } from './bridge.js';
import { Cloud } from './cloud.js';
import { DeviceFiles, withFolder } from './devices.js';
import { Downloads } from './icloud.js';
import { Icons } from './icons.js';
import { dockVisible, loginItemChange, openedAtLogin } from './login.js';
import { mergedAliases, renamed } from './names.js';
import { goalAlerts, weekOf, weeklyDue, weeklyNotice } from './nudges.js';
import { Exporter, exportFiles } from './exporter.js';
import { firstAutomationView } from './automations.js';
import { nextRun } from '../shared/core/automations.js';
import { Purchases } from './purchases.js';
import { clipToActive, SiteStore } from './sites.js';
import { MyselfDesktop, MyselfError } from './myselfmd.js';
import { historyStart } from '../shared/core/myselfmd.js';
import { defaultDesktopSettings, readText, removeDir, SettingsStore } from './store.js';
import { Tracker } from './tracker.js';
import { appView, freshness, overviewView, periodView, sessionsView } from './views.js';
import { viewOnlyDevices } from '../shared/core/multi-device.js';
import {
  applyDeviceAction,
  keepsDay,
  managedDevices,
  mergeDeviceChoices,
  nicknames,
  parseDeviceAction,
  visibleDays,
} from '../shared/core/device-list.js';
import { extensionLinks, icloudChoice, legalLinks, syncFolderName } from './setup.js';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');
const rendererRoot = join(appRoot, 'renderer');
const sharedRoot = join(appRoot, 'shared');
const helper = app.isPackaged
  ? join(process.resourcesPath, 'frontmost')
  : join(appRoot, 'build', 'native', 'frontmost');
const trayIcon = app.isPackaged
  ? join(process.resourcesPath, 'trayTemplate.png')
  : join(appRoot, 'build', 'trayTemplate.png');

app.setName('screentime.md');
// `--data-dir=<path>` keeps a test run's data out of the real app's folder.
const dataArg = process.argv.find((a) => a.startsWith('--data-dir='));
if (dataArg && !process.mas) app.setPath('userData', dataArg.slice('--data-dir='.length));
/** Test-only switches (ignored in the Mac App Store build): `--icloud-root=<dir>` stands in for
 * iCloud Drive, `--pick-folder=<dir>` answers folder dialogs, `--notify-log=<file>` writes
 * notifications to a file instead of showing them. @param {string} name */
const devArg = (name) =>
  process.mas
    ? null
    : (process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null);
if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

/** "Codys-MacBook-Pro.local" → "Codys MacBook Pro". */
const computerName = () =>
  hostname()
    .replace(/\.local$/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'Mac';

const dataDir = app.getPath('userData');
const store = new SettingsStore(
  dataDir,
  defaultDesktopSettings(deviceId(computerName(), randomBytes(4).toString('hex')), computerName()),
);
/** @type {BrowserWindow|null} */
let win = null;
/** @type {Tray|null} */
let tray = null;
let quitting = false;

const settings = () => store.value;
const device = () => ({
  id: settings().device.id,
  name: settings().device.name,
  platform: /** @type {const} */ ('macos'),
  kind: /** @type {const} */ ('computer'),
});
const excludedApps = () => new Set(settings().tracking.excludedApps.map((a) => a.identifier));
const excludedDomains = () => new Set(settings().tracking.excludedDomains);

const tracker = new Tracker({
  dir: join(dataDir, 'events'),
  helper,
  power: powerMonitor,
  idleMinutes: () => settings().tracking.idleMinutes,
  countMedia: () => settings().tracking.countMedia,
  pausedUntil: () => settings().tracking.pausedUntil,
});
const sites = new SiteStore(dataDir);
const downloads = new Downloads({ helper });
const icons = new Icons({ helper });
const cloudBase = devArg('cloud-base');
const cloud = new Cloud({
  dir: dataDir,
  ...(cloudBase ? { base: cloudBase } : {}),
  ownId: () => settings().device.id,
  pro: () => settings().entitlement.pro,
  proof: () => purchases.proof(),
  settings: () => settings().sync.cloud,
  save: async (change) => void (await store.update((s) => change(s.sync.cloud))),
  // Test runs (`--cloud-base`) keep the key in the data folder, without Keychain prompts.
  safe: cloudBase ? null : safeStorage,
});
const files = new DeviceFiles({
  dir: dataDir,
  device,
  // With screentime.md Cloud on, the sync folder is its private mirror.
  folder: () => (cloud.on ? cloud.folder() : settings().sync.folder),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  downloads,
  keeps: (date) => keepsDay(aliasCache.choices, settings().device.id, date),
});

/** This Mac's own names, validated (an empty name clears one set on another device). */
function ownNames() {
  const n = settings().names;
  /** @type {Record<string,string>} */
  const aliases = {};
  for (const [k, v] of Object.entries(n.aliases ?? {}).slice(0, 500))
    if (k.length <= 512 && typeof v === 'string') aliases[k] = v.trim().slice(0, 80);
  /** @type {Record<string,string>} */
  const times = {};
  for (const [k, v] of Object.entries(n.times ?? {}))
    if (k in aliases && typeof v === 'string' && Number.isFinite(Date.parse(v))) times[k] = v;
  return { aliases, times, updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : '' };
}

/** Names and device choices from every device, read from the sync folder at most every 15 s. */
let aliasCache = {
  at: 0,
  value: /** @type {Record<string,string>} */ ({}),
  choices: /** @type {import('../shared/core/device-list.js').DeviceChoices} */ ({}),
};
async function shared(fresh = false) {
  if (!fresh && Date.now() - aliasCache.at < 15000) return aliasCache;
  const others = await files.otherSettings().catch(() => []);
  aliasCache = {
    at: Date.now(),
    value: mergedAliases(ownNames(), others),
    choices: mergeDeviceChoices([...others.map((o) => o.devices), settings().devices]),
  };
  return aliasCache;
}
async function aliases(fresh = false) {
  return (await shared(fresh)).value;
}
/** Nicknames, archive and deleted files for every device (shared/core/device-list.js). */
async function deviceChoices(fresh = false) {
  return (await shared(fresh)).choices;
}

/** Write this Mac's settings/<id>.json (only when it holds names or device choices and its
 * content changed). */
async function writeNames() {
  const own = ownNames();
  const devices = settings().devices;
  const latest = Object.values(devices)
    .map((e) => e.at)
    .sort()
    .at(-1);
  const updatedAt = own.updatedAt || latest;
  if (updatedAt) await files.writeSettings(own.aliases, updatedAt, own.times, devices);
}

/** The iCloud Drive folder (the real one, also inside the sandbox). */
const icloudRoot = () =>
  devArg('icloud-root') ??
  join(userInfo().homedir, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');

/** @type {string|null} */
let notifyError = null;
/** Show a notification, or log it with `--notify-log`. @param {string} title @param {string} body */
function notify(title, body) {
  const log = devArg('notify-log');
  if (log) {
    void appendFile(log, JSON.stringify({ at: new Date().toISOString(), title, body }) + '\n');
    return;
  }
  if (!Notification.isSupported()) {
    notifyError = "This Mac doesn't support notifications.";
    return;
  }
  const n = new Notification({ title, body });
  n.on('failed', (_e, error) => (notifyError = `Notification failed: ${error}`));
  n.on('show', () => (notifyError = null));
  n.show();
}

/** Rebuild and write this Mac's file for one day (local copy + sync folder). @param {string} date */
async function flush(date) {
  const day = localDays(date, 1)[0];
  if (!day) return;
  const appSessions = await tracker.sessions(day, excludedApps());
  // Site time only counts while this Mac is in use: the tracker knows idle, lock and sleep,
  // which some browsers (Safari) can't report to their extension.
  const siteSessions = (await sites.sessions(date, excludedDomains())).map((b) => ({
    ...b,
    sessions: clipToActive(b.sessions, appSessions),
  }));
  const running = await tracker.running(day, excludedApps());
  await files.write(date, appSessions, siteSessions, running, date === dateKey(new Date()));
  await writeNames().catch((error) => console.error('names', error));
}

/** myself.md, or (test runs, `--myselfmd-server=https://…`) its staging server. Test runs
 * keep the upload credential in the data folder, without Keychain prompts; with
 * `--browser-log=<file>` they write the sign-in page's address there instead of opening it, and
 * with `--myselfmd-days=<dir>` they send fictional day files from that folder (`<date>.json`)
 * instead of this Mac's own, so no real usage reaches a test server. */
const myselfArg = devArg('myselfmd-server');
const browserLog = devArg('browser-log');
const myselfDays = devArg('myselfmd-days');
const myself = new MyselfDesktop({
  dir: dataDir,
  ...(myselfArg && /^https:\/\/[a-z0-9.-]+$/.test(myselfArg) ? { origin: myselfArg } : {}),
  safe: myselfArg ? null : safeStorage,
  device: () => settings().device,
  proof: () => purchases.proof(),
  open: (url) => (browserLog ? appendFile(browserLog, `${url}\n`) : shell.openExternal(url)),
  // This Mac's own file for the day, rebuilt first so today is up to the minute.
  ownDay: async (date) => {
    if (myselfDays)
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? readText(join(myselfDays, `${date}.json`)) : null;
    await flush(date);
    return readText(files.localFile(date));
  },
});

const exporter = new Exporter({
  settings,
  update: (change) => store.update(change),
  // Archived devices and deleted days are left out of every view and export.
  read: async (date) => {
    const r = await files.readStatus(date);
    return { ...r, days: visibleDays(r.days, await deviceChoices(), settings().device.id) };
  },
  aliases: () => aliases(),
  labels: async () => nicknames(await deviceChoices()),
  flush,
  notify,
  myself,
});

const purchases = new Purchases({
  entitlement: () => settings().entitlement,
  save: async (e) => {
    await store.update((s) => void (s.entitlement = e));
  },
  saveTransaction: async (id) => {
    await store.update((s) => void (s.purchase.transactionId = id));
  },
  transactionId: () => settings().purchase.transactionId,
  changed: () => notifyWindow(),
});

const bridge = new Bridge({
  version: app.getVersion(),
  browsers: () => settings().browsers,
  excluded: () => settings().tracking.excludedDomains,
  onPaired: async (b) => {
    await store.update((s) => void s.browsers.push(b));
    notifyWindow({ paired: b.name });
  },
  onSessions: async (browserId, list) => {
    const touched = await sites.add(list);
    await store.update((s) => {
      const b = s.browsers.find((x) => x.id === browserId);
      if (b) b.lastSeen = new Date().toISOString();
    });
    for (const date of touched) await flush(date);
    notifyWindow();
  },
});

/** Tell the window something changed; it re-reads what it shows. @param {Record<string,unknown>} [detail] */
function notifyWindow(detail = {}) {
  win?.webContents.send('st:changed', detail);
}

let dirty = false;
let lastDate = dateKey(new Date());
tracker.on('change', () => (dirty = true));
tracker.on('error', (error) => console.error('tracker', error));

/** Write today's file a few seconds after the app in front changes, so other devices see it
 * without waiting for the minute tick. Debounced: quick switching writes once. */
const focusFlushMs = 5000;
/** @type {NodeJS.Timeout|null} */
let focusFlush = null;
tracker.on('focus', () => {
  if (focusFlush) clearTimeout(focusFlush);
  focusFlush = setTimeout(() => {
    focusFlush = null;
    if (!dirty) return;
    dirty = false;
    flush(dateKey(new Date())).then(
      () => notifyWindow(),
      (error) => {
        dirty = true; // the minute tick retries
        console.error('focus flush', error);
      },
    );
  }, focusFlushMs);
});

/** Once a minute: write today's file when something changed, finish yesterday's file at
 * midnight, run the export schedule, refresh the tray. */
async function minute() {
  const today = dateKey(new Date());
  try {
    if (today !== lastDate) {
      await flush(lastDate);
      lastDate = today;
      dirty = true;
      // Daily: a subscription that ended takes Pro away (after the grace period).
      await purchases.check();
    }
    if (dirty) {
      dirty = false;
      await flush(today);
    }
    await exporter.tick();
  } catch (error) {
    console.error('minute', error);
  }
  if (cloud.on && (await cloud.mirror())) aliasCache.at = 0;
  /** @type {import('../shared/core/combined.js').CombinedDay|null} */
  let combinedToday = null;
  try {
    combinedToday = await exporter.combined(today);
    await nudges(combinedToday);
  } catch (error) {
    console.error('nudges', error);
  }
  await refreshTray(combinedToday);
  notifyWindow();
}

/** Weekly summary and goal alerts. Nothing is sent while tracking is paused (a weekly summary
 * waits until tracking resumes). @param {import('../shared/core/combined.js').CombinedDay} today */
async function nudges(today, now = Date.now()) {
  const n = settings().nudges;
  const paused = (settings().tracking.pausedUntil ?? 0) > now;
  if (paused) return;
  if (n.weekly) {
    const week = weeklyDue(now, typeof n.weeklySent === 'string' ? n.weeklySent : null);
    if (week) {
      const notice = await weeklyNotice(week, (d) => exporter.combined(d));
      await store.update((s) => void (s.nudges.weeklySent = week));
      notify(notice.title, notice.body);
    }
  }
  const sent = Array.isArray(n.goalSent) ? n.goalSent.filter((k) => typeof k === 'string') : [];
  const due = goalAlerts(today, n.goals, sent);
  if (due.alerts.length || due.sent.length !== sent.length)
    await store.update((s) => void (s.nudges.goalSent = due.sent));
  for (const a of due.alerts) notify(a.title, a.body);
}

/** Menu bar: today's total across every device, and this Mac's part of it.
 * @param {import('../shared/core/combined.js').CombinedDay|null} [combined] */
async function refreshTray(combined) {
  if (!tray) return;
  const day = localDays(dateKey(new Date()), 1)[0];
  if (!day) return;
  const sessions = await tracker.sessions(day, excludedApps());
  const minutes = sessions.reduce((s, x) => s + x.durationMs, 0) / 60000;
  const all = combined ?? (await exporter.combined(day.date).catch(() => null)) ?? null;
  const total = all ? Math.max(all.combinedMinutes, minutes) : minutes;
  const others = all ? all.devices.filter((d) => !d.duplicate).length : 1;
  const status = tracker.status();
  tray.setTitle(formatMinutes(total), { fontType: 'monospacedDigit' });
  tray.setToolTip(
    others > 1
      ? `screentime.md · ${formatMinutes(total)} today on ${others} devices (${formatMinutes(minutes)} on this Mac)`
      : `screentime.md · ${formatMinutes(minutes)} on this Mac today`,
  );
  const paused = settings().tracking.pausedUntil;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(others > 1
        ? [{ label: `All devices today: ${formatMinutes(total)}`, enabled: false }]
        : []),
      { label: `This Mac today: ${formatMinutes(minutes)}`, enabled: false },
      {
        label: status.paused
          ? `Paused (${status.reason})`
          : `Tracking: ${status.front?.name ?? '—'}`,
        enabled: false,
      },
      { type: 'separator' },
      paused && paused > Date.now()
        ? { label: 'Resume tracking', click: () => void act({ type: 'pause', minutes: 0 }) }
        : { label: 'Pause for 1 hour', click: () => void act({ type: 'pause', minutes: 60 }) },
      { label: 'Open screentime.md', click: () => showWindow() },
      { type: 'separator' },
      { label: 'Quit screentime.md', click: () => app.quit() },
    ]),
  );
}

/** @param {unknown} action */
async function act(action) {
  const change = settingsChange(action);
  const before = settings();
  const next = await store.update(change);
  // An automation that left myself.md, or was removed, disconnects (its days stay there).
  for (const a of before.export.automations)
    if (
      a.destination === 'myselfmd' &&
      next.export.automations.find((x) => x.id === a.id)?.destination !== 'myselfmd'
    )
      void myself.disconnect(a.id).catch((error) => console.error('myself.md', error));
  if (
    next.tracking.startAtLogin !== before.tracking.startAtLogin ||
    next.onboarded !== before.onboarded
  )
    applyLoginItem();
  if (next.tracking.menuBar !== before.tracking.menuBar) applyTray();
  if (next.tracking.pausedUntil !== before.tracking.pausedUntil) await tracker.poll();
  if (
    next.tracking.excludedApps.length !== before.tracking.excludedApps.length ||
    next.tracking.excludedDomains.length !== before.tracking.excludedDomains.length ||
    next.device.name !== before.device.name
  )
    await flush(dateKey(new Date()));
  await refreshTray();
  notifyWindow();
  return stateView();
}

/** The menu bar item, when the user wants one. Without it the Dock icon stays while the app
 * records (applyDock), so it never runs with nothing on screen. */
function applyTray() {
  if (settings().tracking.menuBar) {
    if (!tray) {
      tray = new Tray(nativeImage.createFromPath(trayIcon));
      tray.on('click', () => void tray?.popUpContextMenu());
    }
  } else {
    tray?.destroy();
    tray = null;
  }
  applyDock();
}

/** Dock icon: while the window is open, and whenever there is no menu bar item. */
function applyDock() {
  if (process.platform !== 'darwin' || !app.dock) return;
  const show = dockVisible({ windowVisible: win ? win.isVisible() : null, menuBar: !!tray });
  if (show === true) void app.dock.show();
  else if (show === false) app.dock.hide();
}

/** Register the login item only after setup, once the user turned "Start at login" on. */
function applyLoginItem() {
  if (!app.isPackaged || process.platform !== 'darwin') return;
  const item = app.getLoginItemSettings();
  // Waiting for approval counts as registered: registering again would only ask again.
  const registered = item.openAtLogin || item.status === 'requires-approval';
  const change = loginItemChange(settings(), registered);
  if (change !== null) app.setLoginItemSettings({ openAtLogin: change });
}

/** The login item's state for the window: `requires-approval` means macOS waits for the user
 * in System Settings › General › Login Items. Null outside the packaged Mac app. */
function loginItemStatus() {
  if (!app.isPackaged || process.platform !== 'darwin') return null;
  return app.getLoginItemSettings().status ?? null;
}

/** Time since the user logged in: /dev/console changes owner at login. Falls back to the time
 * since startup. @returns {number|null} */
function sinceLogin() {
  try {
    return Date.now() - statSync('/dev/console').ctimeMs;
  } catch {
    return Number.isFinite(uptime()) ? uptime() * 1000 : null;
  }
}

function stateView() {
  const s = settings();
  // The window's single Schedule section shows the first automation until it lists them all.
  const first = firstAutomationView(s.export.automations);
  const next = nextRun(s.export.automations, Date.now());
  const root = icloudRoot();
  return {
    device: device(),
    tracking: { ...s.tracking, status: tracker.status(), loginItem: loginItemStatus() },
    sync: {
      ...s.sync,
      // Never the sealed key: the window only learns whether cloud sync is on.
      cloud: cloud.view(),
      health: files.health,
      icloud: !!s.sync.folder && s.sync.folder.path.startsWith(root + sep),
      downloading: s.sync.folder ? downloads.count(s.sync.folder.path) : 0,
      downloadError: downloads.error,
    },
    nudges: {
      weekly: s.nudges.weekly,
      goals: parseGoals(s.nudges.goals),
      categories,
      notifyError,
    },
    export: {
      ...s.export,
      ...first,
      next: next === null ? null : new Date(next).toISOString(),
      window: windowLabel(first.schedule),
      // The first day "Also send history" offers to myself.md.
      historyStart: historyStart(new Date()),
      blockedManual: exporter.blocked(false),
      blockedScheduled: exporter.blocked(true, s.export.automations[0]),
      // Each automation with what the window shows about it; history entries carry its id.
      automations: s.export.automations.map((a) => {
        const at = nextOccurrence(a.schedule, Date.now());
        return {
          ...a,
          cadence: cadenceLabel(a.schedule),
          window: windowLabel(a.schedule),
          next: at === null ? null : new Date(at).toISOString(),
          failed: Object.keys(a.state.failed).length,
          blocked: exporter.blocked(true, a),
        };
      }),
    },
    browsers: s.browsers.map(({ tokenHash: _t, ...b }) => b),
    entitlement: s.entitlement,
    // First-run setup, then the unlock screen until Pro (tracking keeps running behind both).
    onboarded: s.onboarded,
    purchases: purchases.view(),
    bridge: { port: bridgePort, error: bridge.error },
    mas: process.mas === true,
  };
}

/** @param {string} title @param {import('./store.js').Folder|null} current
 * @param {{defaultPath?:string,message?:string,buttonLabel?:string}} [extra] */
async function pickFolder(title, current, extra = {}) {
  const stub = devArg('pick-folder');
  if (stub) return { path: stub, bookmark: null };
  const result = await dialog.showOpenDialog(/** @type {BrowserWindow} */ (win), {
    title,
    defaultPath: extra.defaultPath ?? current?.path,
    message: extra.message,
    buttonLabel: extra.buttonLabel,
    properties: ['openDirectory', 'createDirectory'],
    securityScopedBookmarks: process.mas === true,
  });
  const path = result.filePaths[0];
  if (result.canceled || !path) return null;
  return { path, bookmark: result.bookmarks?.[0] ?? null };
}

/** @param {import('./store.js').Folder} folder */
async function useSyncFolder(folder) {
  // One way to sync at a time: a folder replaces screentime.md Cloud on this Mac.
  if (cloud.on) await cloud.leave(false);
  await store.update((s) => void (s.sync.folder = folder));
  await files.check();
  aliasCache.at = 0;
  await flush(dateKey(new Date()));
}

/** "Use iCloud Drive": the folder dialog opens in iCloud Drive; confirming iCloud Drive itself
 * creates "screentime.md sync" there, and picking an existing folder (the one the iPhone
 * already uses) keeps it. Access comes from the user's choice and its bookmark. */
async function chooseICloudFolder() {
  const root = icloudRoot();
  const suggested = join(root, syncFolderName);
  let defaultPath = root;
  // Outside the sandbox we can look first; inside it the dialog itself grants access.
  if (!process.mas) {
    if (!(await isDir(root)))
      throw new Error(
        "iCloud Drive isn't turned on for this Mac. Turn it on in System Settings, or choose another folder.",
      );
    if (await isDir(suggested)) defaultPath = suggested;
  }
  const picked = await pickFolder('Use iCloud Drive', settings().sync.folder, {
    defaultPath,
    message: `Click “Use this folder” to keep your devices in “${syncFolderName}” in iCloud Drive, or pick the folder your iPhone already uses.`,
    buttonLabel: 'Use this folder',
  });
  if (!picked) return null;
  const choice = icloudChoice(picked.path, root);
  const folder = { path: choice.path, bookmark: picked.bookmark };
  if (choice.create) await withFolder(folder, (path) => mkdir(path, { recursive: true }));
  await useSyncFolder(folder);
  return folder;
}

/** @param {string} path */
async function isDir(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function registerIpc() {
  /** @param {string} channel @param {(...args:any[])=>unknown} fn */
  const handle = (channel, fn) =>
    ipcMain.handle(channel, async (event, ...args) => {
      // Only our own window, loaded from app://, may call in.
      if (!event.senderFrame?.url.startsWith('app://screentime/')) throw new Error('Not allowed.');
      return fn(...args);
    });
  handle('st:state', () => stateView());
  handle('st:overview', async (/** @type {unknown} */ date) => {
    const d =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dateKey(new Date());
    if (d === dateKey(new Date())) await flush(d);
    const { day, pending } = await exporter.combinedStatus(d);
    /** @type {Record<string,string>} */
    const synced = {};
    for (const x of await files.devices()) synced[x.info.id] = x.updatedAt;
    const folder = settings().sync.folder;
    // The six days before, for the change against yesterday and the 7-day average.
    const week = localDays(d, 7);
    const earlier = [];
    for (const x of week.slice(0, 6)) earlier.push(await exporter.combined(x.date));
    const [yesterday, current] = [week[5], week[6]];
    return overviewView(day, settings().device.id, {
      aliases: await aliases(),
      synced,
      downloading: Math.max(pending.length, folder ? downloads.count(folder.path) : 0),
      previous: earlier[5] ?? null,
      earlier,
      slots: current ? localHourSlots([current]) : [],
      previousSlots: yesterday ? localHourSlots([yesterday]) : [],
      sessions: current ? await tracker.sessions(current, excludedApps()) : [],
    });
  });
  // Several days ending on `date` (7 or 30), plus the same span just before for the change badge.
  handle(
    'st:period',
    async (
      /** @type {unknown} */ date,
      /** @type {unknown} */ count,
      /** @type {unknown} */ filter,
    ) => {
      const today = dateKey(new Date());
      const d =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
          ? date
          : today;
      const n = count === 30 ? 30 : 7;
      const f = typeof filter === 'string' && filter.length <= 200 ? filter : 'all';
      if (d === today) await flush(d);
      const all = localDays(d, n * 2);
      const combined = [];
      for (const day of all) combined.push(await exporter.combined(day.date));
      const current = all.slice(n);
      return periodView(combined.slice(n), combined.slice(0, n), localHourSlots(current), f);
    },
  );
  // One app over `count` days (7 or 30) ending on `date`, plus the span before for the change,
  // and this Mac's sessions on `date`.
  handle(
    'st:app',
    async (
      /** @type {unknown} */ ref,
      /** @type {unknown} */ date,
      /** @type {unknown} */ count,
      /** @type {unknown} */ filter,
    ) => {
      const r = /** @type {{name?:unknown,identifier?:unknown}} */ (ref ?? {});
      const name = typeof r.name === 'string' ? r.name.slice(0, 200) : '';
      const identifier =
        typeof r.identifier === 'string' && r.identifier ? r.identifier.slice(0, 300) : null;
      if (!name.trim() && !identifier) throw new Error('No app picked.');
      const today = dateKey(new Date());
      const d =
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
          ? date
          : today;
      const n = count === 7 ? 7 : 30;
      const f = typeof filter === 'string' && filter.length <= 200 ? filter : 'all';
      if (d === today) await flush(d);
      const all = localDays(d, n * 2);
      const combined = [];
      for (const day of all) combined.push(await exporter.combined(day.date));
      const current = all.slice(n);
      const last = current[current.length - 1];
      return appView({
        days: combined.slice(n),
        previous: combined.slice(0, n),
        slots: localHourSlots(current),
        app: { name: name || identifier || '', identifier },
        filter: f,
        sessions: last ? await tracker.sessions(last, excludedApps()) : [],
        aliases: await aliases(),
        ownId: settings().device.id,
      });
    },
  );
  handle('st:icons', (/** @type {unknown} */ identifiers) => icons.get(identifiers));
  handle('st:sessions', async (/** @type {unknown} */ date) => {
    const today = dateKey(new Date());
    const d =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : today;
    const day = localDays(d, 1)[0];
    if (!day) return sessionsView([], {});
    return sessionsView(await tracker.sessions(day, excludedApps()), await aliases());
  });
  // The managed device list (shared/core/device-list.js): this Mac, the other devices (with day
  // files, view-only phones, or files deleted) and the archive.
  handle('st:deviceList', async () => {
    const choices = await deviceChoices(true);
    const own = settings().device;
    const found = await files.devices();
    const viewOnly = viewOnlyDevices(
      await files.otherSettings(),
      found.map((x) => x.info.id),
      { id: own.id, name: own.name },
    );
    const list = managedDevices(
      [
        ...found
          .filter((x) => !x.own)
          .map((x) => ({ info: x.info, files: keepsDay(choices, x.info.id, x.lastDate) })),
        ...viewOnly.map((a) => ({ info: a.info, files: !choices[a.info.id]?.clearedBefore })),
      ],
      choices,
      own.id,
    );
    const byId = new Map(found.map((x) => [x.info.id, x]));
    const aboutById = new Map(viewOnly.map((a) => [a.info.id, a]));
    const now = Date.now();
    /** @param {import('../shared/core/device-list.js').ManagedDevice} m */
    const row = (m) => {
      const x = byId.get(m.id);
      const day = x && m.files ? x : null;
      return {
        ...(day ?? {
          info: m.info,
          lastDate: '',
          updatedAt: '',
          granularity: 'none',
          records: 0,
          own: false,
          downloading: 0,
        }),
        health: day ? freshness(day.updatedAt, now) : null,
        label: m.label,
        nickname: m.nickname,
        state: m.state,
        files: m.files,
        about: aboutById.get(m.id) ?? null,
      };
    };
    const mine = found.find((x) => x.own);
    return {
      devices: [
        ...(mine
          ? [
              {
                ...mine,
                health: null,
                label: choices[mine.info.id]?.nickname || mine.info.name,
                nickname: '',
                state: 'active',
                files: true,
                about: null,
              },
            ]
          : []),
        ...list.active.map(row),
      ],
      archived: list.archived.map(row),
    };
  });
  // Rename, archive, restore or delete the files of another device. The choice is shared in this
  // Mac's settings file; deleted files go from the folder (or screentime.md Cloud) right away.
  handle('st:deviceAction', async (/** @type {unknown} */ id, /** @type {unknown} */ input) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id) || id === settings().device.id)
      throw new Error('Choose another device.');
    const action = parseDeviceAction(input);
    const choices = await deviceChoices(true);
    const info =
      (await files.devices()).find((x) => x.info.id === id)?.info ??
      (await files.otherSettings()).find((o) => o.about?.info.id === id)?.about?.info ??
      choices[id]?.info ??
      null;
    if (!info) throw new Error('That device is no longer in the folder.');
    const next = applyDeviceAction(choices[id], info, action, new Date());
    await store.update((s) => void (s.devices = { ...s.devices, [id]: next }));
    if (action.type === 'deleteFiles' || action.type === 'delete') {
      await cloud.removeDevice(id);
      await files.removeDevice(id);
    }
    aliasCache.at = 0;
    await writeNames();
    if (cloud.on) await cloud.mirror();
    notifyWindow();
    return stateView();
  });
  handle('st:chooseICloudFolder', async () => {
    await chooseICloudFolder();
    return stateView();
  });
  /** Turning screentime.md Cloud on replaces the sync folder on this Mac. */
  const cloudOn = async () => {
    await store.update((s) => void (s.sync.folder = null));
    await files.check();
    aliasCache.at = 0;
    await flush(dateKey(new Date()));
    await cloud.mirror();
    notifyWindow();
  };
  handle('st:cloudStart', async () => {
    const { recovery } = await cloud.start(join(dataDir, 'days'));
    await cloudOn();
    return { recovery, state: stateView() };
  });
  handle('st:cloudJoin', async (/** @type {unknown} */ code) => {
    if (typeof code !== 'string' || code.length > 100) throw new Error('Enter the code.');
    await cloud.join(code, join(dataDir, 'days'));
    await cloudOn();
    return stateView();
  });
  handle('st:cloudLink', () => cloud.link());
  handle('st:cloudRecovery', () => cloud.recovery());
  handle('st:cloudSyncNow', async () => {
    if (await cloud.mirror()) aliasCache.at = 0;
    notifyWindow();
    return stateView();
  });
  handle('st:cloudRotate', async () => {
    const { recovery } = await cloud.rotate();
    aliasCache.at = 0;
    await cloud.mirror();
    notifyWindow();
    return { recovery, state: stateView() };
  });
  handle('st:cloudLeave', async (/** @type {unknown} */ everything) => {
    await cloud.leave(everything === true);
    await files.check();
    aliasCache.at = 0;
    notifyWindow();
    return stateView();
  });
  handle('st:checkSyncFolder', async () => {
    await files.check();
    return stateView();
  });
  handle('st:rename', async (/** @type {unknown} */ identifier, /** @type {unknown} */ name) => {
    const next = renamed(identifier, name, ownNames(), Date.now());
    await store.update((s) => void (s.names = next));
    aliasCache.at = 0;
    await writeNames();
    notifyWindow();
    return stateView();
  });
  handle('st:weeklyPreview', async () => {
    // The last full week (Monday to Sunday), as the next summary would be built.
    const n = await weeklyNotice(weekOf(Date.now()), (d) => exporter.combined(d));
    return { title: n.title, body: n.body };
  });
  handle('st:goalProgress', async () => {
    const c = await exporter.combined(dateKey(new Date()));
    const goals = parseGoals(settings().nudges.goals);
    /** @param {string} id @param {string} label @param {number} minutes @param {number} limit */
    const row = (id, label, minutes, limit) => ({
      id,
      label,
      time: formatMinutes(minutes),
      limit: formatMinutes(limit),
      ...goalStatus(minutes, limit),
    });
    return [
      ...(goals.dailyMinutes
        ? [row('total', 'All screen time', c.combinedMinutes, goals.dailyMinutes)]
        : []),
      ...Object.entries(goals.categories).map(([name, limit]) =>
        row(name, name, c.categories.find((x) => x.name === name)?.minutes ?? 0, limit),
      ),
    ];
  });
  handle('st:act', (/** @type {unknown} */ action) => act(action));
  handle('st:chooseSyncFolder', async () => {
    const folder = await pickFolder('Choose your sync folder', settings().sync.folder);
    if (folder) await useSyncFolder(folder);
    return stateView();
  });
  /** Export once's folder, or an automation's. */
  handle('st:chooseExportFolder', async (/** @type {unknown} */ id) => {
    const key = id === undefined || id === null ? null : String(id);
    const folder = await pickFolder('Choose where notes go', exportTarget(settings(), key).folder);
    if (folder) await store.update((s) => void (exportTarget(s, key).folder = folder));
    return stateView();
  });
  /** Run an automation now with its own settings: the days its next run would write. */
  handle('st:runAutomation', async (/** @type {unknown} */ id) => {
    const a = settings().export.automations.find((x) => x.id === id);
    if (!a) throw new Error('This automation was removed.');
    const today = dateKey(new Date());
    const runs = await exporter.run(
      occurrenceDays(a.schedule, Date.now()).map((date) => ({
        date,
        partial: date >= today,
        reason: 'manual',
      })),
      true,
      a,
    );
    notifyWindow();
    return runs;
  });
  /** Retry an automation's failed days now. */
  handle('st:retryAutomation', async (/** @type {unknown} */ id) => {
    const a = settings().export.automations.find((x) => x.id === id);
    if (!a) throw new Error('This automation was removed.');
    const runs = await exporter.run(
      failedDays(a.state).map((date) => ({ date, partial: false, reason: 'retry' })),
      true,
      a,
    );
    notifyWindow();
    return runs;
  });
  /** Sign in to myself.md in the browser and connect this automation; then its history (if
   * "Also send history" is on) starts right away. */
  handle('st:myselfConnect', async (/** @type {unknown} */ input) => {
    const i = /** @type {Record<string,unknown>} */ (
      input && typeof input === 'object' ? input : {}
    );
    const a = settings().export.automations.find((x) => x.id === i.id);
    if (!a || a.destination !== 'myselfmd') throw new Error('This automation was removed.');
    if (exporter.blocked(true, a).length) throw new Error('myself.md needs Pro.');
    /** @param {unknown} v */
    const line = (v) => (typeof v === 'string' ? v.slice(0, 120) : '');
    const provider = i.provider === 'apple' || i.provider === 'google' ? i.provider : undefined;
    const summary = await myself.connect(
      { id: a.id, name: line(i.name), schedule: line(i.schedule) },
      provider,
    );
    await store.update((s) => {
      const target = s.export.automations.find((x) => x.id === a.id);
      if (target) target.account = summary.email;
    });
    notifyWindow();
    void exporter
      .sendHistory(a.id, Date.now(), true)
      .then(() => notifyWindow())
      .catch((error) => console.error('myself.md history', error));
    return summary;
  });
  handle('st:myselfCancel', () => myself.cancelSignIn());
  /** The account and storage an automation sends to; `connected` false without a credential. */
  handle('st:myselfStatus', async (/** @type {unknown} */ id) => {
    const a = settings().export.automations.find((x) => x.id === id);
    if (!a || a.destination !== 'myselfmd' || !(await myself.isConnected(a.id)))
      return { connected: false };
    try {
      return { connected: true, ...(await myself.status(a.id)) };
    } catch (error) {
      const failure = error instanceof MyselfError ? error.failure : null;
      return {
        connected: true,
        email: a.account,
        error: error instanceof Error ? error.message : 'myself.md could not be reached.',
        fix: failure?.fix ?? null,
      };
    }
  });
  handle('st:pair', () => bridge.startPairing());
  handle(
    'st:forgetBrowser',
    async (/** @type {unknown} */ id, /** @type {unknown} */ deleteData) => {
      const b = settings().browsers.find((x) => x.id === id);
      await act({ type: 'forgetBrowser', id });
      if (b && deleteData === true) {
        await sites.forget(b.browser);
        await flush(dateKey(new Date()));
      }
      return stateView();
    },
  );
  handle('st:preview', async (/** @type {unknown} */ date) => {
    const d =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : dateKey(new Date(Date.now() - 864e5));
    const c = await exporter.combined(d);
    return exportFiles(c, settings().export, new Date().toISOString()).slice(0, 3);
  });
  handle('st:exportNow', async (/** @type {unknown} */ date) => {
    const d =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : dateKey(new Date(Date.now() - 864e5));
    const runs = await exporter.run(
      [{ date: d, partial: d === dateKey(new Date()), reason: 'manual' }],
      false,
    );
    notifyWindow();
    return runs;
  });
  handle('st:buy', (/** @type {unknown} */ plan) => {
    if (plan !== 'yearly' && plan !== 'weekly' && plan !== 'lifetime')
      throw new Error('Unknown plan.');
    return purchases.buy(plan);
  });
  handle('st:restore', () => purchases.restore());
  handle('st:loadProducts', () => purchases.loadProducts());
  handle('st:openData', () => shell.openPath(dataDir));
  handle('st:openExportFolder', async (/** @type {unknown} */ id) => {
    const f = exportTarget(settings(), id === undefined || id === null ? null : String(id)).folder;
    if (f) await shell.openPath(f.path);
  });
  handle('st:deleteData', async () => {
    tracker.cache.clear();
    await removeDir(join(dataDir, 'events'));
    await removeDir(join(dataDir, 'days'));
    await removeDir(join(dataDir, 'sites'));
    await files.forgetOwn();
    await cloud.removeOwn().catch((error) => console.error('cloud', error));
    await tracker.record({ kind: 'resume', reason: 'reset', timeMs: Date.now() });
    if (tracker.front)
      await tracker.record({
        kind: 'focus',
        identifier: tracker.front.identifier,
        name: tracker.front.name,
        timeMs: Date.now(),
      });
    if (tracker.open)
      await tracker.record({ kind: 'running', apps: tracker.open, timeMs: Date.now() });
    await flush(dateKey(new Date()));
    notifyWindow();
    return stateView();
  });
  handle('st:recentApps', async () => {
    const day = localDays(dateKey(new Date()), 1)[0];
    if (!day) return [];
    /** @type {Map<string,string>} */
    const seen = new Map();
    for (const s of await tracker.sessions(day, new Set())) seen.set(s.identifier, s.name);
    return [...seen].map(([identifier, name]) => ({ identifier, name }));
  });
  // Setup's "get the extension" links; Safari's extension is turned on in Safari itself.
  handle('st:getExtension', (/** @type {unknown} */ browser) => {
    if (browser === 'safari') return shell.openPath('/Applications/Safari.app');
    if (browser === 'chrome' || browser === 'firefox')
      return shell.openExternal(extensionLinks[browser]);
    return undefined;
  });
  handle('st:openLegal', (/** @type {unknown} */ which) => {
    if (which === 'terms' || which === 'privacy') return shell.openExternal(legalLinks[which]);
    return undefined;
  });
  handle('st:openExternal', (/** @type {unknown} */ url) => {
    if (typeof url === 'string' && /^https:\/\/[a-z0-9.-]+\//.test(url))
      return shell.openExternal(url);
    return undefined;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    title: 'screentime.md',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#fafafa',
    show: false,
    webPreferences: {
      preload: join(appRoot, 'preload', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('show', () => applyDock());
  win.on('close', (e) => {
    // Closing the window keeps tracking, in the menu bar or (without one) in the Dock.
    if (!quitting) {
      e.preventDefault();
      win?.hide();
      applyDock();
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  void win.loadURL('app://screentime/index.html');
}

function showWindow() {
  if (process.platform === 'darwin') void app.dock?.show();
  if (!win) createWindow();
  win?.show();
  win?.focus();
}

app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', (e) => {
  if (tracker.stopped) return;
  e.preventDefault();
  void (async () => {
    bridge.close();
    await tracker.stop().catch(() => {});
    await flush(dateKey(new Date())).catch(() => {});
    app.exit(0);
  })();
});

void app.whenReady().then(async () => {
  // Serve the window and the shared core from app://screentime/ only.
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'screentime') return new Response('Not found', { status: 404 });
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const base = rel.startsWith('shared/') ? appRoot : rendererRoot;
    const file = normalize(join(base, rel));
    const allowed = [rendererRoot + sep, sharedRoot + sep].some((root) => file.startsWith(root));
    if (!allowed) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  await store.load();
  await store.update(() => {}); // persist the device id chosen on first launch
  await files.check();
  registerIpc();
  await tracker.start();
  await bridge.listen();
  await purchases.start();
  applyLoginItem();
  applyTray();
  // Opened at login after setup: record without opening the window (the Dock icon stays when
  // there is no menu bar item).
  const quiet =
    process.platform === 'darwin' &&
    app.isPackaged &&
    settings().onboarded &&
    openedAtLogin(app.getLoginItemSettings(), sinceLogin());
  // Quiet with a menu bar item: nothing in the Dock (without one, applyTray kept the Dock).
  if (quiet) {
    if (tray) app.dock?.hide();
  } else createWindow();
  await minute();
  setInterval(() => void minute(), 60000);
});
