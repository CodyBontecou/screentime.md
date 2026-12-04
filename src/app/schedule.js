import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Banner,
  Button,
  Card,
  Label,
  Row,
  Screen,
  Segmented,
  Title,
  Toggle,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { useEntitlement, useSettings } from '../ui/hooks.js';
import { updateSettings } from '../../client/store.js';
import { setScheduleEnabled, syncBackgroundTask } from '../../client/background.js';
import { allowNotifications } from '../../client/notify.js';
import { clock } from '../ui/time.js';
import { copy } from '../../client/platform.js';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function ScheduleScreen() {
  const settings = useSettings();
  const ent = useEntitlement();
  const sc = settings.schedule;
  const [error, setError] = useState('');
  const destination =
    settings.destination.kind === 'endpoint'
      ? 'your endpoint'
      : settings.destination.kind === 'documents'
        ? copy.onThisPhone
        : settings.destination.folderName || 'your folder';

  /** @param {Partial<import('../../core/settings.js').Schedule>} change */
  const set = (change) => updateSettings((x) => ({ ...x, schedule: { ...x.schedule, ...change } }));
  /** @param {boolean} on */
  const toggle = async (on) => {
    if (on && !ent.pro) return router.push('/paywall');
    setError('');
    try {
      setError(await setScheduleEnabled(on));
      if (on && sc.notifyOnFailure) await allowNotifications();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scheduled exports could not be turned on.');
    }
  };
  /** @param {number} delta */
  const shiftTime = (delta) => set({ minuteOfDay: (sc.minuteOfDay + delta + 1440) % 1440 });

  return (
    <Screen testID="screen-schedule" edges={['top', 'bottom']}>
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: 36,
          alignSelf: 'flex-start',
        }}
      >
        <Ionicons name="chevron-back" size={18} color={color.accent} />
        <Text style={{ color: color.accent, fontSize: 15, fontWeight: '500' }}>Back</Text>
      </Pressable>
      <Title>Scheduled exports</Title>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
            Export automatically
          </Text>
          <Text style={s.small}>
            {sc.enabled
              ? `${sc.repeat === 'weekly' ? `${weekdays[sc.weekday]}s` : 'Every day'} at ${clock(sc.minuteOfDay)} → ${destination}`
              : 'Off — export by hand from the Export tab'}
          </Text>
        </View>
        <Toggle
          value={sc.enabled}
          onChange={(v) => void toggle(v)}
          label="Export automatically"
          testID="schedule-toggle"
        />
      </Card>
      {!!error && <Banner tone="warn">{error}</Banner>}

      {sc.enabled && (
        <>
          <Card padded={false}>
            <View style={{ padding: 14, gap: 8 }}>
              <Label>Repeat</Label>
              <Segmented
                label="Repeat"
                value={sc.repeat}
                onChange={(v) => set({ repeat: v })}
                options={[
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                ]}
              />
              {sc.repeat === 'weekly' && (
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {weekdays.map((d, i) => (
                    <Pressable
                      key={d}
                      onPress={() => set({ weekday: i })}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: sc.weekday === i }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: 8,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: sc.weekday === i ? color.ink : color.faint,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '600',
                          color: sc.weekday === i ? '#fff' : color.text2,
                        }}
                      >
                        {d}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
            <Row
              title={sc.repeat === 'weekly' ? `Every ${weekdays[sc.weekday]} at` : 'Every day at'}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TimeButton
                    icon="remove"
                    label="Earlier"
                    testID="schedule-earlier"
                    onPress={() => shiftTime(-15)}
                  />
                  <Text
                    style={[
                      mono,
                      { fontSize: 14, minWidth: 74, textAlign: 'center', color: color.ink },
                    ]}
                    testID="schedule-time"
                  >
                    {clock(sc.minuteOfDay)}
                  </Text>
                  <TimeButton
                    icon="add"
                    label="Later"
                    testID="schedule-later"
                    onPress={() => shiftTime(15)}
                  />
                </View>
              }
            />
            <Row
              title="Exports"
              right={
                <Text style={s.small}>
                  {sc.repeat === 'weekly' ? 'Previous 7 days' : 'Yesterday'}
                </Text>
              }
            />
          </Card>
          <Card padded={false}>
            <Row
              first
              title="Refresh today's note"
              hint="Rewrites today about every 2 hours so your vault stays current."
              right={
                <Toggle
                  value={sc.refreshToday}
                  onChange={(v) => set({ refreshToday: v })}
                  label="Refresh today's note"
                />
              }
            />
            <Row
              title="Retry failed days"
              hint="Re-runs days that failed, oldest first, on the next run."
              right={
                <Toggle
                  value={sc.retryFailed}
                  onChange={(v) => set({ retryFailed: v })}
                  label="Retry failed days"
                />
              }
            />
            <Row
              title="Notify on failure"
              hint="A notification when an export needs attention."
              right={
                <Toggle
                  value={sc.notifyOnFailure}
                  onChange={(v) => {
                    set({ notifyOnFailure: v });
                    if (v) void allowNotifications();
                  }}
                  label="Notify on failure"
                />
              }
            />
          </Card>
          <Button
            kind="quiet"
            label="Re-check background access"
            onPress={() =>
              void syncBackgroundTask()
                .then(setError)
                .catch((e) => setError(e instanceof Error ? e.message : String(e)))
            }
          />
        </>
      )}
      <Text style={s.small}>
        {copy.backgroundOS} decides when background work runs. A missed run catches up at the next
        chance or when you open the app. Days are exported once they are complete, so late
        {Platform.OS === 'android' ? ' usage' : ' Screen Time'} data isn&apos;t cut off.
      </Text>
    </Screen>
  );
}

/** @param {{icon:string,label:string,onPress:()=>void,testID:string}} props */
function TimeButton({ icon, label, onPress, testID }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      hitSlop={6}
      style={{
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: color.faint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={/** @type {any} */ (icon)} size={16} color={color.ink} />
    </Pressable>
  );
}
