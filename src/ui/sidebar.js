import { Image, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SIDEBAR_WIDTH, color } from './kit.js';
import { useSettings } from './hooks.js';
import { whenLabel } from './time.js';
import { nextOccurrence } from '../../core/schedule.js';

const icon = require(/** @type {string} */ ('../../assets/icon/icon.png'));

/**
 * The tab bar on a wide iPad: the same four tabs as a sidebar, with the next scheduled note under
 * them. It keeps each tab's `tabBarButtonTestID`, so e2e tests find `tab-today` etc. on both.
 * @param {import('expo-router/build/layouts/Tabs').BottomTabBarProps} props
 */
export function Sidebar({ state, descriptors, emitter, navigateToTab }) {
  const settings = useSettings();
  const next = settings.schedule.enabled
    ? whenLabel(nextOccurrence(settings.schedule, Date.now()))
    : null;
  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left']}
      style={{
        width: SIDEBAR_WIDTH,
        backgroundColor: color.card,
        borderRightWidth: 1,
        borderRightColor: color.line,
      }}
      testID="sidebar"
    >
      <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: 20, paddingBottom: 16, gap: 24 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8 }}>
          <Image source={icon} style={{ width: 30, height: 30, borderRadius: 8 }} />
          <Text style={{ fontSize: 17, fontWeight: '700', color: color.ink }}>screentime.md</Text>
        </View>
        <View style={{ gap: 2 }} accessibilityRole="tablist">
          {state.routes.map((route, index) => {
            const options = descriptors[route.key]?.options ?? {};
            // Hidden tabs (Tabs.Screen href: null), e.g. Export and History in demo before Pro.
            if (/** @type {{href?:unknown}} */ (options).href === null) return null;
            const focused = state.index === index;
            const label = typeof options.title === 'string' ? options.title : route.name;
            const tint = focused ? color.accentInk : color.ink;
            const onPress = () => {
              // As the stock tab bar does: listeners may cancel the press.
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            };
            return (
              <Pressable
                key={route.key}
                onPress={onPress}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: focused }}
                testID={options.tabBarButtonTestID}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 44,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  backgroundColor: focused ? color.accentSoft : pressed ? color.faint : undefined,
                })}
              >
                {options.tabBarIcon?.({ focused, color: tint, size: 20 })}
                <Text style={{ fontSize: 16, fontWeight: focused ? '600' : '400', color: tint }}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flex: 1 }} />
        <Pressable
          onPress={() => router.push('/schedule')}
          accessibilityRole="button"
          accessibilityLabel={next ? `Next note, ${next}` : 'Scheduled notes, off'}
          testID="sidebar-schedule"
          style={({ pressed }) => ({
            borderRadius: 12,
            padding: 14,
            gap: 4,
            backgroundColor: color.ground,
            borderWidth: 1,
            borderColor: color.line,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="time-outline" size={16} color={color.accentInk} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: color.ink }}>
              {next ? 'Next note' : 'Scheduled notes'}
            </Text>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 18, color: color.text2 }}>
            {next ?? 'Off. Set up a note every morning.'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
