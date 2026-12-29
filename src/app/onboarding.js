import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Rect } from 'react-native-svg';
import {
  Badge,
  Banner,
  Button,
  Card,
  Choice,
  Progress,
  Screen,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { useSettings } from '../ui/hooks.js';
import { usePro } from '../ui/hooks.js';
import { entitlement, settings as currentSettings, updateSettings } from '../../client/store.js';
import { requestUsageAccess } from '../../client/access.js';
import { cannotShare } from '../../client/usage.js';
import { trialReminderAt } from '../../client/notify.js';
import { pickFolder } from '../../client/folder.js';
import { loadDays, addDays, sampleDay, today } from '../../client/data.js';
import { runExport } from '../../client/exporter.js';
import { manageSubscriptions, restore } from '../../client/purchases.js';
import { setScheduleEnabled } from '../../client/background.js';
import { syncState } from '../../client/sync.js';
import { sampleMode } from '../../client/env.js';
import { startDemo } from '../../client/demo.js';
import { dateTitle } from '../../core/format.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { nextOccurrence } from '../../core/schedule.js';
import { proActive, trialLengthDays } from '../../core/plans.js';
import { whenLabel } from '../ui/time.js';
import { BuyFooter, PaywallLayout, PlanList, ProPoints, usePlans } from '../ui/plans.js';
import { RemindMeButton, RowButton, useTrialReminder } from '../ui/reminder.js';
import { copy, device } from '../../client/platform.js';
import { WelcomeSharing } from '../ui/milestones.js';
import { milestone, milestones } from '../../client/milestones.js';
import { firstSchedule } from '../../core/automations.js';

/** @typedef {import('../../client/purchases.js').Offer} Offer */
const steps = 4;
/** Anonymous setup counts: each step's label (docs/analytics/app-milestones.md). */
const stepLabels = ['welcome', 'access', 'first_note', 'paywall'];

/** What every step's screen shares: its testID and the back button with the progress bar. */
const StepContext = createContext(
  /** @type {{testID:string,header:React.ReactNode}} */ ({ testID: '', header: null }),
);

/** One step's screen, with its buttons pinned at the bottom.
 * @param {{children:React.ReactNode,footer:React.ReactNode}} props */
function Step({ children, footer }) {
  const { testID, header } = useContext(StepContext);
  return (
    <Screen
      testID={testID}
      edges={['top', 'bottom']}
      inTabs={false}
      footer={<View style={{ gap: 6 }}>{footer}</View>}
    >
      {header}
      {children}
    </Screen>
  );
}

/** Demo data (client/demo.js) before the paywall, for a phone that can't provide its own. Setup is
 * unchanged; Exit demo comes back to it. */
async function openDemo() {
  if (!(await startDemo())) return;
  milestone('demo_start');
  router.replace('/');
}

export default function Onboarding() {
  const params = useLocalSearchParams();
  const only = params.step === 'access' && currentSettings().onboarded;
  const [step, setStep] = useState(only ? 2 : 1);
  // Screen Time / Usage Access as step 2 left it: without it, step 3 shows sample data.
  const [access, setAccess] = useState('');
  const [saved, setSaved] = useState(false);
  const [started, setStarted] = useState(
    /** @type {{offer:Offer|null,warning:string}|null} */ (null),
  );
  /** Pro is active (trial, purchase or restore): finish setup and turn the schedule on, as
   * onboarding promised a note every morning. @param {Offer|null} offer */
  const finish = async (offer) => {
    milestone('onboarding_done', offer?.id ?? 'restored');
    updateSettings((x) => ({ ...x, onboarded: true }));
    const warning = await setScheduleEnabled(true).catch((e) =>
      e instanceof Error ? e.message : String(e),
    );
    setStarted({ offer, warning });
  };
  useEffect(() => {
    // The access step opened on its own (from Today, after setup) is not onboarding.
    if (!only) milestone('onboarding_step', stepLabels[step - 1] ?? '');
  }, [step, only]);
  const next = () => (only ? router.back() : setStep((n) => Math.min(steps, n + 1)));
  const back = () => (only ? router.back() : setStep((n) => Math.max(1, n - 1)));
  const viewOnly = cannotShare(access);
  if (started)
    return (
      <StepContext value={{ testID: 'onboarding-started', header: null }}>
        <Started offer={started.offer} warning={started.warning} viewOnly={viewOnly} />
      </StepContext>
    );
  const header = step > 1 && !only && (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Pressable
        onPress={back}
        accessibilityRole="button"
        accessibilityLabel="Back"
        testID="onboarding-back"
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
  );
  return (
    <StepContext value={{ testID: `onboarding-${step}`, header }}>
      {step === 1 && <Welcome onNext={next} />}
      {step === 2 && <Access onNext={next} only={only} status={access} onStatus={setAccess} />}
      {step === 3 && (
        <FirstNote
          onNext={next}
          access={sampleMode ? 'authorized' : access}
          onStatus={setAccess}
          saved={saved}
          onSaved={setSaved}
        />
      )}
      {step === 4 && <Paywall viewOnly={viewOnly} onPro={finish} />}
    </StepContext>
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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    /** @type {{tone:'good'|'warn',text:string}|null} */ (null),
  );
  // Restoring here only checks the purchase: setup still runs, and step 4 then just finishes.
  const doRestore = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const ent = await restore();
      if (proActive(ent, Date.now())) onNext();
      else
        setMessage({ tone: 'warn', text: `No purchase was found for this ${copy.storeAccount}.` });
    } catch (e) {
      setMessage({ tone: 'warn', text: e instanceof Error ? e.message : 'Restore failed.' });
    } finally {
      setBusy(false);
    }
  };
  // On short phones (iPhone SE: 667 pt) the setup counts prompt under Restore must still fit on the
  // first screen, so the spacing tightens there.
  const short = useWindowDimensions().height < 700;
  const [sample] = useState(() => {
    const date = addDays(today(), -1);
    return { date, data: sampleDay(date) };
  });
  return (
    <Step
      footer={
        <>
          <Button
            label="Get started"
            icon="arrow-forward"
            onPress={onNext}
            testID="onboarding-start"
          />
          <Button
            kind="quiet"
            label={busy ? 'Checking…' : 'I already have Pro: restore'}
            disabled={busy}
            onPress={() => void doRestore()}
            testID="onboarding-restore"
          />
        </>
      }
    >
      <View style={{ gap: short ? 16 : 26, paddingTop: short ? 8 : 24 }}>
        <AppMark size={short ? 44 : 56} />
        <Heading body="A Markdown note, every morning.">
          Your screen time, written down every day
        </Heading>
        <NoteCard date={sample.date} data={sample.data} sample />
        {sampleMode && <Banner>Sample data build — every number is fictional.</Banner>}
        {!!message && <Banner tone={message.tone}>{message.text}</Banner>}
        <WelcomeSharing />
      </View>
    </Step>
  );
}

/** Asking for Screen Time / Usage Access, and what came of it. Android grants it in Settings,
 * outside the app, so the status is read again on the way back.
 * @param {string} status @param {(status:string)=>void} onStatus */
function useAccess(status, onStatus) {
  const [state, setState] = useState(
    /** @type {{status:string,message:string}|null} */ (
      status === 'authorized' ? { status, message: 'Screen time access is allowed.' } : null
    ),
  );
  const [busy, setBusy] = useState(false);
  /** @param {boolean} [again] Only re-read the status; don't open Settings again. */
  const ask = async (again = false) => {
    setBusy(true);
    /** @type {{status:string,message:string}} */
    let result;
    try {
      result = await requestUsageAccess(again);
    } catch {
      result = {
        status: 'denied',
        message: 'Screen time access was not granted. Try again.',
      };
    }
    setState(result);
    onStatus(result.status);
    setBusy(false);
    return result.status;
  };
  const waiting = state?.status === 'settings-opened';
  useEffect(() => {
    if (!waiting) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void ask(true);
    });
    return () => sub.remove();
  }, [waiting]);
  return { state, busy, waiting, ask };
}

/** @param {{onNext:()=>void,only:boolean,status:string,onStatus:(status:string)=>void}} props */
function Access({ onNext, only, status, onStatus }) {
  const { state, busy, waiting, ask } = useAccess(status, onStatus);
  const granted = state?.status === 'authorized';
  return (
    <Step
      footer={
        <>
          {granted || (state && cannotShare(state.status)) ? (
            <Button
              label={only ? 'Done' : 'Continue'}
              onPress={() => {
                if (!only)
                  milestone('usage_access', granted ? 'granted' : (state?.status ?? 'unavailable'));
                onNext();
              }}
              testID="onboarding-continue"
            />
          ) : (
            <Button
              label={
                busy
                  ? 'Waiting…'
                  : waiting
                    ? 'Check again'
                    : Platform.OS === 'android'
                      ? `Allow ${copy.usageAccess}`
                      : 'Continue'
              }
              onPress={() => void ask(waiting)}
              disabled={busy}
              testID="onboarding-allow"
            />
          )}
          {!granted && !!state && !sampleMode && (
            <Button
              kind="quiet"
              label="Try demo data"
              onPress={() => void openDemo()}
              testID="onboarding-demo"
            />
          )}
          {!granted && !(state && cannotShare(state.status)) && (
            <Button
              kind="quiet"
              label="Skip for now"
              onPress={() => {
                // Skipped after the OS said no (or Settings was opened and left off) counts as denied.
                if (!only) milestone('usage_access', state ? 'denied' : 'skipped');
                onNext();
              }}
              testID="onboarding-skip-access"
            />
          )}
        </>
      }
    >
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
              : state
                ? ''
                : 'iOS will ask next.'
          }
        >
          {/* App Review (5.1.1(iv)): before the iOS Screen Time prompt, no screen may ask to "Allow". */}
          {Platform.OS === 'android' ? `Allow ${copy.usageAccess}` : copy.usageAccess}
        </Heading>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Card style={{ flex: 1, gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.good }}>We read</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>{copy.reads}</Text>
          </Card>
          <Card style={{ flex: 1, gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.ink }}>We never</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>
              Block apps or see your screen
            </Text>
          </Card>
        </View>
        {/* Google Play wants the use of app-usage data spelled out before Usage Access is asked. */}
        <Text style={s.small} testID="usage-disclosure">
          {Platform.OS === 'android'
            ? 'Your app usage data is used only to build your notes. It stays on this phone unless you turn on screentime.md Cloud, which is end-to-end encrypted.'
            : `Stays on this ${device} unless you turn on sync.`}
        </Text>
        {state && <Banner tone={granted ? 'good' : 'warn'}>{state.message}</Banner>}
      </View>
    </Step>
  );
}

/** Where notes go: names only, with the picked folder's name once there is one.
 * @param {{onChange:()=>void}} props */
function DestinationCard({ onChange }) {
  const { destination: dest } = useSettings();
  const [error, setError] = useState('');
  /** @param {import('../../core/settings.js').DestinationKind} kind */
  const choose = async (kind) => {
    setError('');
    /** @type {Partial<typeof dest>} */
    let change = { kind };
    if (kind === 'documents') change = { kind, subfolder: 'Screen Time' };
    if (kind === 'vault' || kind === 'files')
      try {
        const folder = await pickFolder();
        change = {
          kind,
          folderId: folder.id,
          folderName: folder.name,
          subfolder: kind === 'vault' ? 'Screen Time' : '',
        };
      } catch (e) {
        if (e instanceof Error && !/cancel/i.test(e.message)) setError(e.message);
        return;
      }
    updateSettings((x) => ({ ...x, destination: { ...x.destination, ...change } }));
    onChange();
  };
  /** @type {[import('../../core/settings.js').DestinationKind,string][]} */
  const options = [
    ['vault', 'Obsidian'],
    ['files', copy.folderShortTitle],
    ['documents', copy.onThisPhone],
    ['endpoint', 'Your own server'],
  ];
  return (
    <>
      <Card padded={false}>
        {options.map(([kind, title], i) => (
          <Choice
            key={kind}
            first={!i}
            mark="radio"
            checked={dest.kind === kind}
            onPress={() => void choose(kind)}
            title={title}
            hint={
              dest.kind === kind && (kind === 'vault' || kind === 'files') ? dest.folderName : ''
            }
            testID={`dest-${kind}`}
          />
        ))}
      </Card>
      {!!error && <Banner tone="warn">{error}</Banner>}
    </>
  );
}

/** Where notes go, and yesterday as the first one: the free proof before the paywall. Without Screen
 * Time access there is nothing to save, so it doesn't ask where (Export does later); it shows
 * fictional sample data, labelled, instead of an empty card, and saves nothing. When access was
 * skipped or refused, Continue asks once more; when it is granted, the real note takes over.
 * @param {{onNext:()=>void,access:string,onStatus:(status:string)=>void,saved:boolean,onSaved:(saved:boolean)=>void}} props */
function FirstNote({ onNext, access, onStatus, saved, onSaved }) {
  const sample = access !== 'authorized';
  const viewOnly = cannotShare(access);
  const asking = useAccess(access, (status) => {
    if (status === 'authorized') milestone('usage_access', 'granted');
    onStatus(status);
  });
  const st = useSettings();
  const date = addDays(today(), -1);
  const [data, setData] = useState(
    /** @type {import('../../client/data.js').Loaded|null} */ (null),
  );
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    milestones.record('first_note', sample ? 'sample' : 'real');
    setData(null);
    if (sample) {
      setData(sampleDay(date));
      return;
    }
    loadDays(date, 1)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Screen time could not be read.'));
  }, [date, sample]);
  // An endpoint has no URL yet during setup, so the first note goes to the app's own folder
  // for this one run; the endpoint stays the destination.
  const endpoint = st.destination.kind === 'endpoint';
  const target = endpoint
    ? { ...st.destination, kind: /** @type {const} */ ('documents'), subfolder: 'Screen Time' }
    : st.destination;
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      // Vault or folder without a picked folder: fall back to the app's own folder.
      if ((target.kind === 'vault' || target.kind === 'files') && !target.folderId)
        updateSettings((x) => ({ ...x, destination: { ...x.destination, kind: 'documents' } }));
      updateSettings((x) => ({ ...x, formats: { ...x.formats, md: true } }));
      const entry = await runExport([date], 'first', endpoint ? { destination: target } : {});
      milestone('first_note_result', 'saved');
      setMessage(
        endpoint
          ? `${entry.message} Your server takes over once its URL is set in Export.`
          : entry.message,
      );
      onSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The note could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  const skip = () => {
    if (!sample) milestone('destination', st.destination.kind);
    if (!saved) milestone('first_note_result', 'skipped');
    onNext();
  };
  const askAgain = async () => {
    const status = await asking.ask(asking.waiting);
    // Granted: the real note takes over here. Android opened Settings: the answer comes back with
    // the app. Anything else is an answer too, so setup goes on.
    if (status !== 'authorized' && status !== 'settings-opened') skip();
  };
  return (
    <Step
      footer={
        sample && !viewOnly ? (
          <>
            <Button
              label={asking.busy ? 'Waiting…' : 'Continue'}
              onPress={() => void askAgain()}
              disabled={asking.busy}
              testID="onboarding-ask-again"
            />
            <Button
              kind="quiet"
              label="Not now"
              onPress={skip}
              disabled={asking.busy}
              testID="onboarding-not-now"
            />
          </>
        ) : sample || saved ? (
          <Button label="Continue" onPress={skip} testID="onboarding-continue" />
        ) : (
          <>
            <Button
              label={busy ? 'Saving…' : 'Save my first note'}
              onPress={() => void save()}
              disabled={busy || !data}
              testID="onboarding-save"
            />
            <Button kind="quiet" label="Skip" onPress={skip} testID="onboarding-skip-save" />
          </>
        )
      }
    >
      <View style={{ gap: 16 }}>
        {sample ? (
          <View style={{ gap: 8 }}>
            <Heading>Here's a sample note</Heading>
            <Text style={s.body} testID="first-note-sample">
              {viewOnly
                ? `This ${copy.deviceNoun} can't share its own screen time.`
                : `Yours needs ${copy.usageAccess}.`}
            </Text>
          </View>
        ) : (
          <Heading>Where should notes go?</Heading>
        )}
        {!sample && (
          <DestinationCard
            onChange={() => {
              setMessage('');
              onSaved(false);
            }}
          />
        )}
        <NoteCard date={date} data={data} sample={sample || sampleMode} failed={!!error} />
        {!!message && <Banner tone="good">{message}</Banner>}
        {!!error && <Banner tone="warn">{error}</Banner>}
      </View>
    </Step>
  );
}

/** A day's note: its totals and its three busiest hours.
 * @param {{date:string,data:import('../../client/data.js').Loaded|null,sample:boolean,failed?:boolean}} props */
function NoteCard({ date, data, sample, failed }) {
  const main = data?.apps[0]?.series[0];
  const top = main
    ? [...main.hours]
        .filter((h) => h.minutes !== null)
        .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))
        .slice(0, 3)
    : [];
  const stats = {
    minutes: main ? formatMinutes(main.minutes) : '—',
    pickups: main?.pickups === null || main?.pickups === undefined ? '—' : String(main.pickups),
    unknown: main ? String(main.unknownHours.length) : '24',
  };
  return (
    <Card padded={false}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: color.faint,
        }}
      >
        <Text style={[mono, { fontSize: 11, color: color.muted }]}>{date}.md</Text>
        {sample && <Badge tone="warn">Sample</Badge>}
      </View>
      {!data && !failed && <ActivityIndicator style={{ margin: 24 }} />}
      {data && (
        <View style={{ padding: 14, gap: 10 }} testID="first-note-card">
          <Text style={{ fontSize: 18, fontWeight: '700', color: color.ink }}>
            {dateTitle(date)}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Mini label="Screen time" value={stats.minutes} />
            <Mini label="Pickups" value={stats.pickups} />
            <Mini label="Unknown hours" value={stats.unknown} />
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
            <Text style={s.small}>No screen-time records for yesterday. The note will say so.</Text>
          )}
        </View>
      )}
    </Card>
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

/** Step 4: the hard paywall. No close button and no "not now": the ways forward are a trial or
 * purchase, Restore, or Back to an earlier step. `viewOnly`: this phone can't share its own screen
 * time, so the pitch is the Mac's.
 * @param {{viewOnly:boolean,onPro:(offer:Offer|null)=>Promise<void>}} props */
function Paywall({ viewOnly, onPro }) {
  const { testID, header } = useContext(StepContext);
  const pro = usePro();
  const plans = usePlans(onPro, 'onboarding');
  const [busy, setBusy] = useState(false);
  // What step 4 offered once the store answered, for the default (yearly) plan: a trial, a plain
  // subscription, no plans (store unavailable), or nothing to buy because Pro is already active.
  const yearly = plans.offers?.yearly;
  const offered = pro
    ? 'pro_active'
    : plans.error && !plans.offers
      ? 'unavailable'
      : !yearly
        ? ''
        : !yearly.available
          ? 'unavailable'
          : yearly.trial
            ? 'trial'
            : 'subscribe';
  // Only the first answer: a purchase on this step turns Pro on, which is not what was offered.
  const reported = useRef(false);
  useEffect(() => {
    if (!offered || reported.current) return;
    reported.current = true;
    milestone('paywall_offer', offered);
  }, [offered]);
  return (
    <PaywallLayout
      testID={testID}
      header={header}
      pitch={
        <>
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.accentInk }}>
              screentime.md Pro
            </Text>
            {viewOnly ? (
              <Heading body={`This ${copy.deviceNoun} can't share its own.`}>
                {`Your Mac's screen time, on ${Platform.OS === 'android' ? 'your phone' : device}`}
              </Heading>
            ) : (
              <Heading>A note like that, every morning</Heading>
            )}
          </View>
          <ProPoints viewOnly={viewOnly} />
        </>
      }
      plans={
        pro ? (
          <Banner tone="good">{`Pro is active on this ${copy.storeAccount}.`}</Banner>
        ) : (
          <View style={{ gap: 14 }}>
            <PlanList
              offers={plans.offers}
              loading={plans.loading}
              plan={plans.plan}
              onPick={plans.setPlan}
            />
            {viewOnly && !sampleMode && (
              <Button
                kind="quiet"
                label="Try demo data"
                onPress={() => void openDemo()}
                testID="onboarding-demo"
              />
            )}
          </View>
        )
      }
      footer={
        pro ? (
          <Button
            label={busy ? 'Finishing…' : 'Finish setup'}
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void onPro(null).finally(() => setBusy(false));
            }}
            testID="onboarding-finish"
          />
        ) : (
          <BuyFooter plans={plans} />
        )
      }
    />
  );
}

/** "Jan 5". @param {number} ms */
const day = (ms) => new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });

const openSync = () => {
  router.replace('/');
  router.push('/sync');
};

/** After the trial or purchase: what happens next, with real dates.
 * @param {{offer:Offer|null,warning:string,viewOnly:boolean}} props */
function Started({ offer, warning, viewOnly }) {
  const st = useSettings();
  const ent = entitlement();
  const now = Date.now();
  const trialEnds =
    ent.trialEndsAt ?? (offer?.trial ? now + trialLengthDays(offer.trialLength) * 86400000 : null);
  const inTrial = trialEnds !== null && trialEnds > now;
  const next = nextOccurrence(firstSchedule(st), now);
  const weekly = firstSchedule(st).repeat === 'weekly';
  const needsUrl = st.destination.kind === 'endpoint' && !st.destination.endpoint;
  const connected = !!syncState().folderId;
  const needsMac = viewOnly && !connected;
  const period = (offer?.id ?? ent.plan) === 'weekly' ? 'week' : 'year';
  const { reminder, remindMe } = useTrialReminder(inTrial ? trialEnds : null);
  /** @type {{icon:string,title:string,body:string,action?:React.ReactNode}[]} */
  const rows = [
    {
      icon: 'document-text-outline',
      title: weekly ? 'First weekly note' : 'First note',
      body: needsUrl
        ? "Set your server's URL first"
        : needsMac
          ? 'After you connect your Mac'
          : next === null
            ? 'Soon'
            : whenLabel(next),
    },
  ];
  if (inTrial && trialEnds !== null) {
    if (reminder === 'off')
      rows.push({
        icon: 'notifications-outline',
        title: 'No trial reminder',
        body: 'Notifications are off',
      });
    else if (reminder === 'ask' || reminder === 'scheduled')
      rows.push({
        icon: 'notifications-outline',
        title: 'Trial reminder',
        body: day(trialReminderAt(trialEnds)),
        action:
          reminder === 'ask' ? (
            <RemindMeButton onPress={remindMe} testID="started-remind" />
          ) : (
            <Ionicons
              name="checkmark"
              size={18}
              color={color.good}
              accessibilityLabel="Reminder set"
              testID="started-reminder-set"
            />
          ),
      });
    rows.push({
      icon: 'time-outline',
      title: 'Trial ends',
      body: `${day(trialEnds)}${offer?.price ? `, then ${offer.price} a ${period}` : ''}`,
    });
  }
  if (!connected && !needsMac)
    rows.push({
      icon: 'laptop-outline',
      title: 'Your Mac',
      body: 'See it here too',
      action: <RowButton label="Connect" onPress={openSync} testID="started-sync" />,
    });
  const setup = needsUrl || needsMac;
  // With large text the reminder button goes under its row's text.
  const stacked = useWindowDimensions().fontScale > 1.3;
  return (
    <Step
      footer={
        <>
          {needsUrl ? (
            <Button
              label="Set up your server"
              onPress={() => router.replace('/export')}
              testID="started-endpoint"
            />
          ) : needsMac ? (
            <Button label="Connect your Mac" onPress={openSync} testID="started-mac" />
          ) : null}
          <Button
            kind={setup ? 'quiet' : 'primary'}
            label="See today"
            onPress={() => router.replace('/')}
            testID="started-today"
          />
          {ent.plan !== 'lifetime' && (
            <Button
              kind="quiet"
              label="Manage subscription"
              onPress={() => void manageSubscriptions().catch(() => {})}
              testID="started-manage"
            />
          )}
        </>
      }
    >
      <View style={{ gap: 22, paddingTop: 48 }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: color.goodSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="checkmark" size={28} color={color.good} />
        </View>
        <Heading>You're all set</Heading>
        <Card padded={false}>
          {rows.map(({ icon, title, body, action }, i) => (
            <View
              key={icon}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 64,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: color.faint,
              }}
            >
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
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>{title}</Text>
                <Text style={{ fontSize: 13, lineHeight: 18, color: color.text2 }}>{body}</Text>
                {stacked && !!action && <View style={{ alignItems: 'flex-start' }}>{action}</View>}
              </View>
              {!stacked && action}
            </View>
          ))}
        </Card>
        {!!warning && <Banner tone="warn">{warning}</Banner>}
      </View>
    </Step>
  );
}
