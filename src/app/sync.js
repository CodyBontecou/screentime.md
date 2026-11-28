import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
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
import { usePrefs, useSyncState } from '../ui/hooks.js';
import {
  backfillMax,
  chooseSyncFolder,
  stopSync,
  syncHistory,
  syncNow,
} from '../../client/sync.js';
import { readOtherDevices } from '../../client/devices.js';
import { syncState } from '../../client/sync-state.js';
import { ownChoices } from '../../client/own.js';
import { updatePrefs } from '../../client/prefs.js';
import { syncBackgroundTask } from '../../client/background.js';
import { today } from '../../client/data.js';
import { sampleMode } from '../../client/env.js';
import { seenDevices, viewOnlyDevices } from '../../core/multi-device.js';
import { ago as agoMs, syncHealth } from '../../core/insights.js';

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

  /** @param {()=>Promise<{written:number,folder:string}>} work */
  const run = async (work) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await work();
      setMessage({
        tone: 'good',
        text: syncState().viewOnly
          ? `Read your other devices from ${r.folder}. This iPhone can't share its own Screen Time, so it writes no days.`
          : `Wrote ${r.written} ${r.written === 1 ? 'day' : 'days'} to ${r.folder}.`,
      });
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

  const devices = seenDevices(others?.latest ?? [], state.deviceId);
  const viewOnly = viewOnlyDevices(
    others?.settings ?? [],
    (others?.latest ?? []).map((d) => d.device.id),
    { id: state.deviceId, name: state.deviceName },
  );
  const now = Date.now();
  const folderError = others?.folderError ?? '';
  const on = !!state.folderId || sampleMode;

  return (
    <Screen testID="screen-sync" edges={['top', 'bottom']}>
      <Title kicker="Export">Sync with your computer</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Pick a folder that also syncs to your Mac. iCloud Drive works best: create a folder there
          (for example “screentime.md sync”) and choose it here.
        </Text>
        <Text style={s.body}>
          On this phone: it writes its screen time there as files and reads your other devices’
          files, so Today and Trends can show all devices.
        </Text>
        <Text style={s.body}>
          On your Mac: install screentime.md, open Devices &amp; sync, and choose the same folder.
        </Text>
        <Text style={[s.small, { color: color.muted }]}>
          No account and no screentime.md server: the files move only through the folder you pick.
        </Text>
      </Card>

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
                ? 'View only: this iPhone has no Screen Time data access'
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
            {devices.length || viewOnly.length ? (
              [
                ...devices.map((d, i) => {
                  const h = syncHealth(d.updatedAt, now);
                  return (
                    <Row
                      key={d.device.id}
                      first={i === 0}
                      title={d.device.name}
                      hint={`${platformName[d.device.platform] ?? d.device.platform} · ${h.label}`}
                      testID={`sync-seen-${d.device.id}`}
                      right={
                        <Badge tone={h.state === 'fresh' ? 'good' : 'warn'}>
                          {h.state === 'fresh'
                            ? 'Up to date'
                            : h.state === 'never'
                              ? 'Never'
                              : 'Stale'}
                        </Badge>
                      }
                    />
                  );
                }),
                // Phones without Screen Time data access: they read the folder but write no days.
                ...viewOnly.map((a, i) => (
                  <Row
                    key={a.info.id}
                    first={!devices.length && i === 0}
                    title={a.info.name}
                    hint={`${a.model || (platformName[a.info.platform] ?? a.info.platform)} · reads only · seen ${agoMs(Math.max(0, now - Date.parse(a.seenAt)))}`}
                    testID={`sync-seen-${a.info.id}`}
                    right={<Badge>View only</Badge>}
                  />
                )),
              ]
            ) : (
              <View style={{ padding: 14, gap: 4 }} testID="sync-waiting">
                <Text style={{ fontSize: 15, fontWeight: '500', color: color.ink }}>
                  Waiting for your Mac…
                </Text>
                <Text style={s.small}>
                  {folderError
                    ? 'Choose the folder again to see your other devices.'
                    : 'Install screentime.md on your Mac and choose the same folder. Its files appear here once iCloud has synced them.'}
                </Text>
              </View>
            )}
          </Card>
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
          label={state.folderId ? 'Change folder' : 'Choose sync folder'}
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
        {state.folderId ? (
          <Button
            label="Stop syncing"
            kind="outline"
            disabled={busy}
            testID="sync-stop"
            onPress={() => {
              stopSync();
              setOthers(null);
              setMessage({
                tone: 'good',
                text: 'This phone no longer writes to the folder. Files already there stay.',
              });
            }}
          />
        ) : null}
        <Button label="Done" kind="outline" testID="sync-done" onPress={() => router.back()} />
      </View>
      <Text style={[s.small, { color: color.muted }]}>
        {sampleMode
          ? 'Sample data: the Mac above is fictional and nothing is written.'
          : `The first sync writes up to ${backfillMax} days of history. After that it syncs the last 7 days when the app opens (at most every 10 minutes) and when iOS gives the app background time, which iOS decides.`}
      </Text>
    </Screen>
  );
}
