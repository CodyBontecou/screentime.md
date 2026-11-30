/** Fictional data for simulators and QA. Set at bundle time with EXPO_PUBLIC_SAMPLE_DATA=1. */
export const sampleMode = process.env.EXPO_PUBLIC_SAMPLE_DATA === '1';
/** Sample data with a second fictional iPhone on the account (QA for "Which iPhone is this?"). */
export const sampleTwoPhones = sampleMode && process.env.EXPO_PUBLIC_SAMPLE_TWO_IPHONES === '1';
/** QA builds only, set at bundle time like EXPO_PUBLIC_SAMPLE_DATA (never in store builds): Pro
 * without a purchase (EXPO_PUBLIC_DEV_PRO=1), like the desktop app's --dev-pro. */
export const devPro = process.env.EXPO_PUBLIC_DEV_PRO === '1';
/** QA builds only: a local screentime.md Cloud server (cloud/ under `wrangler dev`), e.g.
 * EXPO_PUBLIC_CLOUD_BASE=http://Mac-mini.local:8797. Must be a local address. */
const cloudBaseOverride = process.env.EXPO_PUBLIC_CLOUD_BASE ?? '';
export const devCloudBase = /^http:\/\/[a-z0-9-]+\.local(:\d+)?$/i.test(cloudBaseOverride)
  ? cloudBaseOverride
  : '';
