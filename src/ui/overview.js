import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Card, color, mono, s, series, seriesOther, useLargeText, useLayout } from './kit.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { donutArcs, sharePct } from '../../core/overview.js';

/** The Today screen's charts, after time.md's Overview: change badge, stat tiles, insights strip,
 * hourly area trend, app-share donut and a ranked breakdown table. */

/** @param {number|'other'} slot */
export const slotColor = (slot) => (slot === 'other' ? seriesOther : (series[slot] ?? seriesOther));

/** "▲ 12%" against the day before; more time reads as a warning, less as good.
 * @param {{pct:number|null,label:string,testID?:string}} props */
export function ChangeBadge({ pct, label, testID }) {
  if (pct === null) return null;
  const up = pct > 0;
  const tone = pct === 0 ? color.muted : up ? color.warn : color.good;
  const bg = pct === 0 ? color.faint : up ? color.warnSoft : color.goodSoft;
  return (
    <View
      testID={testID}
      accessibilityLabel={`${Math.abs(pct)}% ${up ? 'more' : 'less'} ${label}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        alignSelf: 'flex-start',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        backgroundColor: bg,
      }}
    >
      <Ionicons
        name={pct === 0 ? 'remove' : up ? 'arrow-up' : 'arrow-down'}
        size={11}
        color={tone}
      />
      <Text style={[mono, { fontSize: 12, fontWeight: '600', color: tone }]}>{Math.abs(pct)}%</Text>
      <Text style={{ fontSize: 12, color: tone }}>{label}</Text>
    </View>
  );
}

/** @param {{tiles:{label:string,value:string,detail?:string,icon:string,tint:string,testID?:string}[]}} props */
export function StatTiles({ tiles }) {
  // A wide iPad has room for all four tiles in one row.
  const { columns } = useLayout();
  return (
    <View style={{ flexDirection: 'row', flexWrap: columns ? 'nowrap' : 'wrap', gap: 8 }}>
      {tiles.map((t) => (
        <View
          key={t.label}
          testID={t.testID}
          accessible
          accessibilityLabel={`${t.label}, ${t.value}${t.detail ? `, ${t.detail}` : ''}`}
          style={[s.card, { flexGrow: 1, flexBasis: columns ? 0 : '45%', padding: 12, gap: 6 }]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 6,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: color.faint,
              }}
            >
              {/* @ts-ignore Ionicons names are a large union; these are fixed strings. */}
              <Ionicons name={t.icon} size={12} color={t.tint} />
            </View>
            <Text
              style={[s.label, { paddingLeft: 0, fontSize: 10, flexShrink: 1 }]}
              numberOfLines={1}
            >
              {t.label}
            </Text>
          </View>
          <Text
            style={[mono, { fontSize: 18, fontWeight: '600', color: color.ink }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {t.value}
          </Text>
          {!!t.detail && (
            <Text style={s.small} numberOfLines={1}>
              {t.detail}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

const insightIcons = /** @type {Record<string,string>} */ ({
  clock: 'time-outline',
  'trend-up': 'trending-up',
  'trend-down': 'trending-down',
  star: 'star-outline',
  grid: 'apps-outline',
  timer: 'timer-outline',
  bars: 'bar-chart-outline',
  calendar: 'calendar-outline',
  moon: 'moon-outline',
  flame: 'flame-outline',
  tag: 'pricetag-outline',
});

/** A sideways-scrolling row of insight chips.
 * @param {{insights:import('../../core/overview.js').Insight[],testID?:string,idPrefix?:string}} props */
export function InsightStrip({ insights, testID, idPrefix = 'insight-' }) {
  const { width } = useLayout();
  if (!insights.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      testID={testID}
      // Bleed to the screen edges, like time.md's ticker.
      style={{ marginHorizontal: -20 }}
      contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
    >
      {insights.map((i) => {
        const tint =
          i.tone === 'positive' ? color.good : i.tone === 'negative' ? color.warn : color.text2;
        return (
          <View
            key={i.key}
            testID={`${idPrefix}${i.key}`}
            accessible
            accessibilityLabel={i.text}
            style={[
              s.card,
              {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 12,
                // Large text wraps inside the screen instead of running past it.
                maxWidth: width - 40,
              },
            ]}
          >
            {/* @ts-ignore fixed icon names */}
            <Ionicons name={insightIcons[i.icon] ?? 'ellipse-outline'} size={14} color={tint} />
            <Text style={{ fontSize: 13, color: color.ink, flexShrink: 1 }}>{i.text}</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

/** Minutes per hour as an area with a line on top. Hours with no records break the line and
 * are marked along the baseline in grey: unknown, not zero. Tap an hour to pick it.
 * @param {{hours:import('../../core/summary.js').HourTotal[],selected:number|null,onSelect:(h:number)=>void,height?:number}} props */
export function AreaTrend({ hours, selected, onSelect, height = 120 }) {
  const [width, setWidth] = useState(0);
  const top = 10;
  const base = height - 6;
  const max = Math.max(10, ...hours.map((h) => h.minutes ?? 0));
  const n = Math.max(1, hours.length);
  const step = width / n;
  const x = (/** @type {number} */ i) => step * (i + 0.5);
  const y = (/** @type {number} */ m) => base - (m / max) * (base - top);
  // Runs of consecutive known hours, each drawn as its own area.
  /** @type {{i:number,m:number}[][]} */
  const runs = [];
  /** @type {{i:number,m:number}[]} */
  let run = [];
  hours.forEach((h, i) => {
    if (h.minutes === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ i, m: h.minutes });
  });
  if (run.length) runs.push(run);
  const pick = hours.findIndex((h) => h.hour === selected);
  const picked = pick >= 0 ? hours[pick] : null;
  return (
    <View>
      <View
        style={{ height }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessibilityLabel="Minutes of screen time per hour"
      >
        {width > 0 && (
          <Svg width={width} height={height}>
            <Line x1={0} x2={width} y1={top} y2={top} stroke={color.faint} strokeWidth={1} />
            <Line
              x1={0}
              x2={width}
              y1={(top + base) / 2}
              y2={(top + base) / 2}
              stroke={color.faint}
              strokeWidth={1}
            />
            <Line x1={0} x2={width} y1={base} y2={base} stroke={color.line} strokeWidth={1} />
            {hours.map((h, i) =>
              h.minutes === null ? (
                <Rect
                  key={`u${h.hour}`}
                  x={x(i) - step / 2 + 1}
                  y={base - 3}
                  width={Math.max(1, step - 2)}
                  height={3}
                  rx={1.5}
                  fill={color.unknown}
                />
              ) : null,
            )}
            {runs.map((r, k) => {
              const first = /** @type {{i:number,m:number}} */ (r[0]);
              const last = /** @type {{i:number,m:number}} */ (r[r.length - 1]);
              if (r.length === 1)
                return (
                  <Rect
                    key={k}
                    x={x(first.i) - Math.min(4, step / 3)}
                    y={y(first.m)}
                    width={Math.min(8, (step * 2) / 3)}
                    height={Math.max(2, base - y(first.m))}
                    rx={2}
                    fill={color.accent}
                    opacity={0.35}
                  />
                );
              const line = r.map((p, j) => `${j ? 'L' : 'M'}${x(p.i)},${y(p.m)}`).join(' ');
              const area = `${line} L${x(last.i)},${base} L${x(first.i)},${base} Z`;
              return <Path key={k} d={area} fill={color.accent} opacity={0.14} stroke="none" />;
            })}
            {runs.map((r, k) =>
              r.length > 1 ? (
                <Path
                  key={`l${k}`}
                  d={r.map((p, j) => `${j ? 'L' : 'M'}${x(p.i)},${y(p.m)}`).join(' ')}
                  fill="none"
                  stroke={color.accent}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null,
            )}
            {picked && (
              <>
                <Line
                  x1={x(pick)}
                  x2={x(pick)}
                  y1={top - 6}
                  y2={base}
                  stroke={color.muted}
                  strokeWidth={1}
                  strokeDasharray="3,3"
                />
                {picked.minutes !== null && (
                  <Circle
                    cx={x(pick)}
                    cy={y(picked.minutes)}
                    r={4.5}
                    fill={color.accent}
                    stroke={color.card}
                    strokeWidth={2}
                  />
                )}
              </>
            )}
          </Svg>
        )}
        {/* Tap targets: one full-height column per hour (bigger than the mark). */}
        <View style={{ position: 'absolute', inset: 0, flexDirection: 'row' }}>
          {hours.map((h) => (
            <Pressable
              key={h.hour}
              onPress={() => onSelect(h.hour)}
              style={{ flex: 1 }}
              accessibilityRole="button"
              accessibilityLabel={`${hourLabel(h.hour)}: ${h.minutes === null ? 'no records' : `${Math.round(h.minutes)} minutes`}`}
              testID={`hour-${h.hour}`}
            />
          ))}
        </View>
        <Text
          style={[
            mono,
            { position: 'absolute', left: 0, top: -4, fontSize: 9, color: color.muted },
          ]}
          pointerEvents="none"
        >
          {formatMinutes(max)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
        {['12a', '6a', '12p', '6p', '11p'].map((l) => (
          <Text key={l} style={[mono, { fontSize: 10, color: color.muted }]}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** Open an app's detail page (src/app/app-detail.js). @param {{name:string,identifier?:string|null}} app */
export function openApp(app) {
  router.push({ pathname: '/app-detail', params: { name: app.name, id: app.identifier ?? '' } });
}

/** App shares as a donut beside its legend (name, time, share). With `apps`, a legend row opens
 * that app's page; otherwise it highlights its slice. `stacked` (or large text) puts the legend below.
 * @param {{slices:import('../../core/overview.js').Slice[],size?:number,testID?:string,apps?:boolean,stacked?:boolean}} props */
export function ShareDonut({ slices, size = 112, testID, apps = false, stacked = false }) {
  const large = useLargeText();
  const below = stacked || large;
  const [picked, setPicked] = useState(/** @type {string|null} */ (null));
  const stroke = size * 0.2;
  const r = (size - stroke) / 2;
  const c = size / 2;
  const arcs = donutArcs(slices);
  const total = slices.reduce((a, x) => a + x.minutes, 0);
  const hit = slices.find((x) => x.name === picked) ?? null;
  /** @param {number} a */
  const pt = (a) => `${c + r * Math.sin(a)},${c - r * Math.cos(a)}`;
  return (
    <View
      style={{ flexDirection: below ? 'column' : 'row', alignItems: 'center', gap: 16 }}
      testID={testID}
    >
      <View
        style={{ width: size, height: size }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Share of time by app: ${slices.map((x) => `${x.name} ${sharePct(x.share)}`).join(', ')}`}
        testID={testID ? `${testID}-ring` : undefined}
      >
        <Svg width={size} height={size}>
          {slices.length === 1 ? (
            <Circle
              cx={c}
              cy={c}
              r={r}
              stroke={slotColor(slices[0]?.slot ?? 0)}
              strokeWidth={stroke}
              fill="none"
            />
          ) : (
            slices.map((x, i) => {
              const a = arcs[i];
              if (!a || a.end <= a.start) return null;
              const large = a.end - a.start > Math.PI ? 1 : 0;
              return (
                <Path
                  key={x.name}
                  d={`M${pt(a.start)} A${r},${r} 0 ${large} 1 ${pt(a.end)}`}
                  stroke={slotColor(x.slot)}
                  strokeWidth={stroke}
                  fill="none"
                  opacity={picked === null || picked === x.name ? 1 : 0.3}
                />
              );
            })
          )}
        </Svg>
        <View
          style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}
          pointerEvents="none"
        >
          <Text
            style={[mono, { fontSize: 13, fontWeight: '600', color: color.ink }]}
            maxFontSizeMultiplier={1.1}
          >
            {hit ? sharePct(hit.share) : formatMinutes(total)}
          </Text>
        </View>
      </View>
      <View style={[{ gap: 6 }, below ? { alignSelf: 'stretch' } : { flex: 1 }]}>
        {slices.map((x) => (
          <Pressable
            key={x.name}
            onPress={() =>
              apps && x.slot !== 'other'
                ? openApp(x)
                : setPicked((p) => (p === x.name ? null : x.name))
            }
            accessibilityRole={apps && x.slot !== 'other' ? 'link' : 'button'}
            testID={
              testID && apps && x.slot !== 'other'
                ? `${testID}-app-${x.identifier ?? x.name}`
                : undefined
            }
            accessibilityLabel={`${x.name}, ${formatMinutes(x.minutes)}, ${sharePct(x.share)}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              opacity: picked === null || picked === x.name ? 1 : 0.45,
            }}
          >
            <View
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: slotColor(x.slot) }}
            />
            <Text style={{ flex: 1, fontSize: 12, color: color.ink }} numberOfLines={1}>
              {x.name}
            </Text>
            <Text style={[mono, { fontSize: 11, color: color.text2 }]}>
              {formatMinutes(x.minutes)}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Every app, ranked: #, name, time and share of the total, with a share bar. Collapsed to a
 * header until opened; a row opens its app's page.
 * @param {{items:{key:string,name:string,identifier?:string|null,minutes:number}[],total:number|null,testID?:string}} props */
export function Breakdown({ items, total, testID }) {
  const [open, setOpen] = useState(false);
  const list = items.filter((a) => a.minutes >= 0.5);
  if (!list.length) return null;
  const sum = total && total > 0 ? total : list.reduce((a, x) => a + x.minutes, 0);
  return (
    <Card style={{ paddingVertical: 6 }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        testID={testID}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 }}
      >
        <Text style={{ flex: 1, fontSize: 15, fontWeight: '600', color: color.ink }}>
          Detailed breakdown
        </Text>
        <Text style={s.small}>{`${list.length} app${list.length === 1 ? '' : 's'}`}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={color.muted} />
      </Pressable>
      {open && (
        <View testID={testID ? `${testID}-table` : undefined}>
          <View style={{ flexDirection: 'row', paddingVertical: 6, gap: 8 }}>
            <Text style={[s.label, { paddingLeft: 0, width: 24, fontSize: 10 }]}>#</Text>
            <Text style={[s.label, { paddingLeft: 0, flex: 1, fontSize: 10 }]}>App</Text>
            <Text
              style={[s.label, { paddingLeft: 0, width: 64, textAlign: 'right', fontSize: 10 }]}
            >
              Time
            </Text>
            <Text
              style={[s.label, { paddingLeft: 0, width: 44, textAlign: 'right', fontSize: 10 }]}
            >
              %
            </Text>
          </View>
          {list.map((a, i) => {
            const pct = (a.minutes / sum) * 100;
            const tone = i < series.length ? slotColor(i) : seriesOther;
            return (
              <Pressable
                key={a.key}
                onPress={() => openApp(a)}
                accessibilityRole="link"
                style={{ borderTopWidth: 1, borderTopColor: color.faint, paddingVertical: 7 }}
                accessibilityLabel={`${i + 1}, ${a.name}, ${formatMinutes(a.minutes)}, ${pct.toFixed(1)}%`}
                testID={`breakdown-row-${i + 1}`}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[mono, { width: 24, fontSize: 11, color: color.muted }]}>
                    {String(i + 1).padStart(2, '0')}
                  </Text>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tone }} />
                  <Text style={{ flex: 1, fontSize: 13, color: color.ink }} numberOfLines={1}>
                    {a.name}
                  </Text>
                  <Text
                    style={[
                      mono,
                      { width: 64, textAlign: 'right', fontSize: 12, color: color.ink },
                    ]}
                  >
                    {formatMinutes(a.minutes)}
                  </Text>
                  <Text
                    style={[
                      mono,
                      { width: 44, textAlign: 'right', fontSize: 11, color: color.muted },
                    ]}
                  >
                    {`${pct.toFixed(1)}%`}
                  </Text>
                </View>
                <View style={{ marginTop: 5, marginLeft: 32 }}>
                  <View
                    style={{
                      height: 3,
                      borderRadius: 2,
                      width: `${Math.max(0, Math.min(100, pct))}%`,
                      backgroundColor: tone,
                      opacity: 0.35,
                    }}
                  />
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
    </Card>
  );
}
