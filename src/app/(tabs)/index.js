import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Banner, Button, Card, Screen, Stat, Title, color, mono, s } from '../../ui/kit.js';
import { HourBars } from '../../ui/charts.js';
import { useAliases, useCombined, useDays, usePrefs, useSyncState } from '../../ui/hooks.js';
import {
  AppList,
  CategoryCard,
  DeviceSwitcher,
  DeviceTotals,
  SyncWarnings,
  healthById,
  viewOptions,
} from '../../ui/devices.js';
import { today } from '../../../client/data.js';
import { updatePrefs } from '../../../client/prefs.js';
import { ownDevice } from '../../../client/combined.js';
import { dateTitle } from '../../../core/format.js';
import { formatMinutes, hourLabel } from '../../../core/summary.js';
import { combinedView, deviceView, seriesView } from '../../../core/multi-device.js';
import { goalStatus } from '../../../core/insights.js';
import { sampleMode } from '../../../client/env.js';

export default function TodayScreen() {
  const date = today();
  const { status, data, error, reload } = useDays(date, 1);
  const sync = useSyncState();
  const p = usePrefs();
  const names = useAliases();
  const multi = sampleMode || !!sync.folderId;
  const combined = useCombined(date, 1, multi);
  const [picked, setPicked] = useState(/** @type {number|null} */ (null));
  const series = data?.apps[0]?.series ?? [];
  const main = series[0];
  const phoneLabel = ownDevice().name;
  const { value: mode, options } = viewOptions(combined.data, p.view, phoneLabel);
  const c = combined.data?.combined[0];
  const view =
    mode === 'phone' || !c
      ? seriesView(main, data?.websites[0]?.series[0])
      : mode === 'all'
        ? combinedView(c)
        : deviceView(c, mode);
  const label =
    mode === 'phone' ? main?.device : (options.find((o) => o.key === mode)?.label ?? '');
  const hour = picked === null ? null : view.hours.find((h) => h.hour === picked);
  const ready = mode === 'phone' ? !!data : !!combined.data;
  const goal = p.goals.dailyMinutes;
  return (
    <Screen testID="screen-today">
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}
      >
        <Title kicker={dateTitle(date)}>Today</Title>
        {!!label && (
          <Text style={[s.small, { paddingBottom: 6, flexShrink: 1 }]} numberOfLines={1}>
            {label}
          </Text>
        )}
      </View>
      {sampleMode && <Banner>Sample data — these numbers are fictional.</Banner>}
      {multi && <SyncWarnings data={combined.data} lastError={sync.lastError} />}
      {options.length > 0 && (
        <DeviceSwitcher
          value={mode}
          options={options}
          onChange={(v) => {
            setPicked(null);
            updatePrefs({ view: v });
          }}
        />
      )}
      {!!data?.own.ambiguous && (
        <View style={{ gap: 8 }} testID="own-ambiguous">
          <Banner tone="warn">
            Screen Time on this Apple Account reports more than one iPhone. Choose which one this
            is, so its time shows as “This iPhone” and it syncs as itself.
          </Banner>
          <Button
            kind="outline"
            label="Choose this iPhone"
            testID="own-choose"
            onPress={() => router.push('/which-iphone')}
          />
        </View>
      )}
      {status === 'error' && (
        <View style={{ gap: 8 }} testID="own-access-note">
          {/* With other devices synced, missing access on this phone is a note, not a dead end. */}
          <Banner tone={options.length ? 'info' : 'warn'}>
            {options.length ? `${error} Showing your other devices.` : error}
          </Banner>
          <Button
            kind="outline"
            label="Review access"
            onPress={() => router.push('/onboarding?step=3')}
          />
        </View>
      )}
      {status === 'loading' && !data && <ActivityIndicator style={{ marginTop: 40 }} />}
      {ready && (
        <>
          <Card style={{ gap: 14 }}>
            <View style={{ gap: 4 }}>
              <Text style={s.label}>
                {mode === 'all' ? 'Combined device time' : 'Observed screen time'}
              </Text>
              <Text
                style={[mono, { fontSize: 38, fontWeight: '500', color: color.ink }]}
                testID="today-total"
              >
                {formatMinutes(view.minutes)}
              </Text>
              {goal !== null && view.minutes !== null && (
                <Text
                  style={[
                    s.small,
                    goalStatus(view.minutes, goal).state !== 'under' && { color: color.warn },
                  ]}
                  testID="today-goal"
                >
                  {`${goalStatus(view.minutes, goal).pct}% of your ${formatMinutes(goal)} daily goal`}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {view.pickups !== null && <Stat label="Pickups" value={String(view.pickups)} />}
              {view.notifications !== null && (
                <Stat label="Notifications" value={String(view.notifications)} />
              )}
              <Stat label="Apps used" value={String(view.apps.length)} />
            </View>
          </Card>
          {mode === 'all' && (
            <DeviceTotals view={view} health={healthById(combined.data)} data={combined.data} />
          )}
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>By hour</Text>
              <Text style={[s.small, { flexShrink: 1 }]} testID="hour-detail" numberOfLines={1}>
                {hour
                  ? `${hourLabel(hour.hour)} · ${
                      hour.minutes === null
                        ? 'unknown'
                        : `${Math.round(hour.minutes)} min · ${hour.apps
                            .slice(0, 2)
                            .map((a) => a.name)
                            .join(', ')}`
                    }`
                  : 'Tap an hour'}
              </Text>
            </View>
            {view.hours.length && view.minutes !== null ? (
              <HourBars hours={view.hours} selected={picked} onSelect={setPicked} />
            ) : (
              <Text style={s.small}>No screen-time records today yet.</Text>
            )}
            <View style={{ flexDirection: 'row', gap: 14 }}>
              <Legend tone={color.accent} label="Observed" />
              <Legend tone={color.unknown} label="No records (unknown)" />
            </View>
            {!!view.unallocated && (
              <Text style={s.small}>
                {view.unallocated} records span more than one hour; they count in the total but not
                per hour.
              </Text>
            )}
          </Card>
          {!!view.apps.length && (
            <AppList
              title={mode === 'all' ? 'Top apps, all devices' : 'Top apps'}
              items={view.apps.slice(0, 5)}
              aliases={names}
              right={
                <Button kind="quiet" label="See week" onPress={() => router.navigate('/trends')} />
              }
            />
          )}
          <CategoryCard
            title={mode === 'all' ? 'Categories, all devices' : 'Categories'}
            categories={view.categories}
            testID="today-categories"
          />
          {mode === 'phone' && (data?.apps[0]?.otherSeries ?? 0) > 0 && (
            <Text style={s.small}>
              {data?.apps[0]?.otherSeries} other device(s) on this Screen Time account aren't shown.
              Change this in Export › Devices.
            </Text>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16 }}>
            <Button
              kind="quiet"
              label="Refresh"
              onPress={() => {
                void reload();
                void combined.reload();
              }}
              testID="today-refresh"
            />
            <Button
              kind="quiet"
              label="Goals & summary"
              onPress={() => router.push('/nudges')}
              testID="today-nudges"
            />
          </View>
        </>
      )}
    </Screen>
  );
}

/** @param {{tone:string,label:string}} props */
function Legend({ tone, label }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: tone }} />
      <Text style={{ fontSize: 11, color: color.muted }}>{label}</Text>
    </View>
  );
}
