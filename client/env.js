/** QA switches below take effect only in development builds (__DEV__) or when the bundle was built
 * with EXPO_PUBLIC_ALLOW_SAMPLE=1 (a QA Release build), so a store build can never use sample data
 * or grant Pro without a purchase. scripts/release-ios.sh refuses to run while any of them is set. */
const qaBuild = __DEV__ || process.env.EXPO_PUBLIC_ALLOW_SAMPLE === '1';
/** Fictional data for simulators and QA. Set at bundle time with EXPO_PUBLIC_SAMPLE_DATA=1. */
export const sampleMode = qaBuild && process.env.EXPO_PUBLIC_SAMPLE_DATA === '1';
/** Sample data with a second fictional iPhone on the account (QA for "Which iPhone is this?"). */
export const sampleTwoPhones = sampleMode && process.env.EXPO_PUBLIC_SAMPLE_TWO_IPHONES === '1';
/** Sample data for store screenshots (EXPO_PUBLIC_STORE_SHOTS=1 with EXPO_PUBLIC_SAMPLE_DATA=1):
 * plausible app, site and device names, and no "fictional" banner on Today. The numbers are still
 * the fictional sample ones (store/screenshots/README.md). */
export const storeShots = sampleMode && process.env.EXPO_PUBLIC_STORE_SHOTS === '1';
/** QA builds only, set at bundle time like EXPO_PUBLIC_SAMPLE_DATA (never in store builds): Pro
 * without a purchase (EXPO_PUBLIC_DEV_PRO=1), like the desktop app's --dev-pro. */
export const devPro =
  qaBuild &&
  (process.env.EXPO_PUBLIC_DEV_PRO === '1' || process.env.EXPO_PUBLIC_SKIP_ONBOARDING === '1');
/** QA builds only (EXPO_PUBLIC_SKIP_ONBOARDING=1, with sample data): a fresh install starts with
 * onboarding finished and Pro on (so e2e tests reach the tabs without the setup flow). */
export const skipOnboarding = qaBuild && process.env.EXPO_PUBLIC_SKIP_ONBOARDING === '1';
/** QA builds only: a local screentime.md Cloud server (cloud/ under `wrangler dev`), e.g.
 * EXPO_PUBLIC_CLOUD_BASE=http://Mac-mini.local:8797. Must be a local address. */
const cloudBaseOverride = qaBuild ? (process.env.EXPO_PUBLIC_CLOUD_BASE ?? '') : '';
export const devCloudBase = /^http:\/\/[a-z0-9-]+\.local(:\d+)?$/i.test(cloudBaseOverride)
  ? cloudBaseOverride
  : '';
/** Anonymous setup counts (client/milestones.js): development, QA, sample and store-screenshot
 * builds only log each batch and never POST. */
export const milestonesLogOnly = qaBuild || sampleMode || storeShots;
/** QA builds only: force the consent region instead of asking screentime.md/_i/region
 * (EXPO_PUBLIC_MILESTONES_REGION=opt-in|opt-out). Without it a QA build never asks, so the first
 * onboarding screen shows no sharing notice or prompt. */
const regionOverride = qaBuild ? (process.env.EXPO_PUBLIC_MILESTONES_REGION ?? '') : '';
export const milestonesRegion =
  regionOverride === 'opt-in' || regionOverride === 'opt-out' ? regionOverride : null;
/** QA builds only: the myself.md server for the myself.md destination, e.g. the staging Worker
 * (EXPO_PUBLIC_MYSELFMD_SERVER=https://myself-md-staging.costream.workers.dev). HTTPS only; store
 * builds always use https://myself.md. */
const myselfOverride = qaBuild ? (process.env.EXPO_PUBLIC_MYSELFMD_SERVER ?? '') : '';
export const myselfOrigin = /^https:\/\/[a-z0-9.-]+$/i.test(myselfOverride)
  ? myselfOverride
  : 'https://myself.md';
