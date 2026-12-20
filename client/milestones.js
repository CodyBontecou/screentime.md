import { AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import { getJSON, setJSON } from './db.js';
import { milestonesLogOnly, milestonesRegion } from './env.js';
import { createRecorder } from './milestone-recorder.js';
import { parseMilestoneState, parseRegion } from '../core/milestones.js';

/** Anonymous setup counts (docs/analytics/app-milestones.md) for the iPhone, iPad and Android app.
 * The desktop app and the browser extensions send nothing: neither ships this file. */

const host = 'https://screentime.md';
export const eventsUrl = `${host}/_i/v1/app-events`;
export const regionUrl = `${host}/_i/region`;
const key = 'milestones';

/** fetch with a 15 s limit and no cookies. @param {string} url @param {RequestInit} [init] */
async function request(url, init = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    return await fetch(url, { ...init, credentials: 'omit', signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
}

const platform = Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : null;

export const milestones = createRecorder({
  delivery: platform === null ? 'disabled' : milestonesLogOnly ? 'logOnly' : 'production',
  platform: platform ?? 'ios',
  // The installed build's own version (CFBundleShortVersionString / versionName). app.json's
  // `version` stays 1.0 while Play releases set versionName at build time (-Pscreentime.versionName).
  version: Application.nativeApplicationVersion,
  load: () => parseMilestoneState(getJSON(key, {})),
  save: (state) => setJSON(key, state),
  async send(body) {
    const response = await request(eventsUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    return response.status;
  },
  // QA builds never ask: the override decides, or the region stays unknown and nothing shows.
  lookup: milestonesLogOnly
    ? null
    : async () => {
        const response = await request(regionUrl);
        return response.status === 200 ? parseRegion(await response.json()) : null;
      },
  override: milestonesRegion,
  log: (line) => console.log(line),
});

let watching = false;
/** Once per launch from the root layout: resolve the region, send what is queued, and send again
 * whenever the app goes to the background. */
export function startMilestones() {
  void milestones.start();
  if (watching) return;
  watching = true;
  AppState.addEventListener('change', (next) => {
    if (next === 'background') void milestones.flush();
  });
}

/** Records a milestone and sends right away (step changes, purchases).
 * @param {import('../core/milestones.js').MilestoneName} name @param {string} [label] */
export function milestone(name, label = '') {
  milestones.record(name, label);
  void milestones.flush();
}
