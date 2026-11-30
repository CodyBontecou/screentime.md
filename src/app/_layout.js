import { useEffect } from 'react';
import { AppState } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { runDue, syncBackgroundTask } from '../../client/background.js';
import { refreshEntitlement } from '../../client/purchases.js';
import { syncIfDue } from '../../client/sync.js';
import { cloudOn } from '../../client/cloud.js';
import { runNudges } from '../../client/nudges.js';
import { color } from '../ui/kit.js';

export default function RootLayout() {
  useEffect(() => {
    const catchUp = () => {
      void refreshEntitlement()
        .catch(() => {})
        .then(() => runDue())
        .catch(() => {})
        // Sync with your computer: write this phone's latest days into the sync folder.
        .then(() => syncIfDue({ foreground: true }))
        .catch(() => {})
        // Goal alerts, the weekly summary and the widget.
        .then(() => runNudges())
        .catch(() => {});
    };
    catchUp();
    void syncBackgroundTask().catch(() => {});
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') catchUp();
    });
    // screentime.md Cloud: fetch the other devices' newest files each minute while in front.
    const pull = setInterval(() => {
      if (AppState.currentState === 'active' && cloudOn()) void syncIfDue().catch(() => {});
    }, 60000);
    return () => {
      sub.remove();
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
        <Stack.Screen name="schedule" />
        <Stack.Screen name="pro" />
        <Stack.Screen name="sync" />
        <Stack.Screen name="name-app" options={{ presentation: 'modal' }} />
        <Stack.Screen name="which-iphone" options={{ presentation: 'modal' }} />
        <Stack.Screen name="nudges" />
        <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
