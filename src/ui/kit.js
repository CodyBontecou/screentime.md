import { Children, Fragment } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { setDemo } from '../../client/demo.js';
import { demoBannerText } from '../../core/demo.js';
import { useDemo } from './hooks.js';

export const color = {
  ground: '#fafafa',
  card: '#ffffff',
  line: '#ebebeb',
  faint: '#f2f2f2',
  ink: '#171717',
  text2: '#4d4d4d',
  muted: '#666666',
  unknown: '#e6e6e6',
  accent: '#006bff',
  accentSoft: '#f0f7ff',
  accentInk: '#005ff2',
  good: '#107d32',
  goodSoft: '#ecfdec',
  goodInk: '#003a00',
  warn: '#aa4d00',
  warnSoft: '#fff6de',
  warnInk: '#561900',
};
/** Categorical slots for app shares, in fixed order (validated for colour-vision deficiency on
 * white); "Other" is grey. Rows next to these marks carry the name and value, so identity is
 * never colour alone. */
export const series = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
export const seriesOther = '#a8a8a8';
// Android has no Menlo; its built-in monospace (Droid Sans Mono) ships on every phone.
export const mono = {
  fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  fontVariant: /** @type {['tabular-nums']} */ (['tabular-nums']),
};

/** Width of the iPad sidebar that replaces the tab bar (see src/ui/sidebar.js). */
export const SIDEBAR_WIDTH = 264;
/** A single column never grows past this, so phone layouts don't stretch across an iPad. */
export const READING_WIDTH = 680;
/** Grid screens (the tabs on a wide iPad) stop growing here. */
const GRID_WIDTH = 1120;

/**
 * How much room the screen has. `sidebar`: the window is iPad-wide (768 pt or more), so the tabs
 * become a sidebar. `columns`: the content area beside it fits two columns of cards. Split View and
 * Slide Over shrink the window, and the layout follows it back to the phone one.
 * @param {{inTabs?:boolean}} [opts] `inTabs`: the screen sits beside the sidebar.
 */
export function useLayout({ inTabs = true } = {}) {
  const { width, height } = useWindowDimensions();
  const sidebar = width >= 768;
  const content = width - (sidebar && inTabs ? SIDEBAR_WIDTH : 0);
  return { sidebar, columns: content >= 720, width: content, landscape: width > height };
}

/** Large accessibility text: side-by-side things stack, and weekdays shrink to one letter. */
export const useLargeText = () => useWindowDimensions().fontScale > 1.3;

/**
 * `grid`: the screen lays cards out with `Columns` on wide iPads, so it may use the full width.
 * Other screens keep a centred reading column there.
 * `footer`: the screen's main buttons, pinned under the scrolling content (`footerCard`: on a white
 * bar with a line above). With very large text or a very short window they scroll with the content
 * instead, so they never cover it.
 * @param {{children:React.ReactNode,footer?:React.ReactNode,footerCard?:boolean,scroll?:boolean,edges?:('top'|'bottom')[],testID?:string,grid?:boolean,inTabs?:boolean}} props
 */
export function Screen({
  children,
  footer,
  footerCard = false,
  scroll = true,
  edges = ['top'],
  testID,
  grid = false,
  inTabs,
}) {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pinned = !!footer && height >= 560 && fontScale <= 1.5;
  const { sidebar, columns } = useLayout({ inTabs: inTabs ?? grid });
  const wide = sidebar && (grid ? columns : true);
  const frame = wide
    ? {
        width: '100%',
        maxWidth: grid ? GRID_WIDTH : READING_WIDTH,
        alignSelf: /** @type {const} */ ('center'),
        paddingHorizontal: grid ? 32 : 24,
        paddingTop: 24,
      }
    : null;
  return (
    <SafeAreaView
      style={s.screen}
      edges={pinned ? edges.filter((e) => e !== 'bottom') : edges}
      testID={testID}
    >
      <DemoBanner />
      {scroll ? (
        <ScrollView contentContainerStyle={[s.content, frame]} keyboardShouldPersistTaps="handled">
          {children}
          {!pinned && footer}
        </ScrollView>
      ) : (
        <View style={[s.content, frame, { flex: 1 }]}>{children}</View>
      )}
      {pinned && (
        <View
          style={[
            footerCard && {
              backgroundColor: color.card,
              borderTopWidth: 1,
              borderTopColor: color.line,
            },
            { paddingBottom: (edges.includes('bottom') ? insets.bottom : 0) + 8 },
          ]}
        >
          <View style={[{ paddingHorizontal: 20 }, frame, { paddingTop: 12 }]}>{footer}</View>
        </View>
      )}
    </SafeAreaView>
  );
}

/** Pinned above every screen while demo data is showing (client/demo.js): the numbers are
 * fictional, and Exit demo returns to the real state. */
function DemoBanner() {
  const demo = useDemo();
  if (!demo) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: color.warnSoft,
        borderBottomWidth: 1,
        borderBottomColor: color.warn,
      }}
      testID="demo-banner"
    >
      <Text
        style={{ flex: 1, fontSize: 14, fontWeight: '700', color: color.warnInk }}
        accessibilityRole="alert"
      >
        {demoBannerText}
      </Text>
      <Pressable
        onPress={() => {
          setDemo(false);
          router.replace('/');
        }}
        accessibilityRole="button"
        testID="demo-exit"
        hitSlop={8}
        style={{
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 8,
          backgroundColor: color.warn,
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: '600', color: '#fff' }}>Exit demo</Text>
      </Pressable>
    </View>
  );
}

/**
 * Cards side by side on a wide iPad, stacked as on the phone otherwise. Each child is a column;
 * `spans` gives their relative widths (like a 12-column grid: [4, 8]). Wrap several cards in `Col`
 * to stack them inside one column. Falsy children are dropped, and a lone column takes the row.
 * Spans follow the children as written, so a dropped child shifts nothing: spans[i] is child i.
 * @param {{children:React.ReactNode,spans?:number[],align?:'start'|'stretch'}} props
 */
export function Columns({ children, spans, align = 'start' }) {
  const { columns } = useLayout();
  // forEach visits null and false too, so each child keeps its index into `spans`; empty ones
  // (`{cond && <Card />}` when cond is false) leave no column.
  /** @type {{node:React.ReactNode,i:number}[]} */
  const items = [];
  Children.forEach(children, (node, i) => {
    if (node !== null && node !== undefined && typeof node !== 'boolean') items.push({ node, i });
  });
  if (!columns)
    return (
      <>
        {items.map(({ node, i }) => (
          <Fragment key={i}>{node}</Fragment>
        ))}
      </>
    );
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 14,
        alignItems: align === 'stretch' ? 'stretch' : 'flex-start',
      }}
    >
      {items.map(({ node, i }) => (
        <View key={i} style={{ flex: spans?.[i] ?? 1, minWidth: 0, gap: 14 }}>
          {node}
        </View>
      ))}
    </View>
  );
}

/** Several cards stacked inside one of `Columns`' columns. @param {{children:React.ReactNode}} props */
export function Col({ children }) {
  return <View style={{ gap: 14 }}>{children}</View>;
}

/** @param {{children:React.ReactNode,style?:import('react-native').StyleProp<import('react-native').ViewStyle>,padded?:boolean}} props */
export function Card({ children, style, padded = true }) {
  return <View style={[s.card, padded && { padding: 16 }, style]}>{children}</View>;
}

/** @param {{children:React.ReactNode,kicker?:string}} props */
export function Title({ children, kicker }) {
  return (
    <View style={{ gap: 2 }}>
      {!!kicker && <Text style={s.kicker}>{kicker}</Text>}
      <Text style={s.title} accessibilityRole="header">
        {children}
      </Text>
    </View>
  );
}

/** @param {{children:React.ReactNode}} props */
export function Label({ children }) {
  return <Text style={s.label}>{children}</Text>;
}

/** @param {{label:string,onPress:()=>void,disabled?:boolean,kind?:'primary'|'quiet'|'outline',testID?:string,icon?:string}} props */
export function Button({ label, onPress, disabled, kind = 'primary', testID, icon }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        kind === 'primary' ? s.primary : kind === 'outline' ? s.outline : s.quiet,
        disabled && kind === 'primary' && { backgroundColor: color.unknown },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text
        style={[
          kind === 'primary' ? s.primaryText : kind === 'outline' ? s.outlineText : s.quietText,
          disabled && kind === 'primary' && { color: color.muted },
        ]}
      >
        {label}
      </Text>
      {!!icon && (
        <Ionicons
          name={/** @type {any} */ (icon)}
          size={18}
          color={kind === 'primary' ? '#fff' : color.accent}
        />
      )}
    </Pressable>
  );
}

/** `idPrefix` names each option's testID (`segment-<value>` by default).
 * @template {string} T @param {{options:{value:T,label:string}[],value:T,onChange:(v:T)=>void,label:string,idPrefix?:string}} props */
export function Segmented({ options, value, onChange, label, idPrefix = 'segment' }) {
  return (
    <View style={s.segmented} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          accessibilityRole="radio"
          accessibilityState={{ checked: o.value === value }}
          testID={`${idPrefix}-${o.value}`}
          style={[s.segment, o.value === value && s.segmentOn]}
        >
          <Text
            style={[s.segmentText, o.value === value && { color: color.ink }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {o.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** @param {{value:boolean,onChange:(v:boolean)=>void,label:string,testID?:string}} props */
export function Toggle({ value, onChange, label, testID }) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      testID={testID}
      hitSlop={8}
      style={[
        s.track,
        {
          backgroundColor: value ? color.accent : '#c9c9c9',
          alignItems: value ? 'flex-end' : 'flex-start',
        },
      ]}
    >
      <View style={s.knob} />
    </Pressable>
  );
}

/** `icon` leads the row; `value` is a short state before the chevron ("On").
 * `warn` marks the hint as a problem, kept to one line.
 * @param {{title:string,hint?:string,icon?:string,value?:string,warn?:boolean,right?:React.ReactNode,onPress?:()=>void,first?:boolean,testID?:string}} props */
export function Row({ title, hint, icon, value, warn, right, onPress, first, testID }) {
  const body = (
    <View style={[s.row, !first && s.rowLine]}>
      {!!icon && <Ionicons name={/** @type {any} */ (icon)} size={20} color={color.accentInk} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.rowTitle}>{title}</Text>
        {!!hint && (
          <Text
            style={[s.rowHint, warn && { color: color.warn }]}
            numberOfLines={warn ? 1 : undefined}
          >
            {hint}
          </Text>
        )}
      </View>
      {!!value && <Text style={{ fontSize: 14, color: color.muted }}>{value}</Text>}
      {right}
      {onPress && !right && <Ionicons name="chevron-forward" size={16} color={color.muted} />}
    </View>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title, value, hint].filter(Boolean).join(', ')}
      testID={testID}
    >
      {body}
    </Pressable>
  ) : (
    <View testID={testID}>{body}</View>
  );
}

/** @param {{checked:boolean,onPress:()=>void,title:string,hint?:string,first?:boolean,locked?:boolean,testID?:string,mark?:'check'|'radio',detail?:string}} props */
export function Choice({
  checked,
  onPress,
  title,
  hint,
  first,
  locked,
  testID,
  mark = 'check',
  detail,
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={mark === 'radio' ? 'radio' : 'checkbox'}
      accessibilityState={{ checked }}
      testID={testID}
      style={[s.row, !first && s.rowLine]}
    >
      {mark === 'check' ? (
        <Ionicons
          name={checked ? 'checkbox' : 'square-outline'}
          size={22}
          color={checked ? color.accent : '#a8a8a8'}
        />
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.rowTitle}>{title}</Text>
        {!!hint && <Text style={s.rowHint}>{hint}</Text>}
      </View>
      {!!detail && <Text style={[s.rowHint, mono]}>{detail}</Text>}
      {locked && <Badge tone="accent">Pro</Badge>}
      {mark === 'radio' && (
        <View style={[s.radio, checked ? { borderWidth: 6, borderColor: color.accent } : null]} />
      )}
    </Pressable>
  );
}

/** @param {{children:React.ReactNode,tone?:'good'|'warn'|'accent'|'plain'}} props */
export function Badge({ children, tone = 'plain' }) {
  const t = {
    good: [color.goodSoft, color.good],
    warn: [color.warnSoft, color.warn],
    accent: [color.accentSoft, color.accentInk],
    plain: [color.faint, color.text2],
  }[tone];
  return (
    <View
      style={{ backgroundColor: t[0], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}
    >
      <Text style={{ color: t[1], fontSize: 11, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

/** `testID` goes on the Banner's own Text, the element iOS exposes: a testID on a Text nested in
 * the children is lost, because nested Text renders as part of this one.
 * @param {{children:React.ReactNode,tone?:'good'|'warn'|'info',testID?:string}} props */
export function Banner({ children, tone = 'info', testID }) {
  const t = {
    good: [color.goodSoft, color.goodInk],
    warn: [color.warnSoft, color.warnInk],
    info: [color.accentSoft, color.accentInk],
  }[tone];
  return (
    <View
      style={{ backgroundColor: t[0], borderRadius: 12, padding: 12 }}
      accessibilityRole="alert"
    >
      <Text style={{ color: t[1], fontSize: 13, lineHeight: 19 }} testID={testID}>
        {children}
      </Text>
    </View>
  );
}

/** @param {{step:number,of:number}} props */
export function Progress({ step, of }) {
  return (
    <View
      style={{ flex: 1, flexDirection: 'row', gap: 4 }}
      accessibilityLabel={`Step ${step} of ${of}`}
    >
      {Array.from({ length: of }, (_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 2,
            backgroundColor: i < step ? color.ink : color.unknown,
          }}
        />
      ))}
    </View>
  );
}

/** @param {{label:string,value:string,tone?:string}} props */
export function Stat({ label, value, tone }) {
  return (
    <View style={s.stat}>
      <Text style={{ fontSize: 11, color: color.muted }} numberOfLines={1} adjustsFontSizeToFit>
        {label}
      </Text>
      <Text
        style={[mono, { fontSize: 17, fontWeight: '500', color: tone ?? color.ink }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </View>
  );
}

/** A text link back (or another top-bar action), e.g. "‹ Export".
 * @param {{label:string,onPress:()=>void,testID?:string,chevron?:boolean,align?:'left'|'right'}} props */
export function TopLink({ label, onPress, testID, chevron = false, align = 'left' }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      testID={testID}
      hitSlop={8}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        minHeight: 36,
        justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
      }}
    >
      {chevron && <Ionicons name="chevron-back" size={18} color={color.accent} />}
      <Text style={{ color: color.accent, fontSize: 15, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

/** An in-app confirmation, drawn the same on iOS and Android (Alert.alert is Material on
 * Android). `destructive` colours the confirm button as a warning.
 * @param {{visible:boolean,title:string,body?:string,confirm:string,onConfirm:()=>void,onCancel:()=>void,destructive?:boolean,testID?:string}} props */
export function ConfirmDialog({
  visible,
  title,
  body,
  confirm,
  onConfirm,
  onCancel,
  destructive,
  testID,
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.35)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <View
          accessibilityViewIsModal
          testID={testID}
          style={{
            width: '100%',
            maxWidth: 360,
            backgroundColor: color.card,
            borderRadius: 16,
            padding: 18,
            gap: 10,
          }}
        >
          <Text style={{ fontSize: 17, fontWeight: '600', color: color.ink }}>{title}</Text>
          {!!body && (
            <Text style={{ fontSize: 14, lineHeight: 20, color: color.text2 }}>{body}</Text>
          )}
          <Pressable
            onPress={onConfirm}
            accessibilityRole="button"
            testID={`${testID ?? 'dialog'}-confirm`}
            style={({ pressed }) => [
              s.primary,
              destructive && { backgroundColor: color.warn },
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={s.primaryText}>{confirm}</Text>
          </Pressable>
          <Button
            kind="quiet"
            label="Cancel"
            onPress={onCancel}
            testID={`${testID ?? 'dialog'}-cancel`}
          />
        </View>
      </View>
    </Modal>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.ground },
  content: { padding: 20, paddingTop: 12, gap: 14, paddingBottom: 32 },
  card: { backgroundColor: color.card, borderColor: color.line, borderWidth: 1, borderRadius: 16 },
  kicker: { fontSize: 13, color: color.muted, fontWeight: '500' },
  title: { fontSize: 30, fontWeight: '700', color: color.ink, letterSpacing: -0.5 },
  label: {
    fontSize: 12,
    color: color.muted,
    fontWeight: '500',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    paddingLeft: 4,
  },
  primary: {
    height: 52,
    borderRadius: 14,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  outline: {
    height: 48,
    borderRadius: 14,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  outlineText: { color: color.ink, fontSize: 15, fontWeight: '600' },
  quiet: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  quietText: { color: color.accent, fontSize: 14, fontWeight: '500' },
  segmented: { flexDirection: 'row', backgroundColor: color.line, borderRadius: 10, padding: 3 },
  segment: {
    flex: 1,
    paddingHorizontal: 6,
    minHeight: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: {
    backgroundColor: '#fff',
    // boxShadow draws on iOS and Android alike; the shadow* props are iOS-only.
    boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
  },
  segmentText: { fontSize: 13, fontWeight: '600', color: color.text2 },
  track: { width: 51, height: 31, borderRadius: 999, padding: 2, justifyContent: 'center' },
  knob: {
    width: 27,
    height: 27,
    borderRadius: 14,
    backgroundColor: '#fff',
    boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 48,
  },
  rowLine: { borderTopWidth: 1, borderTopColor: color.faint },
  rowTitle: { fontSize: 15, fontWeight: '500', color: color.ink },
  rowHint: { fontSize: 12, lineHeight: 17, color: color.muted },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#c9c9c9' },
  stat: { flex: 1, backgroundColor: color.ground, borderRadius: 10, padding: 10, gap: 2 },
  body: { fontSize: 15, lineHeight: 22, color: color.text2 },
  small: { fontSize: 12, lineHeight: 17, color: color.muted },
});
