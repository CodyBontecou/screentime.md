import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Rect } from 'react-native-svg';
import {
  Badge,
  Banner,
  Button,
  Card,
  Choice,
  Label,
  Progress,
  Screen,
  Segmented,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { useSettings } from '../ui/hooks.js';
import { settings as currentSettings, updateSettings } from '../../client/store.js';
import { requestUsageAccess } from '../../client/access.js';
import { pickFolder } from '../../client/folder.js';
import { loadDays, addDays, today } from '../../client/data.js';
import { runExport } from '../../client/exporter.js';
import { buy, loadOffers } from '../../client/purchases.js';
import { setScheduleEnabled, syncBackgroundTask } from '../../client/background.js';
import { chooseSyncFolder, syncState } from '../../client/sync.js';
import { sampleMode } from '../../client/env.js';
import { dateTitle } from '../../core/format.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { clock } from '../ui/time.js';
import { copy } from '../../client/platform.js';

const steps = 7;

export default function Onboarding() {
  const params = useLocalSearchParams();
  const only = params.step === '3' && currentSettings().onboarded;
  const [step, setStep] = useState(only ? 3 : 1);
  const finish = () => {
    updateSettings((x) => ({ ...x, onboarded: true }));
    router.replace('/');
  };
  const next = () => (only ? router.back() : setStep((n) => Math.min(steps, n + 1)));
  const back = () => (only ? router.back() : setStep((n) => Math.max(1, n - 1)));
  return (
    <Screen testID={`onboarding-${step}`} edges={['top', 'bottom']}>
      {step > 1 && !only && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Pressable
            onPress={back}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={8}
            style={{ width: 32, height: 44, justifyContent: 'center' }}
          >
            <Ionicons name="chevron-back" size={22} color={color.ink} />
          </Pressable>
          <Progress step={step} of={steps} />
          <Text style={[mono, { fontSize: 12, color: color.muted }]}>
            {step}/{steps}
          </Text>
        </View>
      )}
      {step === 1 && <Welcome onNext={next} />}
      {step === 2 && <ChooseData onNext={next} />}
      {step === 3 && <Access onNext={next} only={only} />}
      {step === 4 && <Destination onNext={next} />}
      {step === 5 && <SyncStep onNext={next} />}
      {step === 6 && <FirstNote onNext={next} />}
      {step === 7 && <Trial onDone={finish} />}
    </Screen>
  );
}

/** @param {{icon:string,title:string,body:string}} props */
function Point({ icon, title, body }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 9,
          backgroundColor: color.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={/** @type {any} */ (icon)} size={16} color={color.accentInk} />
      </View>
      <Text style={{ flex: 1, fontSize: 15, lineHeight: 21, color: color.ink }}>
        <Text style={{ fontWeight: '600' }}>{title} </Text>
        <Text style={{ color: color.text2 }}>{body}</Text>
      </Text>
    </View>
  );
}

/** @param {{children:React.ReactNode,body?:string}} props */
function Heading({ children, body }) {
  return (
    <View style={{ gap: 8 }}>
      <Text
        style={{
          fontSize: 28,
          lineHeight: 33,
          fontWeight: '700',
          color: color.ink,
          letterSpacing: -0.4,
        }}
        accessibilityRole="header"
      >
        {children}
      </Text>
      {!!body && <Text style={s.body}>{body}</Text>}
    </View>
  );
}

/** Hourly minutes drawn in the app icon (assets/icon/icon.svg); null = an hour with no records. */
const ICON_BARS = [null, null, null, 43, 287, 165, 308, 179, 222, 430, 480, 129];

/** The app icon, drawn from the same bars as assets/icon/icon.svg.
 * @param {{size:number}} props */
function AppMark({ size }) {
  return (
    <View
      style={{ width: size, height: size, borderRadius: size * 0.225, overflow: 'hidden' }}
      accessible={false}
    >
      <Svg width={size} height={size} viewBox="0 0 1024 1024">
        <Rect width={1024} height={1024} fill="#171717" />
        {ICON_BARS.map((h, i) => (
          <Rect
            key={i}
            x={158 + 60 * i}
            y={h === null ? 740 : 760 - h}
            width={48}
            height={h ?? 20}
            rx={h === null ? 10 : 12}
            fill={h === null ? '#3d3d3d' : i === 10 ? '#5aa2ff' : '#006bff'}
          />
        ))}
      </Svg>
    </View>
  );
}

/** @param {{onNext:()=>void}} props */
function Welcome({ onNext }) {
  return (
    <View style={{ gap: 26, paddingTop: 24 }}>
      <AppMark size={56} />
      <Heading body={copy.welcome}>Your screen time, written down every day</Heading>
      <View style={{ gap: 14 }}>
        <Point
          icon="lock-closed-outline"
          title="No account, no cloud."
          body="It all runs on this phone."
        />
        <Point
          icon="bar-chart-outline"
          title="Honest numbers."
          body="Gaps stay gaps, never zeros."
        />
        <Point icon="time-outline" title="On a schedule." body="Yesterday's note, every morning." />
      </View>
      {sampleMode && <Banner>Sample data build — every number is fictional.</Banner>}
      <View style={{ gap: 6, paddingTop: 12 }}>
        <Button
          label="Get started"
          icon="arrow-forward"
          onPress={onNext}
          testID="onboarding-start"
        />
        <Button
          kind="quiet"
          label="I already have Pro — restore"
          onPress={() => router.push('/paywall')}
        />
      </View>
    </View>
  );
}

/** @param {{onNext:()=>void}} props */
function ChooseData({ onNext }) {
  const st = useSettings();
  /** @param {keyof import('../../core/format.js').Include} key */
  const flip = (key) =>
    updateSettings((x) => ({ ...x, include: { ...x.include, [key]: !x.include[key] } }));
  const ios = Platform.OS === 'ios' || sampleMode;
  // Android has no website data, but counts pickups from unlocks.
  const pickups = ios || Platform.OS === 'android';
  const any = st.include.apps || st.include.websites || st.include.pickups || st.include.categories;
  return (
    <View style={{ gap: 18 }}>
      <Heading body="You can change this any time in Export.">
        What should your notes include?
      </Heading>
      <Card padded={false}>
        <Choice
          first
          checked={st.include.apps}
          onPress={() => flip('apps')}
          title="App usage by hour"
          hint="Minutes per app for every hour the system reports."
          testID="include-apps"
        />
        {ios && (
          <Choice
            checked={st.include.websites}
            onPress={() => flip('websites')}
            title="Websites"
            hint="Time per domain in Safari and web views."
            testID="include-websites"
          />
        )}
        {pickups && (
          <Choice
            checked={st.include.pickups}
            onPress={() => flip('pickups')}
            title={copy.pickupsTitle}
            hint={copy.pickupsHint}
            testID="include-pickups"
          />
        )}
        <Choice
          checked={st.include.categories}
          onPress={() => flip('categories')}
          title="Categories"
          hint="Social, Productivity, Entertainment and so on."
          testID="include-categories"
        />
      </Card>
      {/* Screen Time reports every device on the Apple Account; Android reports only this phone. */}
      {ios && <Label>Devices</Label>}
      {ios && (
        <Segmented
          label="Devices"
          value={st.devices}
          onChange={(v) => updateSettings((x) => ({ ...x, devices: v }))}
          options={[
            { value: 'main', label: 'Main device' },
            { value: 'each', label: 'Each device' },
          ]}
        />
      )}
      {ios && (
        <Text style={s.small}>
          {st.devices === 'each'
            ? 'Each device on your Screen Time account gets its own section. Devices are never added together.'
            : 'Only the device with the most screen time. Others on your Screen Time account are left out.'}
        </Text>
      )}
      <Button label="Continue" onPress={onNext} disabled={!any} testID="onboarding-continue" />
    </View>
  );
}

/** @param {{onNext:()=>void,only:boolean}} props */
function Access({ onNext, only }) {
  const [state, setState] = useState(/** @type {{status:string,message:string}|null} */ (null));
  const [busy, setBusy] = useState(false);
  /** @param {boolean} [again] Only re-read the status; don't open Settings again. */
  const ask = async (again = false) => {
    setBusy(true);
    try {
      setState(await requestUsageAccess(again));
    } catch (e) {
      setState({
        status: 'denied',
        message: e instanceof Error ? e.message : 'Access was not granted.',
      });
    } finally {
      setBusy(false);
    }
  };
  const granted = state?.status === 'authorized';
  // Android grants Usage Access in Settings, outside the app: check again on the way back.
  const waiting = state?.status === 'settings-opened';
  useEffect(() => {
    if (!waiting) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void ask(true);
    });
    return () => sub.remove();
  }, [waiting]);
  return (
    <View style={{ gap: 18 }}>
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 14,
          backgroundColor: color.ink,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="shield-checkmark-outline" size={28} color="#fff" />
      </View>
      <Heading
        body={
          Platform.OS === 'android'
            ? 'Android opens Usage Access settings. Turn it on for screentime.md, then come back.'
            : 'iOS shows a Screen Time prompt. Choose Continue, then confirm with Face ID.'
        }
      >
        {`Allow ${copy.usageAccess}`}
      </Heading>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Card style={{ flex: 1, gap: 6 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: color.good }}>We read</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>{copy.reads}</Text>
        </Card>
        <Card style={{ flex: 1, gap: 6 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: color.ink }}>We never</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>
            Block apps, see what's on screen, or send data anywhere you didn't pick.
          </Text>
        </Card>
      </View>
      {state && <Banner tone={granted ? 'good' : 'warn'}>{state.message}</Banner>}
      <View style={{ gap: 6 }}>
        {granted || state?.status === 'limited' || state?.status === 'unavailable' ? (
          <Button
            label={only ? 'Done' : 'Continue'}
            onPress={onNext}
            testID="onboarding-continue"
          />
        ) : (
          <Button
            label={
              busy
                ? 'Waiting…'
                : state?.status === 'settings-opened'
                  ? 'Check again'
                  : `Allow ${copy.usageAccess}`
            }
            onPress={() => void ask(state?.status === 'settings-opened')}
            disabled={busy}
            testID="onboarding-allow"
          />
        )}
        {!granted && <Button kind="quiet" label="Skip for now" onPress={onNext} />}
      </View>
    </View>
  );
}

/** @param {{onNext:()=>void}} props */
function Destination({ onNext }) {
  const st = useSettings();
  const [error, setError] = useState('');
  const kind = st.destination.kind;
  /** @param {'vault'|'files'|'documents'} k */
  const choose = async (k) => {
    setError('');
    if (k === 'documents') {
      updateSettings((x) => ({
        ...x,
        destination: { ...x.destination, kind: k, subfolder: 'Screen Time' },
      }));
      return;
    }
    try {
      const folder = await pickFolder();
      updateSettings((x) => ({
        ...x,
        destination: {
          ...x.destination,
          kind: k,
          folderId: folder.id,
          folderName: folder.name,
          subfolder: k === 'vault' ? 'Screen Time' : '',
        },
      }));
    } catch (e) {
      if (e instanceof Error && !/cancel/i.test(e.message)) setError(e.message);
    }
  };
  const folder =
    kind === 'documents'
      ? copy.documentsPath
      : `${st.destination.folderName}/${st.destination.subfolder}`;
  return (
    <View style={{ gap: 18 }}>
      <Heading body="One Markdown note per day. Add JSON or CSV later in Export.">
        Where should notes go?
      </Heading>
      <Card padded={false}>
        <Choice
          first
          mark="radio"
          checked={kind === 'vault'}
          onPress={() => void choose('vault')}
          title="Obsidian vault"
          hint="Pick your vault folder. Notes land in Screen Time/."
          testID="dest-vault"
        />
        <Choice
          mark="radio"
          checked={kind === 'files'}
          onPress={() => void choose('files')}
          title={copy.folderTitle}
          hint={copy.folderHint}
          testID="dest-files"
        />
        <Choice
          mark="radio"
          checked={kind === 'documents'}
          onPress={() => void choose('documents')}
          title={copy.onThisPhone}
          hint={copy.documentsHint}
          testID="dest-documents"
        />
        <Choice
          title="Your own endpoint"
          hint="POST JSON to a URL you control. Set up in Export."
          locked
          checked={false}
          mark="radio"
          onPress={() =>
            setError('Endpoints are part of Pro. You can set one up in Export after setup.')
          }
        />
      </Card>
      <Card style={{ gap: 2 }}>
        <Text style={{ fontSize: 12, color: color.muted }}>Saving to</Text>
        <Text style={[mono, { fontSize: 13, color: color.ink }]} testID="dest-folder">
          {folder}
        </Text>
      </Card>
      {!!error && <Banner tone="warn">{error}</Banner>}
      <Button label="Continue" onPress={onNext} testID="onboarding-continue" />
    </View>
  );
}

/** Optional: share a folder with the Mac so both apps show every device.
 * @param {{onNext:()=>void}} props */
function SyncStep({ onNext }) {
  const [state, setState] = useState(syncState());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choose = async () => {
    setBusy(true);
    setError('');
    try {
      await chooseSyncFolder();
      void syncBackgroundTask().catch(() => {});
    } catch (e) {
      if (e instanceof Error && !/cancel/i.test(e.message)) setError(e.message);
    } finally {
      setState(syncState());
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 18 }}>
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: 14,
          backgroundColor: color.ink,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="laptop-outline" size={28} color="#fff" />
      </View>
      <Heading body={copy.syncStepBody}>See your Mac here too</Heading>
      <Card style={{ gap: 8 }}>
        <Point
          icon="cloud-outline"
          title={copy.syncStepFolderTitle}
          body={copy.syncStepFolderBody}
        />
        <Point
          icon="desktop-outline"
          title="On your Mac."
          body="Install screentime.md and choose the same folder in Devices & sync."
        />
        <Point
          icon="lock-closed-outline"
          title="Still no server."
          body="Files move only through your folder."
        />
      </Card>
      {!!state.folderId && (
        <Banner tone="good">
          {state.viewOnly
            ? `Connected to ${state.folderName || 'your folder'}. ${copy.noOwnDataConnected}`
            : `Syncing with ${state.folderName || 'your folder'}. Devices that write there too show up on Today.`}
        </Banner>
      )}
      {!!error && <Banner tone="warn">{error}</Banner>}
      <View style={{ gap: 6 }}>
        {state.folderId ? (
          <Button label="Continue" onPress={onNext} testID="onboarding-continue" />
        ) : (
          <Button
            label={busy ? 'Syncing…' : 'Choose sync folder'}
            onPress={() => void choose()}
            disabled={busy || sampleMode}
            testID="onboarding-sync-choose"
          />
        )}
        {!state.folderId && (
          <Button
            kind="quiet"
            label="Skip, I only use this phone"
            onPress={onNext}
            testID="onboarding-skip-sync"
          />
        )}
      </View>
      <Text style={[s.small, { textAlign: 'center' }]}>
        {sampleMode
          ? 'Sample data build: sync is off.'
          : 'You can set this up later in Export › Sync with your computer.'}
      </Text>
    </View>
  );
}

/** @param {{onNext:()=>void}} props */
function FirstNote({ onNext }) {
  const date = addDays(today(), -1);
  const [data, setData] = useState(
    /** @type {import('../../client/data.js').Loaded|null} */ (null),
  );
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadDays(date, 1)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Screen time could not be read.'));
  }, [date]);
  const main = data?.apps[0]?.series[0];
  const top = main
    ? [...main.hours]
        .filter((h) => h.minutes !== null)
        .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))
        .slice(0, 3)
    : [];
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      // The first note always goes to a folder; endpoints are a Pro destination.
      const st = currentSettings();
      if (
        st.destination.kind === 'endpoint' ||
        ((st.destination.kind === 'vault' || st.destination.kind === 'files') &&
          !st.destination.folderId)
      )
        updateSettings((x) => ({ ...x, destination: { ...x.destination, kind: 'documents' } }));
      updateSettings((x) => ({ ...x, formats: { ...x.formats, md: true } }));
      const entry = await runExport([date], 'first');
      setSaved(entry.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The note could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 16 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Badge tone="good">Free</Badge>
      </View>
      <Heading body={copy.readJustNow}>Here's yesterday, as a note</Heading>
      <Card padded={false}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: color.faint,
          }}
        >
          <Text style={[mono, { fontSize: 11, color: color.muted }]}>{date}.md</Text>
        </View>
        {!data && !error && <ActivityIndicator style={{ margin: 24 }} />}
        {data && (
          <View style={{ padding: 14, gap: 10 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: color.ink }}>
              {dateTitle(date)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Mini label="Screen time" value={main ? formatMinutes(main.minutes) : '—'} />
              <Mini
                label="Pickups"
                value={
                  main?.pickups === null || main?.pickups === undefined ? '—' : String(main.pickups)
                }
              />
              <Mini label="Unknown hours" value={main ? String(main.unknownHours.length) : '24'} />
            </View>
            {top.map((h) => (
              <View
                key={h.hour}
                style={{
                  flexDirection: 'row',
                  gap: 8,
                  paddingVertical: 4,
                  borderTopWidth: 1,
                  borderTopColor: color.faint,
                }}
              >
                <Text style={[mono, { width: 48, fontSize: 13, color: color.ink }]}>
                  {hourLabel(h.hour)}
                </Text>
                <Text style={{ flex: 1, fontSize: 13, color: color.text2 }} numberOfLines={1}>
                  {h.apps
                    .slice(0, 2)
                    .map((a) => a.name)
                    .join(', ')}
                </Text>
                <Text style={[mono, { fontSize: 13, color: color.ink }]}>
                  {Math.round(h.minutes ?? 0)}
                </Text>
              </View>
            ))}
            {!main && (
              <Text style={s.small}>
                No screen-time records for yesterday. The note will say so.
              </Text>
            )}
          </View>
        )}
      </Card>
      {!!saved && <Banner tone="good">{saved}</Banner>}
      {!!error && <Banner tone="warn">{error}</Banner>}
      {saved ? (
        <Button label="Continue" onPress={onNext} testID="onboarding-continue" />
      ) : (
        <Button
          label={busy ? 'Saving…' : 'Save my first note'}
          onPress={() => void save()}
          disabled={busy || !data}
          testID="onboarding-save"
        />
      )}
      {!saved && <Button kind="quiet" label="Continue without saving" onPress={onNext} />}
    </View>
  );
}

/** @param {{label:string,value:string}} props */
function Mini({ label, value }) {
  return (
    <View style={{ flex: 1, gap: 1 }}>
      <Text style={{ fontSize: 11, color: color.muted }}>{label}</Text>
      <Text style={[mono, { fontSize: 15, fontWeight: '500', color: color.ink }]}>{value}</Text>
    </View>
  );
}

/** @param {{onDone:()=>void}} props */
function Trial({ onDone }) {
  const st = useSettings();
  const [offer, setOffer] = useState(
    /** @type {import('../../client/purchases.js').Offer|null} */ (null),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadOffers()
      .then((o) => setOffer(o.yearly))
      .catch((e) => setError(e instanceof Error ? e.message : 'Plans could not be loaded.'));
  }, []);
  const folder =
    st.destination.kind === 'documents'
      ? copy.onThisPhone
      : `${st.destination.folderName}/${st.destination.subfolder}`;
  const start = async () => {
    if (!offer) return;
    setBusy(true);
    setError('');
    try {
      await buy(offer);
      updateSettings((x) => ({ ...x, onboarded: true }));
      await setScheduleEnabled(true).catch((e) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
      onDone();
    } catch (e) {
      if (!(e instanceof Error && e.message === 'cancelled'))
        setError(e instanceof Error ? e.message : 'The trial could not start.');
    } finally {
      setBusy(false);
    }
  };
  const timeline = [
    [
      'checkmark',
      'Today',
      'Trial starts',
      `Scheduled exports turn on. Your first daily note arrives tomorrow at ${clock(st.schedule.minuteOfDay)}.`,
    ],
    [
      'notifications-outline',
      'Day 5',
      'A reminder',
      "We'll send a notification two days before the trial ends.",
    ],
    [
      'time-outline',
      'Day 7',
      'Trial ends',
      `You are charged ${offer?.price || 'the yearly price'} unless you cancel before then.`,
    ],
  ];
  return (
    <View style={{ gap: 16 }}>
      <Heading body={`Yesterday's screen time lands in ${folder} every morning. No tapping.`}>
        A note like that, every morning
      </Heading>
      <Card>
        {timeline.map(([icon, when, title, body], i) => (
          <View key={when} style={{ flexDirection: 'row', gap: 14 }}>
            <View style={{ alignItems: 'center', width: 28 }}>
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: i ? color.faint : color.accent,
                }}
              >
                <Ionicons
                  name={/** @type {any} */ (icon)}
                  size={14}
                  color={i ? color.text2 : '#fff'}
                />
              </View>
              {i < timeline.length - 1 && (
                <View
                  style={{ width: 2, flex: 1, backgroundColor: color.line, marginVertical: 4 }}
                />
              )}
            </View>
            <View style={{ flex: 1, gap: 2, paddingBottom: 14 }}>
              <Text style={s.label}>{when}</Text>
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>{title}</Text>
              <Text style={{ fontSize: 13, lineHeight: 18, color: color.text2 }}>{body}</Text>
            </View>
          </View>
        ))}
      </Card>
      {!!error && <Banner tone="warn">{error}</Banner>}
      <Button
        label={
          busy
            ? 'Starting…'
            : offer?.trial
              ? 'Start 7-day free trial'
              : offer?.available
                ? `Subscribe · ${offer.price}/year`
                : 'Plans unavailable'
        }
        onPress={() => void start()}
        disabled={busy || !offer?.available}
        testID="onboarding-trial"
      />
      {!!offer?.available && (
        <Text style={[s.small, { textAlign: 'center' }]}>
          {offer.trial ? `7 days free, then ${offer.price}/year. ` : ''}Cancel anytime in{' '}
          {copy.manageSubscriptions}.
        </Text>
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, flexWrap: 'wrap' }}>
        <Button
          kind="quiet"
          label="See all plans"
          onPress={() => router.push('/paywall?from=onboarding')}
        />
        <Button
          kind="quiet"
          label="Not now, I'll export by hand"
          onPress={onDone}
          testID="onboarding-skip-trial"
        />
      </View>
    </View>
  );
}
