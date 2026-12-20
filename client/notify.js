import * as Notifications from 'expo-notifications';
import { copy } from './platform.js';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export async function allowNotifications() {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** @param {string} body */
export async function notifyFailure(body) {
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) return;
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Screen time export needs attention', body, data: { action: retryAction } },
    trigger: null,
  });
}

const retryAction = 'retry-failed';
/** Call `retry` when the user taps a failure notification (also one that opened the app).
 * @param {()=>void} retry @returns {{remove:()=>void}} */
export function onRetryTap(retry) {
  /** @param {Notifications.NotificationResponse|null} r */
  const handle = (r) => {
    if (r?.notification.request.content.data?.action !== retryAction) return;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    retry();
  };
  handle(Notifications.getLastNotificationResponse());
  return Notifications.addNotificationResponseReceivedListener(handle);
}

const reminderKey = 'trial-reminder';
/** Remind two days before a free trial ends. @param {number} trialEndsAt */
export async function scheduleTrialReminder(trialEndsAt) {
  if (!(await allowNotifications())) return;
  const at = trialEndsAt - 2 * 86400000;
  if (at <= Date.now()) return;
  await Notifications.cancelScheduledNotificationAsync(reminderKey).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: reminderKey,
    content: {
      title: 'Your screentime.md trial ends in 2 days',
      body: `Cancel in ${copy.manageSubscriptions} if you do not want to continue.`,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at) },
  });
}
