import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { color, mono, useLargeText } from './kit.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';

/** Minutes per hour. Hours with no records are drawn as a thin grey stub: unknown, not zero.
 * @param {{hours:import('../../core/summary.js').HourTotal[],selected:number|null,onSelect:(h:number)=>void,height?:number}} props */
export function HourBars({ hours, selected, onSelect, height = 96 }) {
  const max = Math.max(10, ...hours.map((h) => h.minutes ?? 0));
  return (
    <View>
      <View
        style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}
        accessibilityLabel="Minutes of screen time per hour"
      >
        {hours.map((h) => (
          <Pressable
            key={h.hour}
            onPress={() => onSelect(h.hour)}
            style={{ flex: 1, height, justifyContent: 'flex-end' }}
            accessibilityRole="button"
            accessibilityLabel={`${hourLabel(h.hour)}: ${h.minutes === null ? 'no records' : `${Math.round(h.minutes)} minutes`}`}
            testID={`hour-${h.hour}`}
          >
            <View
              style={{
                borderRadius: 3,
                height: h.minutes === null ? 4 : Math.max(3, (h.minutes / max) * height),
                backgroundColor: h.minutes === null ? color.unknown : color.accent,
                opacity: h.minutes === null || selected === null || selected === h.hour ? 1 : 0.55,
              }}
            />
          </Pressable>
        ))}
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

/** @param {{values:{label:string,minutes:number|null}[],highlightLast?:boolean,height?:number}} props */
export function DayBars({ values, highlightLast = true, height = 120 }) {
  const large = useLargeText();
  const max = Math.max(1, ...values.map((v) => v.minutes ?? 0));
  return (
    <View
      style={{ minHeight: height, flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}
      accessibilityLabel="Daily screen time"
    >
      {values.map((v, i) => (
        <View
          key={v.label + i}
          accessible
          accessibilityLabel={`${v.label}, ${v.minutes === null ? 'no records' : formatMinutes(v.minutes)}`}
          style={{ flex: 1, alignItems: 'center', gap: 6 }}
        >
          {!large && (
            <Text style={[mono, { fontSize: 9, color: color.text2 }]} numberOfLines={1}>
              {v.minutes === null ? '—' : formatMinutes(v.minutes).replace(' ', '')}
            </Text>
          )}
          <View
            style={{
              width: '100%',
              borderRadius: 4,
              height: v.minutes === null ? 4 : Math.max(4, (v.minutes / max) * (height - 44)),
              backgroundColor: v.minutes === null ? color.unknown : color.accent,
              opacity: v.minutes === null || !highlightLast || i === values.length - 1 ? 1 : 0.55,
            }}
          />
          <Text style={{ fontSize: 11, color: color.muted }}>
            {large ? v.label.slice(0, 1) : v.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Day × hour grid. Grey = no records (unknown). @param {{rows:{label:string,hours:(number|null)[]}[]}} props */
export function Heatmap({ rows }) {
  const max = Math.max(1, ...rows.flatMap((r) => r.hours.map((h) => h ?? 0)));
  return (
    <View style={{ gap: 3 }} accessibilityLabel="Screen time by hour and day">
      {rows.map((r, ri) => (
        <View key={r.label + ri} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ width: 14, fontSize: 10, color: color.muted }}>{r.label}</Text>
          <View style={{ flex: 1, flexDirection: 'row', gap: 2 }}>
            {r.hours.map((h, i) => (
              <View
                key={i}
                style={{
                  flex: 1,
                  aspectRatio: 1,
                  borderRadius: 2,
                  backgroundColor: h === null || h < 0.5 ? color.faint : color.accent,
                  opacity: h === null || h < 0.5 ? 1 : 0.15 + (h / max) * 0.85,
                }}
              />
            ))}
          </View>
        </View>
      ))}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 20 }}>
        {['12a', '6a', '12p', '6p', '11p'].map((l) => (
          <Text key={l} style={[mono, { fontSize: 10, color: color.muted }]}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** A pressable row shows a pencil (it edits, e.g. names the app), or a chevron with `opens`.
 * @param {{items:{key:string,name:string,detail?:string,minutes:number,onPress?:()=>void,opens?:boolean,testID?:string}[],showBars?:boolean}} props */
export function UsageList({ items, showBars = true }) {
  const max = Math.max(1, ...items.map((i) => i.minutes));
  return (
    <View>
      {items.map((item, i) => (
        <Pressable
          key={item.key}
          {...(item.onPress ? { onPress: item.onPress } : {})}
          {...(item.testID ? { testID: item.testID } : {})}
          accessibilityRole={item.onPress ? 'button' : 'text'}
          accessibilityLabel={`${item.name}${item.detail ? `, ${item.detail}` : ''}, ${formatMinutes(item.minutes)}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 9,
            borderTopWidth: i ? 1 : 0,
            borderTopColor: color.faint,
          }}
        >
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              backgroundColor: color.faint,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.text2 }}>
              {item.name.slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text
                  style={{ fontSize: 14, fontWeight: '500', color: color.ink }}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                {!!item.detail && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: item.onPress && !item.opens ? color.accent : color.muted,
                    }}
                    numberOfLines={1}
                  >
                    {item.detail}
                  </Text>
                )}
              </View>
              <Text style={[mono, { fontSize: 13, color: color.text2 }]}>
                {formatMinutes(item.minutes)}
              </Text>
            </View>
            {showBars && (
              <View
                style={{
                  height: 4,
                  backgroundColor: color.faint,
                  borderRadius: 2,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    height: 4,
                    width: `${(item.minutes / max) * 100}%`,
                    backgroundColor: color.accent,
                    borderRadius: 2,
                  }}
                />
              </View>
            )}
          </View>
          {!!item.onPress && (
            <Ionicons
              name={item.opens ? 'chevron-forward' : 'create-outline'}
              size={16}
              color={color.muted}
            />
          )}
        </Pressable>
      ))}
    </View>
  );
}
