import { useCallback, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  Badge,
  Banner,
  Button,
  Card,
  Label,
  Row,
  Screen,
  Segmented,
  Title,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { useEntitlement, usePrefs, useSyncState } from '../ui/hooks.js';
import {
  backfillMax,
  chooseSyncFolder,
  rotateCloudKey,
  stopSync,
  syncHistory,
  syncNow,
  useCloud,
} from '../../client/sync.js';
import { cloudOn, cloudRecoveryKey, cloudStatus, linkDevice } from '../../client/cloud.js';
import { readOtherDevices } from '../../client/devices.js';
import { syncState } from '../../client/sync-state.js';
import { ownChoices } from '../../client/own.js';
import { updatePrefs } from '../../client/prefs.js';
import { syncBackgroundTask } from '../../client/background.js';
import { today } from '../../client/data.js';
import { sampleMode } from '../../client/env.js';
import { ago as agoMs, syncHealth } from '../../core/insights.js';
import { copy } from '../../client/platform.js';
import { deviceChoices } from '../../client/device-list.js';
import { deviceRows } from '../ui/devices.js';

/** @param {number|null} at */
function ago(at) {
  if (at === null) return 'Never';
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const platformName = /** @type {Record<string,string>} */ ({
  macos: 'Mac',
  windows: 'Windows PC',
  linux: 'Linux computer',
  ios: 'iPhone or iPad',
  android: 'Android phone',
});

/** screentime.md Cloud: end-to-end encrypted sync without a shared folder (docs/cloud-sync.md).
 * @param {{busy:boolean,run:(work:()=>Promise<{written:number,folder:string,text?:string}>)=>Promise<void>,onProgress:(p:import('../../client/sync.js').Progress)=>void}} props */
function CloudSection({ busy, run, onProgress }) {
  const pro = useEntitlement().pro;
  const on = cloudOn();
  const status = cloudStatus();
  const [code, setCode] = useState('');
  const [link, setLink] = useState(/** @type {{code:string,expiresAt:number}|null} */ (null));
  const [recovery, setRecovery] = useState(/** @type {string|null} */ (null));
  const [confirm, setConfirm] = useState(/** @type {''|'leave'|'destroy'|'rotate'} */ (''));
  const [error, setError] = useState('');
  /** @param {()=>Promise<void>} work */
  const attempt = async (work) => {
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  };
  const start = () =>
    run(async () => {
      const r = await useCloud({ onProgress });
      setRecovery(r.recovery);
      return r;
    });
  const join = () => run(() => useCloud({ code, onProgress }).then((r) => (setCode(''), r)));
  const rotate = () =>
    run(async () => {
      setConfirm('');
      setLink(null);
      onProgress({ done: 0, total: 0, date: '' });
      setRecovery(await rotateCloudKey());
      return {
        written: 0,
        folder: cloudFolderLabel,
        text: 'Cloud sync key changed. Join your other devices again with a code from this phone.',
      };
    });
  /** @param {boolean} everything */
  const leave = (everything) =>
    run(async () => {
      setConfirm('');
      setLink(null);
      setRecovery(null);
      await stopSync({ everything });
      return { written: 0, folder: cloudFolderLabel };
    });

  return (
    <>
      <Label>screentime.md Cloud</Label>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Sync your devices through screentime.md Cloud instead of a shared folder. Your devices
          encrypt everything before it leaves them, and only they hold the key: the server can’t see
          device names, apps, sites or times.
        </Text>
        {on ? (
          <Text style={[s.small, { color: color.muted }]} testID="cloud-last">
            {status.error
              ? status.error
              : `On · last synced ${ago(status.lastAt).toLowerCase()}${pro ? '' : ' · paused: Pro has ended'}`}
          </Text>
        ) : !pro ? (
          <Button
            label="Part of Pro: see plans"
            kind="outline"
            testID="cloud-pro"
            onPress={() => router.push('/paywall?from=sync')}
          />
        ) : (
          <>
            <Button
              label="Start cloud sync"
              disabled={busy}
              testID="cloud-start"
              onPress={() => void start()}
            />
            <TextInput
              value={code}
              onChangeText={setCode}
              placeholder="Code from another device, or recovery key"
              autoCorrect={false}
              spellCheck={false}
              autoCapitalize="characters"
              maxLength={100}
              returnKeyType="go"
              onSubmitEditing={() => code.trim() && void join()}
              accessibilityLabel="Pairing code or recovery key"
              testID="cloud-code"
              style={{
                height: 44,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: color.line,
                paddingHorizontal: 12,
                fontSize: 15,
                color: color.ink,
                backgroundColor: color.ground,
                ...mono,
              }}
            />
            <Button
              label="Join"
              kind="outline"
              disabled={busy || sampleMode || !code.trim()}
              testID="cloud-join"
              onPress={() => void join()}
            />
          </>
        )}
      </Card>
      {!!recovery && (
        <Banner tone="warn" testID="cloud-recovery">
          <Text>
            Recovery key. Save it in your password manager. It’s the only way back in if you lose
            every device, and anyone with it can read your synced screen time.
          </Text>
          <Text selectable style={[mono, { marginTop: 6 }]}>
            {recovery}
          </Text>
        </Banner>
      )}
      {!!link && link.expiresAt > Date.now() && (
        <Banner testID="cloud-link-code">
          <Text>Type this code on the other device. It works once, for 15 minutes.</Text>
          <Text selectable style={[mono, { fontSize: 20, marginTop: 6 }]}>
            {link.code}
          </Text>
        </Banner>
      )}
      {!!error && <Banner tone="warn">{error}</Banner>}
      {on && (
        <View style={{ gap: 10 }}>
          <Button
            label="Add a device"
            disabled={busy}
            testID="cloud-link"
            onPress={() => void attempt(async () => setLink(await linkDevice()))}
          />
          <Button
            label="Show recovery key"
            kind="outline"
            disabled={busy}
            onPress={() => void attempt(async () => setRecovery(await cloudRecoveryKey()))}
          />
          {confirm ? (
            <Banner tone="warn">
              <Text>
                {confirm === 'leave'
                  ? 'This phone stops cloud sync and its files are removed from the cloud. Your other devices keep syncing. The sync key isn’t revoked: anyone who has it can still read new files. To shut them out, change the key from a device that stays.'
                  : confirm === 'rotate'
                    ? 'A new key replaces the current one and the recovery key. Removed devices, and anyone with the old key or recovery key, can’t read anything synced after this. Your other devices stop syncing until they join again with a code from this phone.'
                    : 'Every device’s synced files are deleted from screentime.md Cloud and the key stops working everywhere. Data on each device stays.'}
              </Text>
            </Banner>
          ) : null}
          {confirm ? (
            <>
              <Button
                label={
                  confirm === 'leave'
                    ? 'Stop on this phone'
                    : confirm === 'rotate'
                      ? 'Change key'
                      : 'Delete cloud data'
                }
                disabled={busy}
                testID="cloud-confirm"
                onPress={() =>
                  void (confirm === 'rotate' ? rotate() : leave(confirm === 'destroy'))
                }
              />
              <Button label="Cancel" kind="outline" onPress={() => setConfirm('')} />
            </>
          ) : (
            <>
              <Button
                label="Change key"
                kind="outline"
                disabled={busy}
                testID="cloud-rotate"
                onPress={() => setConfirm('rotate')}
              />
              <Button
                label="Stop cloud sync on this phone"
                kind="outline"
                disabled={busy}
                testID="cloud-leave"
                onPress={() => setConfirm('leave')}
              />
              <Button
                label="Delete cloud data"
                kind="outline"
                disabled={busy}
                testID="cloud-destroy"
                onPress={() => setConfirm('destroy')}
              />
            </>
          )}
        </View>
      )}
    </>
  );
}

const cloudFolderLabel = 'screentime.md Cloud';

export default function SyncScreen() {
  const state = useSyncState();
  const p = usePrefs();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    /** @type {{tone:'good'|'warn',text:string}|null} */ (null),
  );
  const [progress, setProgress] = useState('');
  const [others, setOthers] = useState(
    /** @type {import('../../client/devices.js').OtherDevices|null} */ (null),
  );
  const look = useCallback(() => {
    void readOtherDevices([today()], true)
      .then(setOthers)
      .catch(() => setOthers(null));
  }, []);
  useFocusEffect(look);

  /** `text` replaces the usual "Wrote N days" message.
   * @param {()=>Promise<{written:number,folder:string,text?:string}>} work */
  const run = async (work) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await work();
      const after = syncState();
      // Leaving the cloud clears the folder: don't name one that is no longer chosen.
      setMessage(
        !after.folderId
          ? null
          : {
              tone: 'good',
              text: r.text
                ? r.text
                : after.viewOnly
                  ? `Read your other devices from ${r.folder}. ${copy.noOwnData}`
                  : `Wrote ${r.written} ${r.written === 1 ? 'day' : 'days'} to ${r.folder}.`,
            },
      );
      void syncBackgroundTask().catch(() => {});
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Sync failed.';
      if (!/cancel/i.test(text)) setMessage({ tone: 'warn', text });
    } finally {
      setProgress('');
      setBusy(false);
      look();
    }
  };
  /** @param {import('../../client/sync.js').Progress} pr */
  const onProgress = (pr) =>
    setProgress(
      pr.date ? `Reading ${pr.date} (day ${pr.done + 1} of up to ${pr.total})…` : 'Writing files…',
    );

  const rows = deviceRows(others, state, deviceChoices());
  const now = Date.now();
  const folderError = others?.folderError ?? '';
  const on = !!state.folderId || sampleMode;
  const cloud = state.folderId === 'cloud';

  return (
    <Screen testID="screen-sync" edges={['top', 'bottom']}>
      <Title kicker="Export">Sync with your computer</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>{copy.syncFolderIntro}</Text>
        <Text style={s.body}>
          On this phone: it writes its screen time there as files and reads your other devices’
          files, so Today and Trends can show all devices.
        </Text>
        <Text style={s.body}>
          On your Mac: install screentime.md, open Devices &amp; sync, and choose the same folder.
        </Text>
        <Text style={[s.small, { color: color.muted }]}>
          No account needed. With a folder, the files move only through the folder you pick. With
          screentime.md Cloud below, they move end-to-end encrypted.
        </Text>
      </Card>

      <CloudSection busy={busy} run={run} onProgress={onProgress} />

      {!!folderError && (
        <View style={{ gap: 8 }} testID="sync-folder-error">
          <Banner tone="warn">{`This phone can't open the sync folder: ${folderError}`}</Banner>
          <Button
            label="Choose again"
            testID="sync-choose-again"
            disabled={busy}
            onPress={() => void run(() => chooseSyncFolder(onProgress))}
          />
        </View>
      )}

      <Label>Folder</Label>
      <Card padded={false}>
        <Row
          first
          title={
            sampleMode
              ? 'Sample folder'
              : state.folderId
                ? state.folderName || 'Selected folder'
                : 'Not chosen'
          }
          hint={
            on
              ? state.viewOnly
                ? 'This phone reads your other devices from it'
                : 'This phone writes to screentime.md/devices/ inside it'
              : 'Choose a folder to start'
          }
          testID="sync-folder"
        />
        <Row
          title="This phone"
          hint={state.deviceName || 'Named after Screen Time on first sync'}
          testID="sync-device"
          {...(ownChoices().candidates.length > 1 || ownChoices().chosen
            ? {
                right: <Text style={[s.small, { color: color.accent }]}>Change</Text>,
                onPress: () => router.push('/which-iphone'),
              }
            : {})}
        />
        <Row
          title="Last sync"
          hint={
            state.lastError
              ? state.lastError
              : state.viewOnly
                ? copy.viewOnlyRow
                : state.days
                  ? `${state.days} days written${state.backfilledAt ? ` · history: ${state.backfillDays} days` : ''}`
                  : ''
          }
          right={
            <Text style={[s.body, mono]} testID="sync-last">
              {ago(state.lastSyncAt)}
            </Text>
          }
        />
      </Card>

      {on && (
        <>
          <Label>Other devices in the folder</Label>
          <Card padded={false}>
            {rows.active.length ? (
              rows.active.map((d, i) => {
                const kind =
                  d.viewOnly?.model || (platformName[d.info.platform] ?? d.info.platform);
                const h = d.day ? syncHealth(d.day.updatedAt, now) : null;
                return (
                  <Row
                    key={d.id}
                    first={i === 0}
                    title={d.label}
                    hint={[
                      d.nickname ? d.info.name : '',
                      kind,
                      d.viewOnly
                        ? `reads only · seen ${agoMs(Math.max(0, now - Date.parse(d.viewOnly.seenAt)))}`
                        : (h?.label ?? 'files deleted'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    testID={`sync-seen-${d.id}`}
                    onPress={() => router.push({ pathname: '/device', params: { id: d.id } })}
                    right={
                      d.viewOnly ? (
                        <Badge>View only</Badge>
                      ) : h ? (
                        <Badge tone={h.state === 'fresh' ? 'good' : 'warn'}>
                          {h.state === 'fresh'
                            ? 'Up to date'
                            : h.state === 'never'
                              ? 'Never'
                              : 'Stale'}
                        </Badge>
                      ) : (
                        <Badge>No files</Badge>
                      )
                    }
                  />
                );
              })
            ) : (
              <View style={{ padding: 14, gap: 4 }} testID="sync-waiting">
                <Text style={{ fontSize: 15, fontWeight: '500', color: color.ink }}>
                  Waiting for your Mac…
                </Text>
                <Text style={s.small}>
                  {folderError
                    ? 'Choose the folder again to see your other devices.'
                    : copy.waitingForMac}
                </Text>
              </View>
            )}
          </Card>
          <Text style={s.small}>Tap a device to rename it, archive it or delete its files.</Text>
          {!!rows.archived.length && (
            <>
              <Label>Archived devices</Label>
              <Card padded={false}>
                {rows.archived.map((d, i) => (
                  <Row
                    key={d.id}
                    first={i === 0}
                    title={d.label}
                    hint="Hidden from your views. Its files are kept."
                    testID={`sync-archived-${d.id}`}
                    onPress={() => router.push({ pathname: '/device', params: { id: d.id } })}
                  />
                ))}
              </Card>
            </>
          )}
          {!!others?.pending && (
            <Text style={s.small} testID="sync-pending">
              {others.pending} {others.pending === 1 ? 'file is' : 'files are'} still downloading
              from iCloud. They show up once downloaded.
            </Text>
          )}
          {!!others?.invalid && (
            <Text style={s.small} testID="sync-invalid">
              {others.invalid} {others.invalid === 1 ? 'file' : 'files'} in the folder could not be
              read and {others.invalid === 1 ? 'is' : 'are'} skipped.
            </Text>
          )}

          <Label>When the phone also reports your Mac</Label>
          <Segmented
            label="Duplicate devices"
            value={p.duplicates}
            onChange={(v) => updatePrefs({ duplicates: v })}
            options={[
              { value: 'computer', label: "Mac's own" },
              { value: 'phone', label: "Phone's copy" },
              { value: 'both', label: 'Show both' },
            ]}
          />
          <Text style={s.small}>
            {p.duplicates === 'computer'
              ? "Screen Time on this phone can include your Mac. Its exact sessions from the Mac's own files are used and the phone's copy is left out."
              : p.duplicates === 'phone'
                ? "The phone's Screen Time copy of your Mac is used; the Mac's own files are left out."
                : 'Both copies are listed separately, and the copy is never added to the total twice.'}
          </Text>
        </>
      )}

      {!!progress && (
        <Banner>
          <Text testID="sync-progress">{progress}</Text>
        </Banner>
      )}
      {message && (
        <Banner tone={message.tone}>
          <Text testID="sync-message">{message.text}</Text>
        </Banner>
      )}

      <View style={{ gap: 10 }}>
        <Button
          label={
            cloud ? 'Use a folder instead' : state.folderId ? 'Change folder' : 'Choose sync folder'
          }
          kind={state.folderId ? 'outline' : 'primary'}
          disabled={busy || sampleMode}
          testID="sync-choose"
          onPress={() => void run(() => chooseSyncFolder(onProgress))}
        />
        {state.folderId ? (
          <Button
            label={busy ? 'Syncing…' : 'Sync now'}
            disabled={busy}
            testID="sync-now"
            onPress={() => void run(syncNow)}
          />
        ) : null}
        {state.folderId ? (
          <Button
            label="Sync full history"
            kind="outline"
            disabled={busy}
            testID="sync-history"
            onPress={() => void run(() => syncHistory(onProgress))}
          />
        ) : null}
        {state.folderId && !cloud ? (
          <Button
            label="Stop syncing"
            kind="outline"
            disabled={busy}
            testID="sync-stop"
            onPress={() => {
              void stopSync().then(() => {
                setOthers(null);
                setMessage({
                  tone: 'good',
                  text: 'This phone no longer writes to the folder. Files already there stay.',
                });
              });
            }}
          />
        ) : null}
        <Button label="Done" kind="outline" testID="sync-done" onPress={() => router.back()} />
      </View>
      <Text style={[s.small, { color: color.muted }]}>
        {sampleMode
          ? 'Sample data: the Mac above is fictional and nothing is written.'
          : `The first sync writes up to ${backfillMax} days of history. After that it syncs the last 7 days when the app opens (at most every 10 minutes) and when ${copy.backgroundOS} gives the app background time, which ${copy.backgroundOS} decides.`}
      </Text>
    </Screen>
  );
}
