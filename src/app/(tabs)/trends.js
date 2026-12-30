import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import {
  Banner,
  Card,
  Col,
  Columns,
  Screen,
  Segmented,
  Title,
  color,
  s,
  useLayout,
} from '../../ui/kit.js';
import { DayBars, Heatmap } from '../../ui/charts.js';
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
import { PlaceCard, PlaceDays, PlacesPromo, placeColors } from '../../ui/places.js';
import { openWhereday, updatePlaceSettings } from '../../../client/places.js';
import { placeTotals, sumPlaceTotals } from '../../../core/places.js';
import { router } from 'expo-router';
import {
  AppList,
  CategoryCard,
  DeviceSwitcher,
  SyncWarnings,
  viewOptions,
} from '../../ui/devices.js';
import { updatePrefs } from '../../../client/prefs.js';
import { ownDevice } from '../../../client/combined.js';
import { sampleMode } from '../../../client/env.js';
import { combinedView, deviceView, seriesView, weekItems } from '../../../core/multi-device.js';
import { today } from '../../../client/data.js';
import { supportedTypes } from '../../../client/usage.js';
import { unnamed } from '../../../core/names.js';
import { formatMinutes } from '../../../core/summary.js';
import { overviewInsights, shareSlices } from '../../../core/overview.js';
import { InsightStrip, ShareDonut } from '../../ui/overview.js';

const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** @param {string} date */
const dayName = (date) => {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  return weekday[new Date(y, m - 1, d).getDay()] ?? '';
};
/** @param {string} date */
const shortDate = (date) => {
  const [, m = 1, d = 1] = date.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`;
};

export default function TrendsScreen() {
  const last = today();
  const { status, data, error } = useDays(last, 7);
  const sync = useSyncState();
  const p = usePrefs();
  const names = useAliases();
  const demo = useDemo();
  // Demo data is never mixed with the other devices in the sync folder.
  const multi = sampleMode || (!!sync.folderId && !demo);
  const combined = useCombined(last, 7, multi);
  const { value: mode, options } = viewOptions(combined.data, p.view, ownDevice().name);
  const hasWeb = supportedTypes().includes('websites') || mode !== 'phone';
  const [kind, setKind] = useState(/** @type {'apps'|'web'} */ ('apps'));
  const views =
    mode === 'phone' || !combined.data
      ? (data?.days ?? []).map((_, i) => {
          const web = data?.websites[i]?.series[0];
          return seriesView(kind === 'web' ? web : data?.apps[i]?.series[0], web);
        })
      : combined.data.combined.map((c) => (mode === 'all' ? combinedView(c) : deviceView(c, mode)));
  const days = mode === 'phone' ? (data?.days ?? []) : (combined.data?.days ?? []);
  const totals = days.map((d, i) => {
    const v = views[i];
    const m =
      kind === 'web' && mode !== 'phone'
        ? v?.sites.reduce((a, x) => a + x.minutes, 0) || null
        : v?.minutes;
    return { label: dayName(d.date), minutes: m ?? null };
  });
  // Today is still in progress, so the average uses complete days only.
  const known = totals.slice(0, -1).filter((t) => t.minutes !== null);
  const avg = known.length ? known.reduce((a, t) => a + (t.minutes ?? 0), 0) / known.length : null;
  const ranked = weekItems(views, kind === 'web' ? 'sites' : 'apps');
  const top = ranked.slice(0, 5);
  // Beyond the top five: apps Screen Time reports only by bundle ID, and apps already named, so
  // they can be named, renamed or have their name removed here too.
  const nameless =
    kind === 'apps'
      ? ranked
          .slice(5)
          .filter((a) => !!a.identifier && (unnamed(a.identifier, a.name) || !!names[a.identifier]))
          .slice(0, 8)
      : [];
  const categories = weekItems(views, 'categories');
  const slices = shareSlices(ranked);
  const known7 = totals.filter((t) => t.minutes !== null);
  const weekMinutes = known7.length ? known7.reduce((a, t) => a + (t.minutes ?? 0), 0) : null;
  /** @type {number[]} */
  const byHour = Array(24).fill(0);
  for (const v of views)
    for (const h of v?.hours ?? []) byHour[h.hour] = (byHour[h.hour] ?? 0) + (h.minutes ?? 0);
  const peak = byHour.reduce((best, m, h) => (m > (byHour[best] ?? 0) ? h : best), 0);
  const busiest = [...totals].sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))[0];
  const insights = overviewInsights({
    scope: 'period',
    minutes: weekMinutes,
    days: known7.length,
    averageMinutes: avg,
    apps: kind === 'web' ? [] : ranked,
    categories: kind === 'web' ? [] : categories,
    peakHour: (byHour[peak] ?? 0) > 0 ? peak : null,
    peakHourMinutes: byHour[peak] ?? 0,
  });
  if (busiest?.minutes)
    insights.push({
      key: 'busiest-day',
      icon: 'calendar',
      tone: 'neutral',
      text: `Busiest day: ${busiest.label} (${formatMinutes(busiest.minutes)})`,
    });
  const ready = mode === 'phone' ? !!data : !!combined.data;
  const first = data?.days[0];
  // Places from Whereday: each day split by place, and the week's totals.
  const ps = usePlaceSettings();
  const placeLoad = usePlaces(last, 7).data;
  const dayPlaces = days.map((d, i) =>
    placeTotals(views[i]?.hours ?? [], placeLoad?.hours[d.date] ?? []),
  );
  const placeWeek = sumPlaceTotals(dayPlaces);
  const colors = placeColors(placeWeek);
  const showPlaces = !!ps.folderId && !!placeLoad && !placeLoad.error && placeLoad.days.length > 0;
  const { columns } = useLayout();
  // The cards, laid out below: one column on a phone, a grid on a wide iPad.
  const dailyCard = (
    <>
      <Card style={{ gap: 12 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
            {mode === 'all' ? 'Combined daily total' : 'Daily total'}
          </Text>
          <Text style={s.small}>Average {formatMinutes(avg)}</Text>
        </View>
        {/* On a wide iPad, as tall as the distribution card beside it. */}
        <DayBars values={totals} height={columns ? 242 : 120} />
      </Card>
    </>
  );
  const insightStrip = (
    <>
      <InsightStrip insights={insights} testID="trends-insights" idPrefix="trends-insight-" />
    </>
  );
  const distribution = (
    <>
      {slices.length > 0 && (
        <Card style={{ gap: 12 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
            {kind === 'web' ? 'Distribution of websites' : 'Distribution this week'}
          </Text>
          <ShareDonut
            slices={slices}
            testID="trends-distribution"
            apps={kind === 'apps'}
            stacked={columns}
          />
        </Card>
      )}
    </>
  );
  const placesBlock = (
    <>
      {showPlaces && (
        <PlaceCard
          title="Time by place"
          totals={placeWeek}
          colors={colors}
          testID="trends-places"
          footer={
            <View style={{ gap: 8 }}>
              <PlaceDays
                days={days.map((d, i) => ({
                  label: dayName(d.date).slice(0, 1),
                  totals: dayPlaces[i] ?? [],
                  file: placeLoad?.days.includes(d.date) ?? false,
                }))}
                colors={colors}
              />
              <Pressable
                accessibilityRole="link"
                onPress={() => void openWhereday()}
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 13, fontWeight: '500', color: color.accent }}>
                  Rename or merge places in Whereday
                </Text>
              </Pressable>
            </View>
          }
        />
      )}
      {/* Not on a wide iPad, where Export › Settings has it. */}
      {!columns && !ps.folderId && !ps.promoDismissed && (
        <PlacesPromo onDismiss={() => updatePlaceSettings({ promoDismissed: true })} />
      )}
      {!columns && !ps.folderId && ps.promoDismissed && (
        <Pressable
          accessibilityRole="link"
          onPress={() => router.push('/places')}
          style={{ minHeight: 44, justifyContent: 'center' }}
          testID="trends-add-places"
        >
          <Text style={{ fontSize: 13, fontWeight: '500', color: color.accent }}>
            Split your week by place with Whereday
          </Text>
        </Pressable>
      )}
    </>
  );
  const heatmapCard = (
    <>
      <Card style={{ gap: 10 }}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            columnGap: 8,
          }}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>When you look</Text>
          <Text style={s.small}>minutes per hour</Text>
        </View>
        <Heatmap
          rows={days.map((d, i) => ({
            label: dayName(d.date).slice(0, 1),
            hours: Array.from(
              { length: 24 },
              (_, h) => views[i]?.hours.find((x) => x.hour === h)?.minutes ?? null,
            ),
          }))}
        />
        <Text style={s.small}>Grey cells have no records — unknown, not zero.</Text>
      </Card>
    </>
  );
  const topApps = (
    <>
      <AppList
        title={kind === 'web' ? 'Top websites this week' : 'Top apps this week'}
        items={kind === 'web' ? top.map((t) => ({ ...t, identifier: null })) : top}
        aliases={names}
        showBars={false}
      />
    </>
  );
  const namelessList = (
    <>
      {nameless.length > 0 && (
        <AppList title="Name your apps" items={nameless} aliases={names} showBars={false} />
      )}
    </>
  );
  const categoriesCard = (
    <>
      {kind === 'apps' && (
        <CategoryCard
          title={mode === 'all' ? 'Categories this week, all devices' : 'Categories this week'}
          categories={categories}
          testID="trends-categories"
        />
      )}
    </>
  );
  return (
    <Screen testID="screen-trends" grid>
      <Title kicker={first ? `${shortDate(first.date)} – ${shortDate(last)}` : ''}>Trends</Title>
      {hasWeb && (
        <Segmented
          label="Record type"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'apps', label: 'Apps' },
            { value: 'web', label: 'Websites' },
          ]}
        />
      )}
      {options.length > 0 && (
        <DeviceSwitcher value={mode} options={options} onChange={(v) => updatePrefs({ view: v })} />
      )}
      <DemoOffer empty={status === 'error' || (ready && weekMinutes === null)} />
      {multi && <SyncWarnings data={combined.data} lastError={sync.lastError} />}
      {status === 'error' && (
        <Banner tone={options.length ? 'info' : 'warn'}>
          {options.length ? `${error} Showing your other devices.` : error}
        </Banner>
      )}
      {status === 'loading' && !data && <ActivityIndicator style={{ marginTop: 40 }} />}
      {ready && (
        <>
          {columns ? (
            <>
              <Columns spans={[8, 4]}>
                {dailyCard}
                {distribution}
              </Columns>
              {insightStrip}
              <Columns spans={[7, 5]}>
                {heatmapCard}
                <Col>
                  {topApps}
                  {namelessList}
                </Col>
              </Columns>
              {placesBlock}
              {categoriesCard}
            </>
          ) : (
            <>
              {dailyCard}
              {insightStrip}
              {distribution}
              {placesBlock}
              {heatmapCard}
              {topApps}
              {namelessList}
              {categoriesCard}
            </>
          )}
        </>
      )}
    </Screen>
  );
}
