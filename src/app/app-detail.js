import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Banner,
  Button,
  Card,
  Screen,
  Segmented,
  Stat,
  color,
  mono,
  s,
  series,
} from '../ui/kit.js';
import { DayBars, Heatmap, UsageList } from '../ui/charts.js';
import { AreaTrend, ChangeBadge, InsightStrip, StatTiles } from '../ui/overview.js';
import { viewOptions } from '../ui/devices.js';
import { useAliases, useCombined, useDays, useDemo, usePrefs, useSyncState } from '../ui/hooks.js';
import { today } from '../../client/data.js';
import { ownDevice } from '../../client/combined.js';
import { sampleMode } from '../../client/env.js';
import { appHistory, appInsights, phoneDays } from '../../core/app-detail.js';
import { localHourSlots } from '../../core/days.js';
import { unnamed } from '../../core/names.js';
import { sharePct } from '../../core/overview.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';

const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Monday first. */
const weekOrder = [1, 2, 3, 4, 5, 6, 0];
/** @param {string} date */
const shortDay = (date) => {
  const [, m = 1, d = 1] = date.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`;
};
/** @param {string|string[]|undefined} v */
const param = (v) => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));

/** One app over the last 7 or 30 days, on the devices the Today and Trends switcher shows: the
 * picked day, the period's average, total, change and streaks, time per day split by device,
 * hours of the day, a weekday × hour grid, pickups and notifications (phones report them), and
 * totals per device. Opened from an app's row on Today or Trends. */
export default function AppDetailScreen() {
  const params = useLocalSearchParams();
  const ref = { name: param(params.name), identifier: param(params.id) || null };
  const [count, setCount] = useState(7);
  const [picked, setPicked] = useState(/** @type {string|null} */ (null));
  const [hour, setHour] = useState(/** @type {number|null} */ (null));
  const last = today();
  // The period and the one just before it, for the change.
  const own = useDays(last, count * 2);
  const sync = useSyncState();
  const p = usePrefs();
  const names = useAliases();
  const demo = useDemo();
  const multi = sampleMode || (!!sync.folderId && !demo);
  const combined = useCombined(last, count * 2, multi);
  const phoneLabel = ownDevice().name;
  const { value: mode, options } = viewOptions(combined.data, p.view, phoneLabel);
  const useOwn = mode === 'phone' && (!combined.data || !combined.data.ownAvailable);
  const all = useOwn
    ? phoneDays(
        (own.data?.apps ?? []).map((d) => ({ date: d.date, series: d.series })),
        { key: 'phone', label: phoneLabel, platform: 'ios' },
      )
    : (combined.data?.combined ?? []);
  const loadedDays = useOwn ? (own.data?.days ?? []) : (combined.data?.days ?? []);
  const filter = mode === 'phone' ? (useOwn ? 'phone' : (combined.data?.ownId ?? 'phone')) : mode;
  const ready = all.length === count * 2;
  const slots = localHourSlots(loadedDays.slice(count));
  const h = appHistory(all.slice(count), slots, ref, filter);
  const before = appHistory(all.slice(0, count), [], ref, filter);
  const insights = appInsights(h, before, count);
  const change =
    before.totalMinutes > 0 ? (h.totalMinutes - before.totalMinutes) / before.totalMinutes : null;
  const day = h.days.find((d) => d.date === picked) ?? h.days[h.days.length - 1];
  const isToday = day?.date === last;
  const dayWord = isToday ? 'Today' : day ? shortDay(day.date) : '';
  /** Same colour for a device on every day. */
  const deviceColor = new Map(
    h.devices.map((d, i) => [d.key, series[i % series.length] ?? color.accent]),
  );
  const maxDay = Math.max(1, ...h.days.map((d) => d.minutes));
  const avgLevel = h.averageMinutes / maxDay;
  const id = h.identifiers[0] ?? ref.identifier ?? '';
  const label =
    mode === 'phone' ? phoneLabel : (options.find((o) => o.key === mode)?.label ?? 'All devices');
  const hours = (day?.hours ?? []).map((m, i) => ({ hour: i, minutes: m, apps: [] }));
  const pickedHour = hour === null ? null : hours[hour];
  const status = useOwn ? own.status : combined.status;
  const error = useOwn ? own.error : combined.error;
  return (
    <Screen testID="screen-app" edges={['top', 'bottom']}>
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        hitSlop={8}
        testID="app-back"
        style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}
      >
        <Text style={{ fontSize: 15, color: color.accent }}>‹ Back</Text>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: 13,
            backgroundColor: color.faint,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 22, fontWeight: '600', color: color.text2 }}>
            {(h.name.trim()[0] ?? '?').toUpperCase()}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.kicker} numberOfLines={1}>
            {`${label}${h.category ? ` · ${h.category}` : ''}`}
          </Text>
          {/* The id sits on a View: iOS drops testIDs from Text in the accessibility tree. */}
          <View testID="app-name" accessible accessibilityRole="header" accessibilityLabel={h.name}>
            <Text style={[s.title, { fontSize: 26 }]} numberOfLines={2}>
              {h.name}
            </Text>
          </View>
          {!!id && id !== h.name && (
            <Text style={[mono, { fontSize: 11, color: color.muted }]} numberOfLines={1}>
              {id}
            </Text>
          )}
        </View>
      </View>
      {sampleMode && <Banner>Sample data — these numbers are fictional.</Banner>}
      <Segmented
        label="Period"
        value={String(count)}
        options={[
          { value: '7', label: '7 days' },
          { value: '30', label: '30 days' },
        ]}
        onChange={(v) => {
          setCount(v === '30' ? 30 : 7);
          setPicked(null);
          setHour(null);
        }}
      />
      {status === 'error' && !ready && <Banner tone="warn">{error}</Banner>}
      {!ready && status !== 'error' && <ActivityIndicator style={{ marginTop: 40 }} />}
      {ready && day && (
        <>
          <Card style={{ gap: 12 }}>
            <View style={{ gap: 4 }} testID="app-day" accessible>
              <Text style={s.label}>{dayWord}</Text>
              <Text style={[mono, { fontSize: 38, fontWeight: '500', color: color.ink }]}>
                {day.known ? formatMinutes(day.minutes) : 'No records'}
              </Text>
              {day.known && (
                <Text style={s.small}>
                  {`${day.dayMinutes > 0 ? `${sharePct(day.minutes / day.dayMinutes)} of ${formatMinutes(day.dayMinutes)}` : 'No screen time'}${day.rank ? ` · #${day.rank} app` : ''}`}
                </Text>
              )}
            </View>
            {(day.pickups !== null || day.notifications !== null) && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {day.pickups !== null && <Stat label="Pickups" value={String(day.pickups)} />}
                {day.notifications !== null && (
                  <Stat label="Notifications" value={String(day.notifications)} />
                )}
              </View>
            )}
          </Card>
          <StatTiles
            tiles={[
              {
                label: 'Daily average',
                value: formatMinutes(h.averageMinutes),
                detail: `Used ${h.usedDays} of ${h.knownDays} days`,
                icon: 'trending-up',
                tint: color.good,
                testID: 'app-average',
              },
              {
                label: `Total, ${count} days`,
                value: formatMinutes(h.totalMinutes),
                detail: h.screenMinutes
                  ? `${sharePct(h.totalMinutes / h.screenMinutes)} of screen time`
                  : 'No screen time',
                icon: 'time-outline',
                tint: color.accent,
                testID: 'app-total',
              },
              {
                label: 'Streak',
                value: `${h.streak} day${h.streak === 1 ? '' : 's'}`,
                detail: `Best ${h.longestStreak}`,
                icon: 'flame',
                tint: color.warn,
                testID: 'app-streak',
              },
              h.pickups !== null
                ? {
                    label: 'Pickups',
                    value: String(h.pickups),
                    detail: h.knownDays ? `${Math.round(h.pickups / h.knownDays)} a day` : '',
                    icon: 'phone-portrait-outline',
                    tint: color.text2,
                    testID: 'app-pickups',
                  }
                : {
                    label: 'Highest rank',
                    value: h.bestRank ? `#${h.bestRank}` : '—',
                    detail: h.busiest ? `Most on ${shortDay(h.busiest.date)}` : 'Not used',
                    icon: 'star-outline',
                    tint: color.accent,
                    testID: 'app-rank',
                  },
            ]}
          />
          <ChangeBadge
            pct={change === null ? null : Math.round(change * 100)}
            label={`vs the ${count} days before`}
            testID="app-change"
          />
          <InsightStrip insights={insights} testID="app-insights" idPrefix="app-insight-" />
          <Card style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                columnGap: 8,
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                Time per day
              </Text>
              <Text style={s.small}>{`average ${formatMinutes(h.averageMinutes)}`}</Text>
            </View>
            <View testID="app-trend" style={{ height: 120 }}>
              <View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: Math.round(avgLevel * 100),
                  borderTopWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: color.muted,
                }}
                pointerEvents="none"
              />
              <View
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'flex-end',
                  gap: count > 7 ? 2 : 8,
                }}
              >
                {h.days.map((d) => {
                  const on = d.date === day.date;
                  const text = d.known
                    ? `${shortDay(d.date)}, ${formatMinutes(d.minutes)}`
                    : `${shortDay(d.date)}, no records`;
                  return (
                    <Pressable
                      key={d.date}
                      onPress={() => {
                        setPicked(d.date);
                        setHour(null);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={text}
                      accessibilityState={{ selected: on }}
                      testID={`app-day-${d.date}`}
                      style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}
                    >
                      <View
                        style={{
                          height: d.known
                            ? Math.max(d.minutes ? 3 : 0, (d.minutes / maxDay) * 100)
                            : 4,
                          borderRadius: 3,
                          overflow: 'hidden',
                          backgroundColor: d.known ? 'transparent' : color.unknown,
                          flexDirection: 'column-reverse',
                          borderWidth: on ? 1.5 : 0,
                          borderColor: color.ink,
                        }}
                      >
                        {h.devices
                          .map((dev) => d.perDevice.find((x) => x.key === dev.key))
                          .filter((x) => !!x)
                          .map((x) => (
                            <View
                              key={x.key}
                              style={{ flex: x.minutes, backgroundColor: deviceColor.get(x.key) }}
                            />
                          ))}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                columnGap: 8,
              }}
            >
              <Text style={[mono, { fontSize: 10, color: color.muted }]}>
                {shortDay(h.days[0]?.date ?? '')}
              </Text>
              <Text style={[mono, { fontSize: 10, color: color.muted }]}>
                {shortDay(h.days[h.days.length - 1]?.date ?? '')}
              </Text>
            </View>
            {h.devices.length > 1 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {h.devices.map((d) => (
                  <View key={d.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        backgroundColor: deviceColor.get(d.key),
                      }}
                    />
                    <Text style={{ fontSize: 11, color: color.muted }}>{d.label}</Text>
                  </View>
                ))}
              </View>
            )}
            <Text style={s.small}>Tap a day to see it above and by hour below.</Text>
          </Card>
          <Card style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                columnGap: 8,
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                {`By hour · ${dayWord}`}
              </Text>
              <Text style={s.small} testID="app-hour-detail">
                {pickedHour
                  ? `${hourLabel(pickedHour.hour)} · ${pickedHour.minutes === null ? 'unknown' : formatMinutes(pickedHour.minutes)}`
                  : 'Tap an hour'}
              </Text>
            </View>
            {hours.some((x) => x.minutes) ? (
              <AreaTrend hours={hours} selected={hour} onSelect={setHour} />
            ) : (
              <Text style={s.small}>{`Not used ${isToday ? 'yet today' : 'on this day'}.`}</Text>
            )}
          </Card>
          <Card style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                columnGap: 8,
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                When you use it
              </Text>
              <Text style={s.small}>
                {h.peakHour === null
                  ? 'average per hour'
                  : `most ${hourLabel(h.peakHour)}–${hourLabel((h.peakHour + 1) % 24)}`}
              </Text>
            </View>
            <Heatmap
              rows={weekOrder.map((w) => ({
                label: (weekday[w] ?? '').slice(0, 1),
                hours: h.heatmap[w] ?? [],
              }))}
            />
            <Text style={s.small}>Average per weekday and hour. Grey: unknown or unused.</Text>
          </Card>
          <Card style={{ gap: 10 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
              Average by weekday
            </Text>
            <DayBars
              highlightLast={false}
              values={weekOrder.map((w) => ({
                label: weekday[w] ?? '',
                minutes: h.weekdays[w] ?? null,
              }))}
            />
          </Card>
          {h.devices.length > 0 && (
            <Card style={{ paddingVertical: 6 }}>
              <View>
                <Text
                  style={{ fontSize: 15, fontWeight: '600', color: color.ink, paddingVertical: 10 }}
                >
                  By device
                </Text>
                <UsageList
                  items={h.devices.map((d) => ({
                    key: d.key,
                    name: d.label,
                    detail: `${d.days} day${d.days === 1 ? '' : 's'}`,
                    minutes: d.minutes,
                    testID: `app-device-${d.key}`,
                  }))}
                />
              </View>
            </Card>
          )}
          {/* Apps Screen Time names itself keep that name; bundle-ID-only and renamed ones can change. */}
          {!!id && (unnamed(id, h.name) || !!names[id]) && (
            <Button
              kind="outline"
              label={unnamed(id, h.name) ? 'Name this app' : 'Rename'}
              testID="app-rename"
              onPress={() => router.push({ pathname: '/name-app', params: { id, name: h.name } })}
            />
          )}
        </>
      )}
    </Screen>
  );
}
