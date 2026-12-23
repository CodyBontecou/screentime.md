// The window's only bridge to the app. Each call maps to one validated handler in main.
const { contextBridge, ipcRenderer } = require('electron');

/** @param {string} channel */
const call =
  (channel) =>
  (/** @type {unknown[]} */ ...args) =>
    ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('screentime', {
  state: call('st:state'),
  overview: call('st:overview'),
  period: call('st:period'),
  app: call('st:app'),
  sessions: call('st:sessions'),
  icons: call('st:icons'),
  deviceList: call('st:deviceList'),
  deviceAction: call('st:deviceAction'),
  act: call('st:act'),
  chooseSyncFolder: call('st:chooseSyncFolder'),
  chooseICloudFolder: call('st:chooseICloudFolder'),
  checkSyncFolder: call('st:checkSyncFolder'),
  cloudStart: call('st:cloudStart'),
  cloudJoin: call('st:cloudJoin'),
  cloudLink: call('st:cloudLink'),
  cloudRecovery: call('st:cloudRecovery'),
  cloudSyncNow: call('st:cloudSyncNow'),
  cloudLeave: call('st:cloudLeave'),
  cloudRotate: call('st:cloudRotate'),
  rename: call('st:rename'),
  weeklyPreview: call('st:weeklyPreview'),
  goalProgress: call('st:goalProgress'),
  chooseExportFolder: call('st:chooseExportFolder'),
  pair: call('st:pair'),
  forgetBrowser: call('st:forgetBrowser'),
  preview: call('st:preview'),
  exportNow: call('st:exportNow'),
  runAutomation: call('st:runAutomation'),
  retryAutomation: call('st:retryAutomation'),
  myselfConnect: call('st:myselfConnect'),
  myselfCancel: call('st:myselfCancel'),
  myselfStatus: call('st:myselfStatus'),
  buy: call('st:buy'),
  restore: call('st:restore'),
  loadProducts: call('st:loadProducts'),
  openData: call('st:openData'),
  openExportFolder: call('st:openExportFolder'),
  deleteData: call('st:deleteData'),
  recentApps: call('st:recentApps'),
  openExternal: call('st:openExternal'),
  getExtension: call('st:getExtension'),
  openLegal: call('st:openLegal'),
  /** @param {(detail:unknown)=>void} listener */
  onChanged: (listener) => {
    /** @param {unknown} _e @param {unknown} detail */
    const wrapped = (_e, detail) => listener(detail);
    ipcRenderer.on('st:changed', wrapped);
    return () => ipcRenderer.removeListener('st:changed', wrapped);
  },
});
