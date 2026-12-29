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
  Label,
  Progress,
  Screen,
  Segmented,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { useSettings } from '../ui/hooks.js';
import { usePro } from '../ui/hooks.js';
import { entitlement, settings as currentSettings, updateSettings } from '../../client/store.js';
import { requestUsageAccess } from '../../client/access.js';
import { cannotShare } from '../../client/usage.js';
import { scheduleTrialReminder, trialReminderAt } from '../../client/notify.js';
import { pickFolder } from '../../client/folder.js';
import { loadDays, addDays, sampleDay, today } from '../../client/data.js';
import { runExport } from '../../client/exporter.js';
import { manageSubscriptions, restore } from '../../client/purchases.js';
import { setScheduleEnabled, syncBackgroundTask } from '../../client/background.js';
import { chooseSyncFolder, syncIfDue, syncState } from '../../client/sync.js';
import { prefs, updatePrefs } from '../../client/prefs.js';
import { sampleMode } from '../../client/env.js';
import { startDemo } from '../../client/demo.js';
import { dateTitle } from '../../core/format.js';
import { formatMinutes, hourLabel } from '../../core/summary.js';
import { nextOccurrence } from '../../core/schedule.js';
import { proActive, trialLengthDays } from '../../core/plans.js';
import { whenLabel } from '../ui/time.js';
import { BuyFooter, PaywallLayout, PlanList, ProPoints, usePlans } from '../ui/plans.js';
import { copy, device } from '../../client/platform.js';
import { WelcomeSharing } from '../ui/milestones.js';
import { milestone, milestones } from '../../client/milestones.js';
import { firstSchedule } from '../../core/automations.js';

/** @typedef {import('../../client/purchases.js').Offer} Offer */
const steps = 7;
/** Anonymous setup counts: each step's label (docs/analytics/app-milestones.md). */
const stepLabels = ['welcome', 'data', 'access', 'destination', 'sync', 'first_note', 'paywall'];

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
  const only = params.step === '3' && currentSettings().onboarded;
  const [step, setStep] = useState(only ? 3 : 1);
  // Screen Time / Usage Access as step 3 left it: without it, step 6 shows sample data.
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
    // Folder sync chosen in step 5 starts now that Pro is on.
    void syncIfDue({ foreground: true }).catch(() => {});
    setStarted({ offer, warning });
  };
  useEffect(() => {
    // Step 3 opened on its own (from Today, after setup) is not onboarding.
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
      {step === 2 && <ChooseData onNext={next} />}
      {step === 3 && <Access onNext={next} only={only} status={access} onStatus={setAccess} />}
      {step === 4 && <Destination onNext={next} />}
      {step === 5 && <SyncStep onNext={next} />}
      {step === 6 && (
        <FirstNote
          onNext={next}
          access={sampleMode ? 'authorized' : access}
          onStatus={setAccess}
          saved={saved}
          onSaved={() => setSaved(true)}
        />
      )}
      {step === 7 && <Paywall viewOnly={viewOnly} onPro={finish} />}
    </StepContext>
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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    /** @type {{tone:'good'|'warn',text:string}|null} */ (null),
  );
  // Restoring here only checks the purchase: setup still runs, and step 7 then just finishes.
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
        <Heading body={copy.welcome}>Your screen time, written down every day</Heading>
        <View style={{ gap: 14 }}>
          <Point
            icon="lock-closed-outline"
            title="Private by design."
            body="No account. Usage stays on your devices; Cloud sync is optional and end-to-end encrypted."
          />
          <Point
            icon="bar-chart-outline"
            title="Honest numbers."
            body="Gaps stay gaps, never zeros."
          />
          <Point
            icon="time-outline"
            title="On a schedule."
            body="Yesterday's note, every morning."
          />
        </View>
        {sampleMode && <Banner>Sample data build — every number is fictional.</Banner>}
        {!!message && <Banner tone={message.tone}>{message.text}</Banner>}
        <WelcomeSharing />
      </View>
    </Step>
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
    <Step
      footer={
        <Button label="Continue" onPress={onNext} disabled={!any} testID="onboarding-continue" />
      }
    >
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

/** @param {{onNext:()=>void}} props */
function Destination({ onNext }) {
  const st = useSettings();
  const [error, setError] = useState('');
  const kind = st.destination.kind;
  /** @param {import('../../core/settings.js').DestinationKind} k */
  const choose = async (k) => {
    setError('');
    if (k === 'documents') {
      updateSettings((x) => ({
        ...x,
        destination: { ...x.destination, kind: k, subfolder: 'Screen Time' },
      }));
      return;
    }
    // Everyone who finishes setup has Pro, so an endpoint is fine here; its URL is set in Export.
    if (k === 'endpoint') {
      updateSettings((x) => ({ ...x, destination: { ...x.destination, kind: k } }));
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
      : kind === 'endpoint'
        ? st.destination.endpoint || 'Set up in Export'
        : `${st.destination.folderName}/${st.destination.subfolder}`;
  return (
    <Step
      footer={
        <Button
          label="Continue"
          onPress={() => {
            milestone('destination', kind);
            onNext();
          }}
          testID="onboarding-continue"
        />
      }
    >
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
            mark="radio"
            checked={kind === 'endpoint'}
            onPress={() => void choose('endpoint')}
            title="Your own endpoint"
            hint="POST JSON to a URL you control. You set the URL in Export after setup."
            testID="dest-endpoint"
          />
        </Card>
        <Card style={{ gap: 2 }}>
          <Text style={{ fontSize: 12, color: color.muted }}>
            {kind === 'endpoint' ? 'Endpoint' : 'Saving to'}
          </Text>
          <Text style={[mono, { fontSize: 13, color: color.ink }]} testID="dest-folder">
            {folder}
          </Text>
        </Card>
        {!!error && <Banner tone="warn">{error}</Banner>}
      </View>
    </Step>
  );
}

/** A radio box for step 5.
 * @param {{checked:boolean,onPress:()=>void,title:string,badge?:string,hint:string,testID:string}} props */
function Option({ checked, onPress, title, badge, hint, testID }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      accessibilityLabel={title}
      testID={testID}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
        padding: 14,
        borderRadius: 14,
        backgroundColor: color.card,
        borderWidth: checked ? 2 : 1,
        borderColor: checked ? color.accent : color.line,
      }}
    >
      <View
        style={{
          width: 20,
          height: 20,
          marginTop: 1,
          borderRadius: 10,
          borderWidth: checked ? 6 : 2,
          borderColor: checked ? color.accent : '#949494',
        }}
      />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: color.ink }}>{title}</Text>
          {!!badge && <Badge tone="accent">{badge}</Badge>}
        </View>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color.text2 }}>{hint}</Text>
      </View>
    </Pressable>
  );
}

/** Optional: see the Mac here too, through a shared folder or screentime.md Cloud. Cloud is Pro,
 * so choosing it is only recorded here; its setup opens right after the trial or purchase.
 * @param {{onNext:()=>void}} props */
function SyncStep({ onNext }) {
  const [state, setState] = useState(syncState());
  const [kind, setKind] = useState(prefs().cloudChosen ? 'cloud' : 'folder');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choose = async () => {
    setBusy(true);
    setError('');
    try {
      await chooseSyncFolder();
      updatePrefs({ cloudChosen: false });
      void syncBackgroundTask().catch(() => {});
    } catch (e) {
      if (e instanceof Error && !/cancel/i.test(e.message)) setError(e.message);
    } finally {
      setState(syncState());
      setBusy(false);
    }
  };
  const cloud = kind === 'cloud';
  return (
    <Step
      footer={
        <>
          {state.folderId ? (
            <Button
              label="Continue"
              onPress={() => {
                milestone('sync_choice', 'folder');
                onNext();
              }}
              testID="onboarding-continue"
            />
          ) : cloud ? (
            <Button
              label="Use screentime.md Cloud"
              onPress={() => {
                updatePrefs({ cloudChosen: true });
                milestone('sync_choice', 'cloud');
                onNext();
              }}
              testID="onboarding-sync-cloud"
            />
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
              onPress={() => {
                updatePrefs({ cloudChosen: false });
                milestone('sync_choice', 'skipped');
                onNext();
              }}
              testID="onboarding-skip-sync"
            />
          )}
        </>
      }
    >
      <View style={{ gap: 18 }}>
        <Heading body="Install screentime.md on your Mac and both apps show all your devices. Pick how they meet.">
          See your Mac here too
        </Heading>
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Sync">
          <Option
            checked={!cloud}
            onPress={() => setKind('folder')}
            title={copy.syncOptionFolder}
            hint={copy.syncOptionFolderHint}
            testID="sync-option-folder"
          />
          <Option
            checked={cloud}
            onPress={() => setKind('cloud')}
            title="screentime.md Cloud"
            badge="No folder needed"
            hint="Pair your Mac with a code. Turns on with your trial."
            testID="sync-option-cloud"
          />
        </View>
        <View
          style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingHorizontal: 2 }}
        >
          <Ionicons name="lock-closed-outline" size={16} color={color.text2} />
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: color.text2 }}>
            {cloud
              ? 'End-to-end encrypted: the server never sees an app, a site, a date or a minute.'
              : 'Files move only through your folder. No server.'}
          </Text>
        </View>
        {!!state.folderId && (
          <Banner tone="good">
            {state.viewOnly
              ? `Connected to ${state.folderName || 'your folder'}. ${copy.noOwnDataConnected}`
              : `Syncing with ${state.folderName || 'your folder'}. Devices that write there too show up on Today.`}
          </Banner>
        )}
        {!!error && <Banner tone="warn">{error}</Banner>}
        <Text style={[s.small, { textAlign: 'center' }]}>
          {sampleMode && !cloud
            ? 'Sample data build: folder sync is off.'
            : 'You can set this up later in Export › Sync with your computer.'}
        </Text>
      </View>
    </Step>
  );
}

/** Where the first note goes, as "Screen Time/2026-11-29.md".
 * @param {import('../../core/settings.js').Settings['destination']} d @param {string} date */
function notePath(d, date) {
  return `${d.subfolder || d.folderName || copy.documentsRoot}/${date}.md`;
}

/** The first note: the free proof before the paywall. Without Screen Time access it shows
 * fictional sample data, labelled, instead of an empty card, and saves nothing. When access was
 * skipped or refused, Continue asks once more; when it is granted, the real note takes over.
 * @param {{onNext:()=>void,access:string,onStatus:(status:string)=>void,saved:boolean,onSaved:()=>void}} props */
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
        endpoint ? `${entry.message} Your endpoint takes over once its URL is set.` : entry.message,
      );
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The note could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  const labelled = sample || sampleMode;
  const skip = () => {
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
          <Heading>Here's yesterday, as a note</Heading>
        )}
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
            {labelled && <Badge tone="warn">Sample</Badge>}
          </View>
          {!data && !error && <ActivityIndicator style={{ margin: 24 }} />}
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
                <Text style={s.small}>
                  No screen-time records for yesterday. The note will say so.
                </Text>
              )}
            </View>
          )}
        </Card>
        {!sample && (
          <Text style={[mono, { fontSize: 12, color: color.text2 }]} testID="first-note-path">
            {endpoint ? `${copy.documentsRoot}/Screen Time` : notePath(st.destination, date)}
          </Text>
        )}
        {!!message && <Banner tone="good">{message}</Banner>}
        {!!error && <Banner tone="warn">{error}</Banner>}
      </View>
    </Step>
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

/** Step 7: the hard paywall. No close button and no "not now": the ways forward are a trial or
 * purchase, Restore, or Back to an earlier step. `viewOnly`: this phone can't share its own screen
 * time, so the pitch is the Mac's.
 * @param {{viewOnly:boolean,onPro:(offer:Offer|null)=>Promise<void>}} props */
function Paywall({ viewOnly, onPro }) {
  const { testID, header } = useContext(StepContext);
  const pro = usePro();
  const plans = usePlans(onPro, 'onboarding');
  const [busy, setBusy] = useState(false);
  // What step 7 offered once the store answered, for the default (yearly) plan: a trial, a plain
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

/** After the trial or purchase: what happens next, with real dates.
 * @param {{offer:Offer|null,warning:string,viewOnly:boolean}} props */
function Started({ offer, warning, viewOnly }) {
  const st = useSettings();
  const ent = entitlement();
  const cloud = prefs().cloudChosen;
  const now = Date.now();
  const trialEnds =
    ent.trialEndsAt ?? (offer?.trial ? now + trialLengthDays(offer.trialLength) * 86400000 : null);
  const inTrial = trialEnds !== null && trialEnds > now;
  const next = nextOccurrence(firstSchedule(st), now);
  const weekly = firstSchedule(st).repeat === 'weekly';
  const needsUrl = st.destination.kind === 'endpoint' && !st.destination.endpoint;
  const needsMac = viewOnly && !cloud && !syncState().folderId;
  const period = (offer?.id ?? ent.plan) === 'weekly' ? 'week' : 'year';
  const [reminder, setReminder] = useState(
    /** @type {'scheduled'|'ask'|'off'|'late'|null} */ (null),
  );
  /** Notifications are asked for only after "Remind me". @param {boolean} ask */
  const remind = async (ask) => {
    if (trialEnds === null) return;
    setReminder(
      await scheduleTrialReminder(trialEnds, ask).catch(() => /** @type {const} */ ('off')),
    );
  };
  useEffect(() => {
    if (inTrial) void remind(false);
  }, [inTrial]);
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
            <Pressable
              onPress={() => void remind(true)}
              accessibilityRole="button"
              testID="started-remind"
              style={({ pressed }) => ({
                minHeight: 44,
                justifyContent: 'center',
                paddingHorizontal: 14,
                borderRadius: 10,
                backgroundColor: color.accentSoft,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: color.accentInk }}>
                Remind me
              </Text>
            </Pressable>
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
  const setup = cloud || needsUrl || needsMac;
  // With large text the reminder button goes under its row's text.
  const stacked = useWindowDimensions().fontScale > 1.3;
  return (
    <Step
      footer={
        <>
          {cloud ? (
            <Button
              label="Set up screentime.md Cloud"
              onPress={() => {
                // Cloud was chosen in step 5; start or join it now that Pro is on.
                updatePrefs({ cloudChosen: false });
                router.replace('/');
                router.push('/sync');
              }}
              testID="started-cloud"
            />
          ) : needsUrl ? (
            <Button
              label="Set up your endpoint"
              onPress={() => router.replace('/export')}
              testID="started-endpoint"
            />
          ) : needsMac ? (
            <Button
              label="Connect your Mac"
              onPress={() => {
                router.replace('/');
                router.push('/sync');
              }}
              testID="started-mac"
            />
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
