import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Screen, Title, color, mono, s } from '../ui/kit.js';
import { DayBars } from '../ui/charts.js';
import { useDays, usePlaces } from '../ui/hooks.js';
import { PlaceLink } from '../ui/places.js';
import { openWhereday } from '../../client/places.js';
import { today } from '../../client/data.js';
import { copy } from '../../client/platform.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { placeTotals } from '../../core/places.js';
import { seriesView } from '../../core/multi-device.js';

/** One place over the last 7 days: screen time there each day, the hours you use your phone
 * there and the top apps (docs/places.md). This phone's own screen time. */
export default function PlaceScreen() {
  const { name = '' } = useLocalSearchParams();
  const place = Array.isArray(name) ? (name[0] ?? '') : name;
  const last = today();
  const { data } = useDays(last, 7);
  const loaded = usePlaces(last, 7).data;
  const days = data?.days ?? [];
  const perDay = days.map((d, i) => {
    const view = seriesView(data?.apps[i]?.series[0], data?.websites[i]?.series[0]);
    const labels = loaded?.hours[d.date] ?? [];
    const total = placeTotals(view.hours, labels).find(
      (t) => t.kind === 'place' && t.name === place,
    );
    const hours = view.hours.filter(
      (h) => labels.find((l) => l.hour === h.hour)?.name === place && h.minutes !== null,
    );
    return { date: d.date, total, hours };
  });
  const week = perDay.reduce((a, d) => a + (d.total?.minutes ?? 0), 0);
  const visitDays = perDay.filter((d) => d.total).length;
  /** @type {number[]} */
  const byHour = Array(24).fill(0);
  for (const d of perDay)
    for (const h of d.hours) byHour[h.hour] = (byHour[h.hour] ?? 0) + (h.minutes ?? 0);
  const peak = Math.max(1, ...byHour);
  /** @type {Map<string,{name:string,minutes:number}>} */
  const apps = new Map();
  for (const d of perDay)
    for (const a of d.total?.apps ?? []) {
      const x = apps.get(a.identifier) ?? { name: a.name, minutes: 0 };
      x.minutes += a.minutes;
      apps.set(a.identifier, x);
    }
  const top = [...apps.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 6);
  return (
    <Screen testID="screen-place" edges={['top', 'bottom']}>
      <Title kicker={`${copy.thisPhone} · last 7 days`}>{place}</Title>
      <Card style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.small}>Screen time here</Text>
            <Text style={[mono, { fontSize: 24, color: color.ink }]} testID="place-week">
              {formatMinutes(week)}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.small}>Per day here</Text>
            <Text style={[mono, { fontSize: 24, color: color.ink }]}>
              {visitDays ? formatMinutes(week / visitDays) : '—'}
            </Text>
          </View>
        </View>
        <DayBars
          values={perDay.map((d) => ({
            label: new Date(`${d.date}T12:00:00`)
              .toLocaleDateString('en-US', { weekday: 'short' })
              .slice(0, 1),
            minutes: d.total?.minutes ?? null,
          }))}
        />
      </Card>
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
          When you're on your phone here
        </Text>
        <View
          style={{ flexDirection: 'row', gap: 2, height: 22 }}
          accessibilityLabel="Minutes per hour at this place"
        >
          {byHour.map((m, h) => (
            <View
              key={h}
              style={{
                flex: 1,
                borderRadius: 2,
                backgroundColor: m ? color.accent : color.faint,
                opacity: m ? 0.25 + 0.75 * (m / peak) : 1,
              }}
            />
          ))}
        </View>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            columnGap: 8,
          }}
        >
          {[0, 6, 12, 18].map((h) => (
            <Text key={h} style={s.small}>
              {hourLabel(h)}
            </Text>
          ))}
        </View>
      </Card>
      {top.length > 0 && (
        <Card style={{ gap: 8 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>Top apps here</Text>
          {top.map((a) => (
            <View
              key={a.name}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                minHeight: 28,
                alignItems: 'center',
              }}
            >
              <Text style={s.body} numberOfLines={1}>
                {a.name}
              </Text>
              <Text style={[mono, { fontSize: 13, color: color.ink }]}>
                {formatMinutes(a.minutes)}
              </Text>
            </View>
          ))}
        </Card>
      )}
      <PlaceLink label="Rename or merge in Whereday" icon onPress={() => void openWhereday()} />
      <Button kind="outline" label="Done" onPress={() => router.back()} testID="place-done" />
    </Screen>
  );
}
