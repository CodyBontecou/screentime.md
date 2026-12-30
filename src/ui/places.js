import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import Svg, { Defs, Line, Pattern, Rect } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Card, color, mono, s, series, seriesOther } from './kit.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { getWhereday } from '../../client/places.js';
import { WAITING } from '../../core/places.js';

/** Places from Whereday on Today and Trends: the place strip under the hourly trend, the
 * by-place card, and what shows before Whereday is connected (docs/places.md). */

/** Whereday's app icon, shown wherever screentime.md points to Whereday. */
// The cast keeps tsc from resolving the image; Metro still sees the literal path.
/** @type {number} */
export const wheredayIcon = require(/** @type {string} */ ('../../assets/whereday/icon.png'));

/** One colour per place, by rank (most screen time first); the rest share grey. Moving is
 * hatched and unknown is the usual unknown grey, so place colours never mean "no data".
 * @param {import('../../core/places.js').PlaceTotal[]} totals @returns {Record<string,string>} */
export function placeColors(totals) {
  /** @type {Record<string,string>} */
  const out = {};
  totals
    .filter((t) => t.kind === 'place')
    .forEach((t, i) => {
      out[t.name] = series[i] ?? seriesOther;
    });
  return out;
}

const hatchId = 'places-moving';

/** The hatch pattern used for "moving". */
function Hatch() {
  return (
    <Defs>
      <Pattern id={hatchId} patternUnits="userSpaceOnUse" width={5} height={5}>
        <Rect width={5} height={5} fill={color.faint} />
        <Line x1={0} y1={5} x2={5} y2={0} stroke="#a8a8a8" strokeWidth={1.4} />
      </Pattern>
    </Defs>
  );
}

/** @param {import('../../core/places.js').PlaceKind} kind @param {string} name
 * @param {Record<string,string>} colors */
const fillFor = (kind, name, colors) =>
  kind === 'moving'
    ? `url(#${hatchId})`
    : kind === 'place'
      ? (colors[name] ?? seriesOther)
      : color.unknown;

/** A strip of 24 cells lined up with the hourly trend above it (same hours, same order). Hours
 * after the newest Whereday export today are drawn as an outline: waiting, not unknown.
 * @param {{hours:import('../../core/summary.js').HourTotal[],places:import('../../core/places.js').PlaceHour[],colors:Record<string,string>,waitingFrom:number|null,selected:number|null,onSelect:(hour:number)=>void}} props */
export function PlaceStrip({ hours, places, colors, waitingFrom, selected, onSelect }) {
  const [width, setWidth] = useState(0);
  const n = Math.max(1, hours.length);
  const step = width / n;
  const height = 12;
  return (
    <View
      style={{ height }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityLabel="Place for each hour"
      testID="place-strip"
    >
      {width > 0 && (
        <Svg width={width} height={height}>
          <Hatch />
          {hours.map((h, i) => {
            const p = places.find((x) => x.hour === h.hour);
            const waiting =
              !!p && p.kind === 'unknown' && waitingFrom !== null && p.start >= waitingFrom;
            return (
              <Rect
                key={h.hour}
                x={i * step + 1}
                y={waiting ? 1 : 0}
                width={Math.max(1, step - 2)}
                height={waiting ? height - 2 : height}
                rx={2}
                fill={waiting || !p ? 'none' : fillFor(p.kind, p.name, colors)}
                stroke={waiting ? '#c9c9c9' : h.hour === selected ? color.ink : 'none'}
                strokeWidth={waiting ? 1 : 1.5}
                {...(waiting ? { strokeDasharray: '2,2' } : {})}
                onPress={() => onSelect(h.hour)}
              />
            );
          })}
        </Svg>
      )}
    </View>
  );
}

/** A swatch for the legend and lists. @param {{kind:import('../../core/places.js').PlaceKind,name:string,colors:Record<string,string>,size?:number}} props */
export function Swatch({ kind, name, colors, size = 10 }) {
  return (
    <Svg width={size} height={size}>
      <Hatch />
      <Rect width={size} height={size} rx={2.5} fill={fillFor(kind, name, colors)} />
    </Svg>
  );
}

/** The labels in a strip: places in colour order (top three, then "+N more"), then Moving,
 * Unknown and Waiting. @param {{hours:import('../../core/places.js').PlaceHour[],colors:Record<string,string>}} props */
export function PlaceLegend({ hours, colors }) {
  /** @type {Map<string,{kind:import('../../core/places.js').PlaceKind,name:string}>} */
  const seen = new Map();
  for (const h of hours) seen.set(`${h.kind}:${h.name}`, { kind: h.kind, name: h.name });
  const order = Object.keys(colors);
  const rank = { place: 0, moving: 1, unknown: 2 };
  const pos = (/** @type {string} */ n) => order.indexOf(n) + 1 || 99;
  const items = [...seen.values()].sort(
    (x, y) => rank[x.kind] - rank[y.kind] || pos(x.name) - pos(y.name),
  );
  const named = items.filter((t) => t.kind === 'place');
  const shown = named.slice(0, 3);
  const more = named.length - shown.length;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 6 }}>
      {[...shown, ...items.filter((t) => t.kind !== 'place')].map((t) => (
        <View
          key={`${t.kind}:${t.name}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
        >
          <Swatch kind={t.kind} name={t.name} colors={colors} size={8} />
          <Text style={{ fontSize: 11, color: color.muted }}>{t.name}</Text>
        </View>
      ))}
      {more > 0 && <Text style={{ fontSize: 11, color: color.muted }}>{`+${more} more`}</Text>}
    </View>
  );
}

/** The pieces of one hour, e.g. "Office 2:00–2:40 · Moving 12m · Blue Bottle 8m".
 * @param {{place:import('../../core/places.js').PlaceHour,minMinutes:number}} props */
export function HourPlaces({ place, minMinutes }) {
  const clock = (/** @type {number} */ t) =>
    new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const parts = place.parts.filter((p) => p.end - p.start >= 60000);
  return (
    <View style={{ gap: 4 }} testID="hour-places">
      {parts.map((p) => (
        <Text key={p.start} style={[s.small, { color: color.text2 }]}>
          {`${p.name} · ${clock(p.start)}–${clock(p.end)} · ${Math.round((p.end - p.start) / 60000)} min`}
        </Text>
      ))}
      <Text style={s.small}>
        {place.name === WAITING
          ? `Places for ${hourLabel(place.hour)} arrive with Whereday's next export.`
          : place.kind === 'unknown'
            ? `No place covers ${minMinutes} minutes of ${hourLabel(place.hour)}, so it stays unknown.`
            : `${hourLabel(place.hour)} counts as ${place.name}: it covers at least ${minMinutes} minutes of the hour.`}
      </Text>
    </View>
  );
}

/** Screen time per place, with each place's top apps. Places open their detail screen.
 * @param {{title:string,totals:import('../../core/places.js').PlaceTotal[],colors:Record<string,string>,footer?:React.ReactNode,testID?:string}} props */
export function PlaceCard({ title, totals, colors, footer, testID }) {
  const [all, setAll] = useState(false);
  const sum = totals.reduce((a, t) => a + t.minutes, 0);
  const max = Math.max(1, ...totals.map((t) => t.minutes));
  const shown = all ? totals : totals.slice(0, 5);
  return (
    <Card style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          columnGap: 8,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>{title}</Text>
        <Text style={[s.small, mono]}>{formatMinutes(sum)}</Text>
      </View>
      <View style={{ gap: 2 }} testID={testID}>
        {shown.map((t) => {
          const body = (
            <View style={{ gap: 6, paddingVertical: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Swatch kind={t.kind} name={t.name} colors={colors} />
                <Text style={{ flex: 1, fontSize: 14, color: color.ink }} numberOfLines={1}>
                  {t.name}
                </Text>
                <Text style={[mono, { fontSize: 13, color: color.ink }]}>
                  {formatMinutes(t.minutes)}
                </Text>
                {t.kind === 'place' && (
                  <Ionicons name="chevron-forward" size={14} color={color.muted} />
                )}
              </View>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: color.faint }}>
                <View
                  style={{
                    height: 4,
                    borderRadius: 2,
                    width: `${Math.max(2, (t.minutes / max) * 100)}%`,
                    backgroundColor:
                      t.kind === 'place' ? (colors[t.name] ?? seriesOther) : '#c9c9c9',
                  }}
                />
              </View>
              {t.apps.length > 0 && (
                <Text style={s.small} numberOfLines={1}>
                  {t.apps
                    .slice(0, 3)
                    .map((a) => `${a.name} ${formatMinutes(a.minutes)}`)
                    .join(' · ')}
                </Text>
              )}
            </View>
          );
          return t.kind === 'place' ? (
            <Pressable
              key={`${t.kind}:${t.name}`}
              accessibilityRole="button"
              accessibilityLabel={`${t.name}, ${formatMinutes(t.minutes)}`}
              onPress={() => router.push({ pathname: '/place', params: { name: t.name } })}
            >
              {body}
            </Pressable>
          ) : (
            <View key={`${t.kind}:${t.name}`}>{body}</View>
          );
        })}
      </View>
      {totals.length > 5 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(!all)}
          style={{ minHeight: 44, justifyContent: 'center' }}
          testID="places-show-all"
        >
          <Text style={{ fontSize: 14, fontWeight: '500', color: color.accent }}>
            {all ? 'Show fewer' : `Show all ${totals.length}`}
          </Text>
        </Pressable>
      )}
      {footer}
    </Card>
  );
}

/** A plain link styled like the rest of the app's quiet actions.
 * @param {{label:string,onPress:()=>void,testID?:string,icon?:boolean}} props */
export function PlaceLink({ label, onPress, testID, icon }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      testID={testID}
      style={{
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
      }}
    >
      {icon && <Image source={wheredayIcon} style={{ width: 18, height: 18, borderRadius: 5 }} />}
      <Text style={{ fontSize: 13, fontWeight: '500', color: color.accent }}>{label}</Text>
    </Pressable>
  );
}

/** Whereday as it looks in the App Store, with a Get button that opens its page there.
 * @param {{size?:number,subtitle?:string}} props */
export function WheredayRow({ size = 48, subtitle = 'Private location journal' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Image
        source={wheredayIcon}
        accessibilityLabel="Whereday app icon"
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.225,
          borderWidth: 1,
          borderColor: color.line,
        }}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>Whereday</Text>
        <Text style={s.small}>{subtitle}</Text>
      </View>
      <Pressable
        onPress={() => void getWhereday()}
        accessibilityRole="link"
        accessibilityLabel="Get Whereday"
        testID="get-whereday"
        hitSlop={6}
        style={({ pressed }) => ({
          minWidth: 72,
          height: 32,
          paddingHorizontal: 16,
          borderRadius: 999,
          backgroundColor: color.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{ fontSize: 15, fontWeight: '700', color: color.accentInk }}>Get</Text>
      </Pressable>
    </View>
  );
}

/** What Today and Trends show before Whereday is connected. Dismissing it leaves only the
 * small "Add places" link. @param {{onDismiss:()=>void}} props */
export function PlacesPromo({ onDismiss }) {
  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.label}>New · Places</Text>
          <Text style={{ fontSize: 17, fontWeight: '600', color: color.ink }}>
            See where your screen time happens
          </Text>
        </View>
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          testID="places-promo-dismiss"
          style={{
            width: 44,
            height: 44,
            marginTop: -12,
            marginRight: -12,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="close" size={18} color={color.muted} />
        </Pressable>
      </View>
      <SampleStrip />
      <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>
        Whereday keeps a private journal of the places you visit. Connect it and every hour here
        gets a place: on Today, in Trends and in your notes. screentime.md never asks for your
        location.
      </Text>
      <View style={{ borderTopWidth: 1, borderTopColor: color.faint, paddingTop: 14 }}>
        <WheredayRow />
      </View>
      <PlaceLink
        label="Already have Whereday? Connect it"
        onPress={() => router.push('/places')}
        testID="places-promo-connect"
      />
    </Card>
  );
}

/** An illustration of the strip (not data): Home, moving, Office, moving, Home. */
export function SampleStrip() {
  const pieces = /** @type {[number,string][]} */ ([
    [8, series[0] ?? seriesOther],
    [1, 'hatch'],
    [9, series[1] ?? seriesOther],
    [1, 'hatch'],
    [5, series[0] ?? seriesOther],
  ]);
  const [width, setWidth] = useState(0);
  const total = pieces.reduce((a, [n]) => a + n, 0);
  let x = 0;
  return (
    <View style={{ gap: 8 }} accessibilityLabel="Example of the place strip">
      <View style={{ height: 12 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && (
          <Svg width={width} height={12}>
            <Hatch />
            {pieces.map(([n, fill], i) => {
              const w = (n / total) * width;
              const rect = (
                <Rect
                  key={i}
                  x={x + 1.5}
                  width={Math.max(1, w - 3)}
                  height={12}
                  rx={3}
                  fill={fill === 'hatch' ? `url(#${hatchId})` : fill}
                />
              );
              x += w;
              return rect;
            })}
          </Svg>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Text style={s.small}>Home</Text>
        <Text style={s.small}>Office</Text>
        <Text style={s.small}>Moving</Text>
      </View>
    </View>
  );
}

/** "Fri, Nov 29" for a time. @param {number} t */
export function shortDay(t) {
  return new Date(t).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Each day as a bar split by place (screen time, not time spent there). Days without a
 * Whereday file are marked. @param {{days:{label:string,totals:import('../../core/places.js').PlaceTotal[],file:boolean}[],colors:Record<string,string>}} props */
export function PlaceDays({ days, colors }) {
  const max = Math.max(1, ...days.map((d) => d.totals.reduce((a, t) => a + t.minutes, 0)));
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: 110 }}
      testID="place-days"
    >
      {days.map((d, i) => {
        const sum = d.totals.reduce((a, t) => a + t.minutes, 0);
        return (
          <View
            key={`${d.label}${i}`}
            style={{ flex: 1, alignItems: 'center', gap: 6 }}
            accessibilityLabel={`${d.label}: ${formatMinutes(sum)}${d.file ? '' : ', no Whereday file'}`}
          >
            <View
              style={{
                width: '100%',
                height: Math.max(4, (sum / max) * 84),
                gap: 2,
                flexDirection: 'column-reverse',
              }}
            >
              {d.totals.map((t) => (
                <View
                  key={`${t.kind}:${t.name}`}
                  style={{ flex: t.minutes, borderRadius: 2, overflow: 'hidden' }}
                >
                  {t.kind === 'moving' ? (
                    <Swatch kind="moving" name={t.name} colors={colors} size={200} />
                  ) : (
                    <View
                      style={{
                        flex: 1,
                        backgroundColor:
                          t.kind === 'place' ? (colors[t.name] ?? seriesOther) : color.unknown,
                      }}
                    />
                  )}
                </View>
              ))}
            </View>
            <Text style={{ fontSize: 11, color: d.file ? color.muted : '#a8a8a8' }}>{d.label}</Text>
          </View>
        );
      })}
    </View>
  );
}
