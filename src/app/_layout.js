import { useEffect } from 'react';
import { AppState, LogBox, Platform } from 'react-native';
import { Stack, router, usePathname, useRootNavigationState } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { runDue, syncBackgroundTask } from '../../client/background.js';
import { onRetryTap } from '../../client/notify.js';
import { hasPro, refreshEntitlement } from '../../client/purchases.js';
import { syncIfDue } from '../../client/sync.js';
import { endDemoIfData } from '../../client/demo.js';
import { cloudOn } from '../../client/cloud.js';
import { runNudges } from '../../client/nudges.js';
import { startMilestones } from '../../client/milestones.js';
import { color } from '../ui/kit.js';
import { usePro, useSettings } from '../ui/hooks.js';

// React Native's native animation driver warns on each navigation transition. The warning is
// harmless, and in Debug builds its toast covers the tab bar, so e2e taps land on the toast.
LogBox.ignoreLogs(['Sending `onAnimatedValueUpdate` with no listeners registered.']);

/** Screens a lapsed user may still see; everything else goes to the lapsed paywall. */
const openWhenLapsed = ['/lapsed', '/privacy', '/onboarding'];

/** New automation and the paywall open as a sheet on both platforms: the card modal on iOS,
 * a full-height form sheet on Android (its 'modal' is a full-screen slide). */
/** @type {import('expo-router').ScreenProps['options']} */
const sheet =
  Platform.OS === 'android'
    ? {
        presentation: 'formSheet',
        sheetAllowedDetents: [1],
        sheetCornerRadius: 16,
        sheetGrabberVisible: true,
      }
    : { presentation: 'modal' };

export default function RootLayout() {
  const pro = usePro();
  const { onboarded } = useSettings();
  const path = usePathname();
  const ready = !!useRootNavigationState()?.key;
  // A hard paywall: once Pro ends (trial over, subscription expired or refunded) the app opens
  // to the lapsed paywall. The tabs redirect on their own; this covers the screens above them.
  const lapsed = onboarded && !pro;
  useEffect(() => {
    if (ready && lapsed && !openWhenLapsed.includes(path)) router.replace('/lapsed');
  }, [ready, lapsed, path]);
  useEffect(() => {
    // Anonymous setup counts: resolve the consent region and send what an earlier launch queued.
    startMilestones();
    const catchUp = async () => {
      // Demo turns itself off once real data is available (Usage Access granted in Settings).
      await endDemoIfData().catch(() => {});
      await refreshEntitlement().catch(() => {});
      // A hard paywall: without Pro the phone does no scheduled, sync or nudge work.
      if (!(await hasPro().catch(() => false))) return;
      await runDue().catch(() => {});
      // Sync with your computer: write this phone's latest days into the sync folder.
      await syncIfDue({ foreground: true }).catch(() => {});
      // Goal alerts, the weekly summary and the widget.
      await runNudges().catch(() => {});
    };
    void catchUp();
    void syncBackgroundTask().catch(() => {});
    // Tapping "export needs attention" retries just the days that failed.
    const retry = onRetryTap(
      (only) => void runDue(Date.now(), { retryOnly: true, only }).catch(() => {}),
    );
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void catchUp();
    });
    // screentime.md Cloud: fetch the other devices' newest files each minute while in front.
    const pull = setInterval(() => {
      if (AppState.currentState === 'active' && cloudOn()) void syncIfDue().catch(() => {});
    }, 60000);
    return () => {
      sub.remove();
      retry.remove();
      clearInterval(pull);
    };
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.ground } }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
        <Stack.Screen name="automation/new" options={sheet} />
        <Stack.Screen name="automation/edit" />
        <Stack.Screen name="automation/[id]" />
        <Stack.Screen name="destination" />
        <Stack.Screen name="export-settings" />
        <Stack.Screen name="pro" />
        <Stack.Screen name="sync" />
        <Stack.Screen name="name-app" options={{ presentation: 'modal' }} />
        <Stack.Screen name="which-iphone" options={{ presentation: 'modal' }} />
        <Stack.Screen name="device" options={{ presentation: 'modal' }} />
        <Stack.Screen name="nudges" />
        <Stack.Screen name="places" />
        <Stack.Screen name="place" />
        <Stack.Screen name="app-detail" />
        <Stack.Screen name="places-privacy" options={{ presentation: 'modal' }} />
        <Stack.Screen name="paywall" options={sheet} />
        <Stack.Screen name="lapsed" options={{ gestureEnabled: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}
