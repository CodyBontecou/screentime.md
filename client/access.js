import { authorizeUsage, noAccessMessage, usageStatus } from './usage.js';

/** Ask the OS for Screen Time / Usage Access and describe the outcome. */
export async function requestUsageAccess() {
  const current = await usageStatus();
  let status = current;
  if (current !== 'authorized' && current !== 'unavailable') {
    try {
      status = await authorizeUsage();
    } catch (error) {
      if (!(error instanceof Error) || !/cancelled|canceled|denied/i.test(error.message))
        throw error;
      return { status: 'denied', message: 'Screen time access was not granted. Try again.' };
    }
  }
  return {
    status,
    message:
      status === 'authorized'
        ? 'Screen time access is allowed.'
        : status === 'settings-opened'
          ? 'Enable Usage Access in Settings, then return to screentime.md.'
          : status === 'limited' || status === 'unavailable'
            ? noAccessMessage()
            : 'Screen time access was not granted. Try again.',
  };
}
