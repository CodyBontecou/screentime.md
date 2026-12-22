import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Label,
  Row,
  Screen,
  Title,
  TopLink,
  color,
  s,
} from '../../ui/kit.js';
import { useAutomationStates, useHistory, useSettings } from '../../ui/hooks.js';
import { automationSentence, automationTitle } from '../../ui/automations.js';
import { destinationLabel } from '../../ui/export-options.js';
import { rangeLabel, whenLabel } from '../../ui/time.js';
import { historyAutomationId, removeAutomation, updateAutomation } from '../../../client/store.js';
import { disconnectMyself } from '../../../client/myselfmd.js';
import { MyselfFix, useMyselfAccount } from '../../ui/myselfmd.js';
import {
  retryEntry,
  runAutomationNow,
  setAutomationEnabled,
  syncBackgroundTask,
} from '../../../client/background.js';
import { ProRequiredError } from '../../../client/exporter.js';
import { stateOf } from '../../../core/automations.js';
import { failedDays, nextOccurrence } from '../../../core/schedule.js';

const tones = /** @type {const} */ ({
  done: 'good',
  partial: 'accent',
  failed: 'warn',
  skipped: 'plain',
});
const labels = { done: 'Done', partial: 'Partial', failed: 'Failed', skipped: 'Skipped' };
const kinds = {
  manual: 'Run now',
  scheduled: 'Scheduled',
  retry: 'Retry',
  refresh: 'Refresh',
  first: 'First note',
  backfill: 'History',
};

/** One automation: what it does, Run now, Pause, its next run and recent runs, Remove. */
export default function AutomationScreen() {
  const params = useLocalSearchParams();
  const id = typeof params.id === 'string' ? params.id : '';
  const settings = useSettings();
  const states = useAutomationStates();
  const entries = useHistory();
  const a = settings.automations.find((x) => x.id === id) ?? null;
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));
  const [message, setMessage] = useState(
    /** @type {{tone:'good'|'warn',text:string}|null} */ (null),
  );
  const [removing, setRemoving] = useState(false);
  const myself = a?.destination.kind === 'myselfmd';
  const account = useMyselfAccount({
    profileId: id,
    email: a && myself ? a.destination.account : '',
  });

  if (!a)
    return (
      <Screen testID="screen-automation" edges={['top', 'bottom']} inTabs={false}>
        <TopLink label="Export" chevron onPress={() => router.back()} />
        <Text style={s.small}>This automation was removed.</Text>
      </Screen>
    );

  const title = automationTitle(a);
  const state = stateOf(states, a.id);
  const retries = failedDays(state);
  const next = nextOccurrence(a.schedule, Date.now());
  const other = settings.automations.find((x) => x.id !== a.id);
  const others = other ? automationTitle(other) : '';
  const runs = entries.filter((e) => historyAutomationId(e) === a.id).slice(0, 5);

  /** @param {string} key @param {()=>Promise<unknown>} work */
  const act = async (key, work) => {
    setBusy(key);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      if (error instanceof ProRequiredError) router.push('/paywall?from=schedule');
      else
        setMessage({
          tone: 'warn',
          text: error instanceof Error ? error.message : 'That didn’t work.',
        });
    } finally {
      setBusy(null);
    }
  };
  const runNow = () =>
    act('run', async () => {
      const entry = await runAutomationNow(a.id);
      setMessage({ tone: entry.status === 'skipped' ? 'warn' : 'good', text: entry.message });
    });
  const pause = () =>
    act('pause', async () => {
      const warning = await setAutomationEnabled(a.id, !a.schedule.enabled);
      if (warning) setMessage({ tone: 'warn', text: warning });
    });
  const remove = async () => {
    setRemoving(false);
    // The days already sent stay in the myself.md account.
    if (myself) await disconnectMyself(a.id);
    removeAutomation(a.id);
    await syncBackgroundTask().catch(() => '');
    router.back();
  };

  return (
    <Screen testID="screen-automation" edges={['top', 'bottom']} inTabs={false}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <TopLink label="Export" chevron onPress={() => router.back()} testID="automation-back" />
        <TopLink
          label="Edit"
          align="right"
          onPress={() => router.push(`/automation/edit?id=${a.id}`)}
          testID="automation-edit"
        />
      </View>
      <Title>{title}</Title>
      <Text
        style={{ fontSize: 15, lineHeight: 21, color: color.text2 }}
        testID="automation-sentence"
      >
        {automationSentence(a)}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            label={busy === 'run' ? 'Running…' : 'Run now'}
            onPress={() => void runNow()}
            disabled={busy !== null}
            testID="automation-run"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            kind="outline"
            label={a.schedule.enabled ? 'Pause' : 'Resume'}
            onPress={() => void pause()}
            disabled={busy !== null}
            testID="automation-pause"
          />
        </View>
      </View>
      {message && <Banner tone={message.tone === 'good' ? 'good' : 'warn'}>{message.text}</Banner>}

      <Card padded={false}>
        {myself ? (
          <Row
            first
            title="myself.md"
            hint={[account.email, account.error || account.used].filter(Boolean).join(' · ')}
            testID="automation-myselfmd"
            right={
              account.openUrl ? (
                <Button
                  kind="quiet"
                  label="Storage"
                  onPress={() => void Linking.openURL(account.openUrl)}
                  testID="automation-myselfmd-storage"
                />
              ) : undefined
            }
          />
        ) : (
          <Row first title="Destination" hint={destinationLabel(a.destination)} />
        )}
        <Row
          title="Next run"
          hint={
            a.schedule.enabled && next !== null
              ? `${whenLabel(next)}${retries.length ? ` · retries ${retries.length === 1 ? 'one day' : `${retries.length} days`}` : ''}`
              : 'Paused'
          }
          testID="automation-next"
        />
      </Card>

      <Label>Recent runs</Label>
      {runs.length ? (
        <Card padded={false}>
          {runs.map((e, i) => (
            <View
              key={e.id}
              testID={`automation-run-${i}`}
              style={{
                padding: 14,
                gap: 6,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: color.faint,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Badge tone={tones[e.status]}>{labels[e.status]}</Badge>
                <Text style={{ flex: 1, fontSize: 15, fontWeight: '500', color: color.ink }}>
                  {rangeLabel(e.dates)}
                </Text>
                <Text style={s.small}>{whenLabel(e.at)}</Text>
              </View>
              <Text style={s.small}>{kinds[e.kind]}</Text>
              <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>{e.message}</Text>
              {e.status === 'failed' && (
                <View style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 8 }}>
                  <MyselfFix
                    entry={e}
                    profile={{ id: a.id, name: title, schedule: automationSentence(a) }}
                    openUrl={account.openUrl}
                    onConnected={(x) =>
                      updateAutomation(a.id, (v) => ({
                        ...v,
                        destination: { ...v.destination, account: x.email },
                      }))
                    }
                    testID={`automation-fix-${i}`}
                  />
                  <Button
                    kind="outline"
                    label={busy === e.id ? 'Retrying…' : 'Retry now'}
                    disabled={busy !== null}
                    onPress={() => void act(e.id, () => retryEntry(e))}
                    testID={`automation-retry-${i}`}
                  />
                </View>
              )}
            </View>
          ))}
        </Card>
      ) : (
        <Text style={s.small}>No runs yet.</Text>
      )}
      <Button
        kind="quiet"
        label="All runs in History"
        onPress={() => router.navigate({ pathname: '/history', params: { automation: a.id } })}
        testID="automation-history"
      />
      <Button
        kind="quiet"
        label="Remove automation"
        onPress={() => setRemoving(true)}
        testID="automation-remove"
      />
      <ConfirmDialog
        visible={removing}
        title={`Remove “${title}”?`}
        body={
          myself
            ? `This automation stops.${others ? ` Your other automations, like ${others}, keep running.` : ''} Days already sent stay in your myself.md account. To delete them, go to myself.md › Apps and storage.`
            : `This automation stops.${settings.automations.length > 1 ? ' Your other automations keep running.' : ''} Files and days it already exported stay where they are.`
        }
        confirm="Remove automation"
        destructive
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(false)}
        testID="automation-remove-dialog"
      />
    </Screen>
  );
}
