import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Button, Card, Label, Row, Segmented, Toggle, color, mono } from './kit.js';
import { allowNotifications } from '../../client/notify.js';
import { clock } from './time.js';
import {
  lookbackDays,
  maxEvery,
  maxLookbackDays,
  refreshLabel,
  refreshOptions,
  windowLabel,
} from '../../core/schedule.js';
import { dateKey } from '../../core/days.js';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** An automation's schedule: repeat, time, days per run, include and refresh today, retries and
 * the failure notification. The on/off switch belongs to the caller. Test ids keep the
 * `schedule-` prefix of the single Scheduled exports screen this replaced.
 * @param {{schedule:import('../../core/settings.js').Schedule,onChange:(patch:Partial<import('../../core/settings.js').Schedule>)=>void}} props */
export function ScheduleSection({ schedule: sc, onChange: set }) {
  /** @param {number} delta */
  const shiftTime = (delta) => set({ minuteOfDay: (sc.minuteOfDay + delta + 1440) % 1440 });
  const today = dateKey(new Date());
  const anchor = sc.anchor ?? today;
  /** @param {number} delta */
  const shiftAnchor = (delta) => {
    const [y = 0, m = 1, d = 1] = anchor.split('-').map(Number);
    set({ anchor: dateKey(new Date(y, m - 1, d + delta)) });
  };
  const days = lookbackDays(sc);
  /** @param {number} delta */
  const shiftDays = (delta) =>
    set({ lookbackDays: Math.min(maxLookbackDays, Math.max(1, days + delta)) });

  return (
    <>
      <Card padded={false}>
        <View style={{ padding: 14, gap: 8 }}>
          <Label>Repeat</Label>
          <Segmented
            label="Repeat"
            idPrefix="schedule-repeat"
            value={sc.repeat}
            onChange={(v) =>
              set(v === 'custom' && !sc.anchor ? { repeat: v, anchor: today } : { repeat: v })
            }
            options={[
              { value: 'daily', label: 'Daily' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          {sc.repeat === 'custom' && (
            <Segmented
              label="Repeat unit"
              idPrefix="schedule-unit"
              value={sc.unit}
              onChange={(v) => set({ unit: v })}
              options={[
                { value: 'day', label: 'Days' },
                { value: 'week', label: 'Weeks' },
                { value: 'month', label: 'Months' },
              ]}
            />
          )}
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
        {sc.repeat === 'custom' && (
          <>
            <Row
              title="Every"
              right={
                <Stepper
                  value={`${sc.every} ${sc.unit}${sc.every === 1 ? '' : 's'}`}
                  testID="schedule-every"
                  onLess={() => set({ every: Math.max(1, sc.every - 1) })}
                  onMore={() => set({ every: Math.min(maxEvery, sc.every + 1) })}
                />
              }
            />
            <Row
              title="Starting"
              right={
                <Stepper
                  value={anchor === today ? 'Today' : anchor}
                  testID="schedule-anchor"
                  onLess={() => shiftAnchor(-1)}
                  onMore={() => shiftAnchor(1)}
                />
              }
            />
          </>
        )}
        <Row
          title={
            sc.repeat === 'weekly'
              ? `Every ${weekdays[sc.weekday]} at`
              : sc.repeat === 'daily'
                ? 'Every day at'
                : 'At'
          }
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
          title="Days per run"
          hint={`${windowLabel(sc)}.${sc.lookbackDays === null ? ' Matches the schedule.' : ''}`}
          right={
            <Stepper
              value={String(days)}
              testID="schedule-days"
              onLess={() => shiftDays(-1)}
              onMore={() => shiftDays(1)}
            />
          }
        />
        {sc.lookbackDays !== null && (
          <Button
            kind="quiet"
            label="Match the schedule"
            onPress={() => set({ lookbackDays: null })}
          />
        )}
        <Row
          title="Include today"
          hint="Also writes today so far; the next run rewrites it once the day is complete."
          right={
            <Toggle
              value={sc.includeToday}
              onChange={(v) => set({ includeToday: v })}
              label="Include today"
              testID="schedule-include-today"
            />
          }
        />
      </Card>
      <Card padded={false}>
        <Row
          first
          title="Refresh today's note"
          hint={`Rewrites today ${refreshLabel(sc.refreshMinutes).toLowerCase()} or so, so your vault stays current.`}
          right={
            <Toggle
              value={sc.refreshToday}
              onChange={(v) => set({ refreshToday: v })}
              label="Refresh today's note"
              testID="schedule-refresh-today"
            />
          }
        />
        {sc.refreshToday && (
          <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
            <Segmented
              label="Refresh interval"
              idPrefix="schedule-refresh"
              value={String(sc.refreshMinutes)}
              onChange={(v) => set({ refreshMinutes: Number(v) })}
              options={refreshOptions.map((m) => ({
                value: String(m),
                label: m < 60 ? `${m}m` : `${m / 60}h`,
              }))}
            />
          </View>
        )}
        <Row
          title="Retry failed days"
          hint="Re-runs only the days that failed, oldest first, on the next run."
          right={
            <Toggle
              value={sc.retryFailed}
              onChange={(v) => set({ retryFailed: v })}
              label="Retry failed days"
              testID="schedule-retry"
            />
          }
        />
        <Row
          title="Notify on failure"
          hint="A notification when an export needs attention. Tap it to retry the failed days."
          right={
            <Toggle
              value={sc.notifyOnFailure}
              onChange={(v) => {
                set({ notifyOnFailure: v });
                if (v) void allowNotifications();
              }}
              label="Notify on failure"
              testID="schedule-notify"
            />
          }
        />
      </Card>
    </>
  );
}

/** @param {{value:string,testID:string,onLess:()=>void,onMore:()=>void}} props */
export function Stepper({ value, testID, onLess, onMore }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <TimeButton icon="remove" label="Less" testID={`${testID}-less`} onPress={onLess} />
      <Text
        style={[mono, { fontSize: 14, minWidth: 74, textAlign: 'center', color: color.ink }]}
        testID={testID}
      >
        {value}
      </Text>
      <TimeButton icon="add" label="More" testID={`${testID}-more`} onPress={onMore} />
    </View>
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
