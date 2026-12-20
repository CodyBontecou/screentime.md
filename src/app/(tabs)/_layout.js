import { Redirect, Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useDemo, usePro, useSettings } from '../../ui/hooks.js';
import { color, useLayout } from '../../ui/kit.js';
import { Sidebar } from '../../ui/sidebar.js';

/** @param {string} name */
const icon = (name) =>
  /** @param {{color:import('react-native').ColorValue,size:number}} p */
  function TabIcon({ color: c, size }) {
    // RN 0.88's ColorValue is wider than @expo/vector-icons' color prop; tabs pass a string.
    return (
      <Ionicons name={/** @type {any} */ (name)} color={/** @type {string} */ (c)} size={size} />
    );
  };

export default function TabsLayout() {
  const settings = useSettings();
  const pro = usePro();
  // A wide iPad gets a sidebar in place of the bottom tab bar (Split View narrows it back).
  const { sidebar } = useLayout();
  // Demo (client/demo.js) shows fictional data before the paywall: without Pro, only Today and
  // Trends, and only until setup is finished (a lapsed phone still meets the paywall).
  const demo = useDemo();
  const beforeSetup = demo && !settings.onboarded;
  const demoOnly = beforeSetup && !pro;
  if (!settings.onboarded && !beforeSetup) return <Redirect href="/onboarding" />;
  // A hard paywall: the tabs need Pro. Without it the app opens to the lapsed paywall.
  if (!pro && !beforeSetup) return <Redirect href="/lapsed" />;
  return (
    <Tabs
      {...(sidebar ? { tabBar: (/** @type {any} */ props) => <Sidebar {...props} /> } : {})}
      screenOptions={{
        headerShown: false,
        tabBarPosition: sidebar ? 'left' : 'bottom',
        tabBarActiveTintColor: color.accent,
        tabBarInactiveTintColor: color.muted,
        tabBarStyle: { backgroundColor: '#fff', borderTopColor: color.line },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: icon('time-outline'),
          tabBarButtonTestID: 'tab-today',
        }}
      />
      <Tabs.Screen
        name="trends"
        options={{
          title: 'Trends',
          tabBarIcon: icon('bar-chart-outline'),
          tabBarButtonTestID: 'tab-trends',
        }}
      />
      <Tabs.Screen
        name="export"
        options={{
          title: 'Export',
          tabBarIcon: icon('download-outline'),
          tabBarButtonTestID: 'tab-export',
          ...(demoOnly ? { href: null } : {}),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'History',
          tabBarIcon: icon('reload-outline'),
          tabBarButtonTestID: 'tab-history',
          ...(demoOnly ? { href: null } : {}),
        }}
      />
    </Tabs>
  );
}
