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

/** An automation's failed run. Tapping it retries that automation's failed days.
 * @param {string} body @param {{id:string,name:string}} automation */
export async function notifyFailure(body, automation) {
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: automation.name
        ? `${automation.name} needs attention`
        : 'Screen time export needs attention',
      body,
      data: { action: retryAction, automationId: automation.id },
    },
    trigger: null,
  });
}

const retryAction = 'retry-failed';
/** Call `retry` when the user taps a failure notification (also one that opened the app), with
 * the automation it was about (null from a notification sent before automations).
 * @param {(automationId:string|null)=>void} retry @returns {{remove:()=>void}} */
export function onRetryTap(retry) {
  /** @param {Notifications.NotificationResponse|null} r */
  const handle = (r) => {
    if (r?.notification.request.content.data?.action !== retryAction) return;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    const id = r.notification.request.content.data?.automationId;
    retry(typeof id === 'string' ? id : null);
  };
  handle(Notifications.getLastNotificationResponse());
  return Notifications.addNotificationResponseReceivedListener(handle);
}

const reminderKey = 'trial-reminder';
/** When the trial reminder comes: two days before the trial ends. @param {number} trialEndsAt */
export const trialReminderAt = (trialEndsAt) => trialEndsAt - 2 * 86400000;

/** Schedule the trial reminder and say how it went: 'scheduled'; 'ask' when notifications haven't
 * been asked for yet and `ask` is false; 'off' when they are turned off; 'late' when the trial ends
 * too soon for a reminder. Safe to call again: it replaces the earlier one.
 * @param {number} trialEndsAt @param {boolean} ask show the system's notification prompt if needed
 * @returns {Promise<'scheduled'|'ask'|'off'|'late'>} */
export async function scheduleTrialReminder(trialEndsAt, ask) {
  const at = trialReminderAt(trialEndsAt);
  if (at <= Date.now()) return 'late';
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted) {
    if (!current.canAskAgain) return 'off';
    if (!ask) return 'ask';
    if (!(await allowNotifications())) return 'off';
  }
  await Notifications.cancelScheduledNotificationAsync(reminderKey).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: reminderKey,
    content: {
      title: 'Your screentime.md trial ends in 2 days',
      body: `Cancel in ${copy.manageSubscriptions} if you do not want to continue.`,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at) },
  });
  return 'scheduled';
}
