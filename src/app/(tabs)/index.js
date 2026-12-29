import { useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  Banner,
  Button,
  Card,
  Col,
  Columns,
  Screen,
  Segmented,
  Stat,
  Title,
  color,
  mono,
  s,
  useLayout,
} from '../../ui/kit.js';
import {
  AreaTrend,
  Breakdown,
  ChangeBadge,
  InsightStrip,
  ShareDonut,
  StatTiles,
} from '../../ui/overview.js';
import {
  useAliases,
  useCombined,
  useDays,
  useDemo,
  usePlaceSettings,
  usePlaces,
  usePrefs,
  useSyncState,
} from '../../ui/hooks.js';
import { DemoOffer } from '../../ui/demo.js';
import { requestUsageAccess } from '../../../client/access.js';
import { startDemo } from '../../../client/demo.js';
import { copy } from '../../../client/platform.js';
import { cannotShare } from '../../../client/usage.js';
import {
  HourPlaces,
  PlaceCard,
  PlaceLegend,
  PlaceLink,
  PlaceStrip,
  PlacesPromo,
  placeColors,
  shortDay,
} from '../../ui/places.js';
import { openWhereday, updatePlaceSettings } from '../../../client/places.js';
import { WAITING, exportAgeDays, placeTotals, sumPlaceTotals } from '../../../core/places.js';
import {
  AppList,
  CategoryCard,
  DeviceSwitcher,
  DeviceTotals,
  SyncWarnings,
  healthById,
  viewOptions,
} from '../../ui/devices.js';
import { addDays, today } from '../../../client/data.js';
import { updatePrefs } from '../../../client/prefs.js';
import { ownDevice } from '../../../client/combined.js';
import { dateTitle } from '../../../core/format.js';
import { formatMinutes, hourLabel } from '../../../core/summary.js';
import { combinedView, deviceView, seriesView } from '../../../core/multi-device.js';
import { goalStatus } from '../../../core/insights.js';
import { changePct, overviewInsights, peakHour, shareSlices } from '../../../core/overview.js';
import { sampleMode, storeShots } from '../../../client/env.js';

export default function TodayScreen() {
  const date = today();
  // A week, like Trends (same cached read): today is the last day, the rest give the
  // comparison with yesterday and the 7-day average.
  const { status, data, error, access, reload } = useDays(date, 7);
  const sync = useSyncState();
  const p = usePrefs();
  const names = useAliases();
  const demo = useDemo();
  // Demo data is never mixed with the other devices in the sync folder.
  const multi = sampleMode || (!!sync.folderId && !demo);
  const combined = useCombined(date, 7, multi);
  const [picked, setPicked] = useState(/** @type {number|null} */ (null));
  /** Top apps by time in front, or by time open (focused or not). */
  const [metric, setMetric] = useState(/** @type {'focused'|'running'} */ ('focused'));
  const series = data?.apps.at(-1)?.series ?? [];
  const main = series[0];
  const phoneLabel = ownDevice().name;
  const { value: mode, options } = viewOptions(combined.data, p.view, phoneLabel);
  const days = combined.data?.combined ?? [];
  /** The chosen view of the day `back` days before today. @param {number} back */
  const viewAt = (back) => {
    const c = days.at(-1 - back);
    return mode === 'phone' || !c
      ? seriesView(
          data?.apps.at(-1 - back)?.series[0],
          data?.websites.at(-1 - back)?.series[0],
          data?.running?.at(-1 - back)?.series[0] ?? null,
        )
      : mode === 'all'
        ? combinedView(c)
        : deviceView(c, mode);
  };
  const view = viewAt(0);
  const before = viewAt(1);
  const yesterday = before.minutes;
  // Today is unfinished: compare the clock hours already over with the same hours yesterday.
  const nowHour = new Date().getHours();
  /** @param {import('../../../core/summary.js').HourTotal[]} hours */
  const upToNow = (hours) => {
    const known = hours.filter((h) => h.hour < nowHour && h.minutes !== null);
    return known.length ? known.reduce((a, h) => a + (h.minutes ?? 0), 0) : null;
  };
  const earlier = [1, 2, 3, 4, 5, 6].map((b) => viewAt(b).minutes ?? 0).filter((m) => m > 0);
  const weekAverage = earlier.length ? earlier.reduce((a, m) => a + m, 0) / earlier.length : null;
  const peak = peakHour(view.hours);
  // Under half a minute shows as "0m": not a top app yet.
  const topApp = view.apps.find((a) => a.minutes >= 0.5);
  const slices = shareSlices(view.apps);
  const insights = overviewInsights({
    scope: 'day',
    today: true,
    minutes: view.minutes,
    apps: view.apps,
    categories: view.categories,
    peakHour: peak?.hour ?? null,
    peakHourMinutes: peak?.minutes ?? 0,
  });
  const label =
    mode === 'phone' ? main?.device : (options.find((o) => o.key === mode)?.label ?? '');
  const hour = picked === null ? null : view.hours.find((h) => h.hour === picked);
  const ready = mode === 'phone' ? !!data : !!combined.data;
  const goal = p.goals.dailyMinutes;
  // Places from Whereday (docs/places.md): labels per hour, totals for today, and colours ranked
  // over the week so a place keeps its colour on Today and Trends.
  const ps = usePlaceSettings();
  const placeLoad = usePlaces(date, 7);
  const loaded = placeLoad.data;
  const connected = !!ps.folderId;
  const showPlaces = connected && !!loaded && !loaded.error && loaded.days.length > 0;
  // Today's file is written at Whereday's export time (9 PM by default): until then today's
  // later hours are waiting for it, not unknown.
  const waitingFrom =
    showPlaces && !loaded?.days.includes(date) ? (loaded?.newestExport ?? null) : null;
  const todayPlaces = (loaded?.hours[date] ?? []).map((h) =>
    waitingFrom !== null && h.kind === 'unknown' && h.end > waitingFrom
      ? { ...h, name: WAITING }
      : h,
  );
  const placesToday = placeTotals(view.hours, todayPlaces);
  const placeWeek = sumPlaceTotals(
    [0, 1, 2, 3, 4, 5, 6].map((b) =>
      placeTotals(viewAt(b).hours, loaded?.hours[addDays(date, -b)] ?? []),
    ),
  );
  const colors = placeColors(placeWeek);
  const pickedPlace = picked === null ? null : todayPlaces.find((x) => x.hour === picked);
  const age = exportAgeDays(loaded?.newestExport ?? null, Date.now());
  const waitingForToday = waitingFrom !== null;
  const { columns } = useLayout();
  // This phone's own usage can't be read: turned off (it can be turned on here), or never given to
  // apps by iOS (then the Mac's is what Today can show). With nothing else to show, it is the screen.
  const viewOnly = cannotShare(access);
  const noAccess = !!access && status === 'error';
  const blank = noAccess && !data && !options.length;
  const [asking, setAsking] = useState('');
  const turnOn = async () => {
    // Android needs its Usage Access disclosure first; it is on the setup screen.
    if (Platform.OS === 'android') {
      router.push('/onboarding?step=access');
      return;
    }
    setAsking('busy');
    const result = await requestUsageAccess();
    setAsking(result.status === 'authorized' || cannotShare(result.status) ? '' : result.message);
    await reload();
  };
  const turnOnButton = (/** @type {'primary'|'outline'} */ kind) => (
    <Button
      kind={kind}
      label="Turn on"
      disabled={asking === 'busy'}
      onPress={() => void turnOn()}
      testID="today-turn-on"
    />
  );
  // The cards, laid out below: one column on a phone, a grid on a wide iPad.
  const totalCard = (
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
          <ChangeBadge
            pct={changePct(upToNow(view.hours), upToNow(before.hours))}
            label={`vs yesterday by ${hourLabel(nowHour)}`}
            testID="today-change"
          />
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
    </>
  );
  const insightStrip = (
    <>
      <InsightStrip insights={insights} testID="today-insights" />
    </>
  );
  const tiles = (
    <>
      {view.minutes !== null && (
        <StatTiles
          tiles={[
            {
              label: 'Peak hour',
              value: peak ? hourLabel(peak.hour) : '—',
              detail: peak ? formatMinutes(peak.minutes) : 'No hourly records',
              icon: 'flame',
              tint: color.warn,
              testID: 'tile-peak',
            },
            {
              label: 'Top app',
              value: topApp ? formatMinutes(topApp.minutes) : '—',
              detail: topApp?.name ?? 'None yet',
              icon: 'star',
              tint: color.accent,
              testID: 'tile-top-app',
            },
            {
              label: '7-day average',
              value: formatMinutes(weekAverage),
              detail: earlier.length
                ? `${earlier.length} earlier day${earlier.length === 1 ? '' : 's'}`
                : 'No earlier days',
              icon: 'trending-up',
              tint: color.good,
              testID: 'tile-average',
            },
            {
              label: 'Yesterday',
              value: formatMinutes(yesterday),
              detail: yesterday === null ? 'No records' : 'Whole day',
              icon: 'calendar-outline',
              tint: color.text2,
              testID: 'tile-yesterday',
            },
          ]}
        />
      )}
    </>
  );
  const deviceTotals = (
    <>
      {mode === 'all' && (
        <DeviceTotals view={view} health={healthById(combined.data)} data={combined.data} />
      )}
    </>
  );
  const hourlyCard = (
    <>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>Hourly trend</Text>
          <Text style={[s.small, { flexShrink: 1 }]} testID="hour-detail" numberOfLines={1}>
            {hour
              ? `${hourLabel(hour.hour)} · ${
                  showPlaces && pickedPlace ? `${pickedPlace.name} · ` : ''
                }${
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
          <AreaTrend hours={view.hours} selected={picked} onSelect={setPicked} />
        ) : (
          <Text style={s.small}>No screen-time records today yet.</Text>
        )}
        {showPlaces && ps.strip && view.hours.length > 0 && (
          <>
            <PlaceStrip
              hours={view.hours}
              places={todayPlaces}
              colors={colors}
              waitingFrom={waitingFrom}
              selected={picked}
              onSelect={setPicked}
            />
            <PlaceLegend hours={todayPlaces} colors={colors} />
          </>
        )}
        {showPlaces && pickedPlace && (
          <HourPlaces place={pickedPlace} minMinutes={ps.rules.minMinutes} />
        )}
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <Legend tone={color.accent} label="Observed" />
          <Legend tone={color.unknown} label="No records (unknown)" />
        </View>
        {!connected && (
          <PlaceLink
            label="Add places to this chart"
            icon
            onPress={() => router.push('/places')}
            testID="today-add-places"
          />
        )}
        {!!view.unallocated && (
          <Text style={s.small}>
            {view.unallocated} records span more than one hour; they count in the total but not per
            hour.
          </Text>
        )}
      </Card>
    </>
  );
  const placesBlock = (
    <>
      {connected && !!loaded?.error && (
        <View style={{ gap: 4 }} testID="today-places-error">
          <Banner tone="warn">{`Places: ${loaded.error}`}</Banner>
          <PlaceLink label="Fix in Places" onPress={() => router.push('/places')} />
        </View>
      )}
      {connected && !!loaded && !loaded.error && !loaded.days.length && (
        <View style={{ gap: 4 }} testID="today-places-empty">
          <Banner tone="warn">
            No Whereday files in the chosen folder yet. Places show up after Whereday's next export.
          </Banner>
          <PlaceLink label="Check the folder" onPress={() => router.push('/places')} />
        </View>
      )}
      {showPlaces && age !== null && age >= 2 && (
        <View style={{ gap: 4 }} testID="today-places-stale">
          <Banner tone="warn">
            {`No new Whereday files since ${shortDay(loaded?.newestExport ?? 0)}. Check that Auto Export is on; iOS can hold exports until Whereday is opened.`}
          </Banner>
          <PlaceLink
            label="Check Auto Export in Whereday"
            icon
            onPress={() => void openWhereday()}
          />
        </View>
      )}
      {showPlaces && (
        <PlaceCard
          title="By place"
          totals={placesToday}
          colors={colors}
          testID="today-places"
          footer={
            <View>
              {waitingForToday && (age ?? 0) < 2 && (
                <Text style={s.small} testID="today-places-waiting">
                  {`Places for today arrive after Whereday's next export${
                    loaded?.newestExport
                      ? ` (the last was ${new Date(loaded.newestExport).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})`
                      : ''
                  }.`}
                </Text>
              )}
              <PlaceLink
                label={
                  waitingForToday ? 'Export now in Whereday' : "See today's visits in Whereday"
                }
                icon
                onPress={() => void openWhereday()}
                testID="today-open-whereday"
              />
            </View>
          }
        />
      )}
      {!connected && !ps.promoDismissed && (
        <PlacesPromo onDismiss={() => updatePlaceSettings({ promoDismissed: true })} />
      )}
    </>
  );
  const distribution = (
    <>
      {slices.length > 0 && (
        <Card style={{ gap: 12 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
            {mode === 'all' ? 'Distribution, all devices' : 'Distribution'}
          </Text>
          <ShareDonut slices={slices} testID="today-distribution" apps />
        </Card>
      )}
    </>
  );
  const appsBlock = (
    <>
      {/* Running time exists only where a Mac or Android phone recorded it. */}
      {!!view.running.length && (
        <View style={{ alignItems: 'flex-start', gap: 6 }}>
          <Segmented
            label="Count apps by"
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'focused', label: 'Focused' },
              { value: 'running', label: 'Running' },
            ]}
          />
          {metric === 'running' && (
            <Text style={s.small}>
              How long each app was open while the device was in use, focused or not. Never added to
              screen time.
            </Text>
          )}
        </View>
      )}
      {metric === 'running' && !!view.running.length ? (
        <AppList
          title={mode === 'all' ? 'Running apps, all devices' : 'Running apps'}
          items={view.running.slice(0, 5)}
          aliases={names}
        />
      ) : (
        !!view.apps.length && (
          <AppList
            title={mode === 'all' ? 'Top apps, all devices' : 'Top apps'}
            items={view.apps.slice(0, 5)}
            aliases={names}
            right={
              <Button kind="quiet" label="See week" onPress={() => router.navigate('/trends')} />
            }
          />
        )
      )}
    </>
  );
  const categoriesCard = (
    <>
      <CategoryCard
        title={mode === 'all' ? 'Categories, all devices' : 'Categories'}
        categories={view.categories}
        testID="today-categories"
      />
    </>
  );
  const breakdown = (
    <>
      <Breakdown items={view.apps} total={view.minutes} testID="today-breakdown" />
    </>
  );
  return (
    <Screen
      testID="screen-today"
      grid
      footer={
        blank && (
          <View style={{ gap: 6 }}>
            {viewOnly ? (
              <Button
                label="Connect your Mac"
                onPress={() => router.push('/sync')}
                testID="today-connect-mac"
              />
            ) : (
              turnOnButton('primary')
            )}
            <Button
              kind="quiet"
              label="Try demo data"
              onPress={() => void startDemo()}
              testID="demo-offer-start"
            />
          </View>
        )
      }
    >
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
      {sampleMode && !storeShots && <Banner>Sample data — these numbers are fictional.</Banner>}
      <DemoOffer empty={!noAccess && (status === 'error' || (ready && view.minutes === null))} />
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
      {blank ? (
        <Card>
          <Text
            style={{ fontSize: 20, lineHeight: 26, fontWeight: '700', color: color.ink }}
            testID="today-no-access"
          >
            {viewOnly
              ? `This ${copy.deviceNoun} can't share its screen time`
              : `${copy.usageAccess} is off`}
          </Text>
        </Card>
      ) : (
        status === 'error' && (
          <View style={{ gap: 8 }} testID="own-access-note">
            {/* With other devices synced, missing access on this phone is a note, not a dead end. */}
            <Banner tone={options.length ? 'info' : 'warn'}>
              {options.length ? `${error} Showing your other devices.` : error}
            </Banner>
            {noAccess && !viewOnly && turnOnButton('outline')}
          </View>
        )
      )}
      {!!asking && asking !== 'busy' && noAccess && <Banner tone="warn">{asking}</Banner>}
      {status === 'loading' && !data && <ActivityIndicator style={{ marginTop: 40 }} />}
      {ready && (
        <>
          {columns ? (
            <>
              <Columns spans={[5, 7]}>
                {totalCard}
                {hourlyCard}
              </Columns>
              {insightStrip}
              {tiles}
              {placesBlock}
              <Columns spans={[7, 5]}>
                <Col>{appsBlock}</Col>
                <Col>
                  {deviceTotals}
                  {distribution}
                </Col>
              </Columns>
              <Columns>
                {categoriesCard}
                {breakdown}
              </Columns>
            </>
          ) : (
            <>
              {totalCard}
              {insightStrip}
              {tiles}
              {deviceTotals}
              {hourlyCard}
              {placesBlock}
              {distribution}
              {appsBlock}
              {categoriesCard}
              {breakdown}
            </>
          )}
          {mode === 'phone' && (data?.apps.at(-1)?.otherSeries ?? 0) > 0 && (
            <Text style={s.small}>
              {data?.apps.at(-1)?.otherSeries} other device(s) on this Screen Time account aren't
              shown. Change this in Export › Devices.
            </Text>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16 }}>
            <Button
              kind="quiet"
              label="Refresh"
              onPress={() => {
                void reload();
                void combined.reload();
                void placeLoad.reload();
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
