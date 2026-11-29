import { authorizeUsage, noAccessMessage, usageStatus } from './usage.js';

/** Ask the OS for Screen Time / Usage Access and describe the outcome. With `again`, only
 * re-read the status (Android, back from Usage Access settings) without opening them again.
 * @param {boolean} [again] */
export async function requestUsageAccess(again = false) {
  const current = await usageStatus();
  let status = current;
  if (current !== 'authorized' && current !== 'unavailable' && !again) {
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
          : again && status === 'denied'
            ? 'Usage Access is still off. Turn it on for screentime.md in Settings.'
            : status === 'limited' || status === 'unavailable'
              ? noAccessMessage()
              : 'Screen time access was not granted. Try again.',
  };
}
