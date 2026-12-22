import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  Badge,
  Banner,
  Button,
  Card,
  Columns,
  Screen,
  Title,
  color,
  s,
  useLayout,
} from '../../ui/kit.js';
import { useAutomationStates, useHistory, useSettings } from '../../ui/hooks.js';
import { useLocalSearchParams } from 'expo-router';
import { retryEntry } from '../../../client/background.js';
import { historyAutomationId, updateAutomation } from '../../../client/store.js';
import { MyselfFix } from '../../ui/myselfmd.js';
import { failedCount, nextRun } from '../../../core/automations.js';
import { automationSentence, automationTitle } from '../../ui/automations.js';
import { rangeLabel, whenLabel } from '../../ui/time.js';

const kinds = {
  manual: 'Manual',
  scheduled: 'Scheduled',
  retry: 'Retry',
  refresh: 'Refresh',
  first: 'First note',
  backfill: 'History',
};
const tones = /** @type {const} */ ({
  done: 'good',
  partial: 'accent',
  failed: 'warn',
  skipped: 'plain',
});
const labels = { done: 'Done', partial: 'Partial', failed: 'Failed', skipped: 'Skipped' };

export default function HistoryScreen() {
  const all = useHistory();
  const settings = useSettings();
  const states = useAutomationStates();
  // Runs of one automation ("All runs" on its detail), of Export once, or all of them.
  const params = useLocalSearchParams();
  const [filter, setFilter] = useState(
    typeof params.automation === 'string' ? params.automation : 'all',
  );
  useEffect(() => {
    if (typeof params.automation === 'string') setFilter(params.automation);
  }, [params.automation]);
  const entries =
    filter === 'all' ? all : all.filter((e) => (historyAutomationId(e) ?? 'once') === filter);
  const picked = settings.automations.filter((a) => filter === 'all' || a.id === filter);
  const chips = [
    { id: 'all', label: 'All' },
    ...settings.automations.map((a) => ({ id: a.id, label: automationTitle(a) })),
    ...(all.some((e) => historyAutomationId(e) === null)
      ? [{ id: 'once', label: 'Export once' }]
      : []),
  ];
  // undefined = the newest entry is open, so a new export shows its details.
  const [chosen, setOpen] = useState(/** @type {string|null|undefined} */ (undefined));
  const open = chosen === undefined ? (entries[0]?.id ?? null) : chosen;
  const [retrying, setRetrying] = useState(/** @type {string|null} */ (null));
  const [message, setMessage] = useState('');
  const failedDays = failedCount(picked, states);
  const next = nextRun(picked, Date.now());
  const lastRun = entries.find((e) => e.kind !== 'refresh')?.at ?? null;
  // A wide iPad shows the list and the chosen run side by side; a phone opens runs in place.
  const { columns } = useLayout();
  const shown = columns ? (entries.find((e) => e.id === open) ?? entries[0] ?? null) : null;

  /** The automation a run belongs to, by its current name; null for Export once.
   * @param {import('../../../client/store.js').HistoryEntry} e */
  const runName = (e) => {
    const id = historyAutomationId(e);
    if (!id) return null;
    const a = settings.automations.find((x) => x.id === id);
    return a ? automationTitle(a) : e.automation || 'Removed automation';
  };

  /** What a Sign in from this run connects: its automation, or Export once.
   * @param {import('../../../client/store.js').HistoryEntry} e */
  const fixProfile = (e) => {
    const id = historyAutomationId(e);
    const a = id ? settings.automations.find((x) => x.id === id) : null;
    if (id && !a) return null;
    return a
      ? { id: a.id, name: automationTitle(a), schedule: automationSentence(a) }
      : { id: 'once', name: 'Export once', schedule: 'By hand' };
  };

  /** @param {import('../../../client/store.js').HistoryEntry} entry */
  const retry = async (entry) => {
    setRetrying(entry.id);
    setMessage('');
    try {
      await retryEntry(entry);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The retry failed.');
    } finally {
      setRetrying(null);
    }
  };

  /** What a run did, under its row on a phone or in the detail pane on an iPad.
   * @param {import('../../../client/store.js').HistoryEntry} e */
  const details = (e) => (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13, lineHeight: 19, color: color.text2 }}>{e.message}</Text>
      <Text style={s.small}>{whenLabel(e.at)}</Text>
      {e.status === 'failed' && (
        <View style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 8 }}>
          <MyselfFix
            entry={e}
            profile={fixProfile(e)}
            onConnected={(x) => {
              const id = historyAutomationId(e);
              if (id)
                updateAutomation(id, (v) => ({
                  ...v,
                  destination: { ...v.destination, account: x.email },
                }));
            }}
            testID="history-fix"
          />
          <Button
            kind="outline"
            label={retrying === e.id ? 'Retrying…' : 'Retry now'}
            disabled={retrying !== null}
            onPress={() => void retry(e)}
          />
        </View>
      )}
    </View>
  );

  return (
    <Screen testID="screen-history" grid>
      <Title>History</Title>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Summary label="Last run" value={lastRun ? whenLabel(lastRun) : '—'} />
        <Summary label="Next run" value={next === null ? 'Off' : whenLabel(next)} />
        <Summary
          label="Needs retry"
          value={failedDays ? `${failedDays} ${failedDays === 1 ? 'day' : 'days'}` : 'None'}
          tone={failedDays ? color.warn : undefined}
        />
      </View>
      {chips.length > 2 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
          accessibilityRole="tablist"
        >
          {chips.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => setFilter(c.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === c.id }}
              testID={`history-filter-${c.id}`}
              style={{
                paddingHorizontal: 12,
                minHeight: 32,
                borderRadius: 999,
                justifyContent: 'center',
                backgroundColor: filter === c.id ? color.ink : color.faint,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '600',
                  color: filter === c.id ? '#fff' : color.text2,
                }}
              >
                {c.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {!!message && <Banner tone="warn">{message}</Banner>}
      {entries.length ? (
        <Columns spans={[5, 7]}>
          <Card padded={false}>
            {entries.map((e, i) => (
              <View key={e.id} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: color.faint }}>
                <Pressable
                  onPress={() => setOpen(columns ? e.id : open === e.id ? null : e.id)}
                  accessibilityRole="button"
                  accessibilityState={
                    columns ? { selected: shown?.id === e.id } : { expanded: open === e.id }
                  }
                  testID={`history-${i}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    backgroundColor: shown?.id === e.id ? color.accentSoft : undefined,
                  }}
                >
                  <Badge tone={tones[e.status]}>{labels[e.status]}</Badge>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 15, fontWeight: '500', color: color.ink }}>
                      {rangeLabel(e.dates)}
                    </Text>
                    <Text style={s.small} numberOfLines={1}>
                      {filter === 'all' && runName(e) ? `${runName(e)} · ` : ''}
                      {kinds[e.kind]} ·{' '}
                      {e.formats.map((f) => (f === 'md' ? 'Markdown' : f.toUpperCase())).join(', ')}{' '}
                      → {e.destination}
                    </Text>
                  </View>
                  <Text style={s.small}>
                    {new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </Text>
                </Pressable>
                {!columns && open === e.id && (
                  <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>{details(e)}</View>
                )}
              </View>
            ))}
          </Card>
          {shown && (
            <View testID="history-detail">
              <Card style={{ gap: 12 }}>
                <View
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}
                  accessible
                  accessibilityLabel={`${kinds[shown.kind]}, ${rangeLabel(shown.dates)}, ${labels[shown.status]}`}
                  testID="history-detail-head"
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={s.small}>{kinds[shown.kind]}</Text>
                    <Text style={{ fontSize: 22, fontWeight: '700', color: color.ink }}>
                      {rangeLabel(shown.dates)}
                    </Text>
                  </View>
                  <Badge tone={tones[shown.status]}>{labels[shown.status]}</Badge>
                </View>
                {details(shown)}
              </Card>
            </View>
          )}
        </Columns>
      ) : (
        <Card style={{ gap: 6 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>No exports yet</Text>
          <Text style={s.small}>
            Run an export from the Export tab, or turn on scheduled exports.
          </Text>
        </Card>
      )}
      <Text style={s.small}>
        History keeps dates, formats and file counts only — never your usage values.
      </Text>
    </Screen>
  );
}

/** @param {{label:string,value:string,tone?:string|undefined}} props */
function Summary({ label, value, tone }) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#fff',
        borderWidth: 1,
        borderColor: color.line,
        borderRadius: 12,
        padding: 10,
        gap: 2,
      }}
    >
      <Text style={{ fontSize: 11, color: color.muted }}>{label}</Text>
      <Text style={{ fontSize: 13, fontWeight: '600', color: tone ?? color.ink }} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}
