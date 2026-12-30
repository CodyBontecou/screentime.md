import { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Badge,
  Banner,
  Button,
  Card,
  Col,
  Columns,
  Row,
  Screen,
  Segmented,
  Title,
  color,
  mono,
  useLayout,
} from '../../ui/kit.js';
import {
  useCombined,
  useDays,
  useDemo,
  useEntitlement,
  usePrefs,
  useScheduleState,
  useSettings,
} from '../../ui/hooks.js';
import { exportScope } from '../../ui/scope.js';
import { clock } from '../../ui/time.js';
import { combinedMarkdown } from '../../../core/combined.js';
import { markdown } from '../../../core/format.js';
import { cadenceLabel } from '../../../core/schedule.js';
import { addDays, today } from '../../../client/data.js';
import { runExport, ProRequiredError } from '../../../client/exporter.js';
import { copy } from '../../../client/platform.js';
import { syncState } from '../../../client/sync.js';

const formatNames = { md: 'Markdown', json: 'JSON', csv: 'CSV' };

export default function ExportScreen() {
  // A wide iPad has room beside the rows, so it also previews yesterday's note.
  const { columns } = useLayout();
  const settings = useSettings();
  const [sync, setSync] = useState(syncState());
  useFocusEffect(useCallback(() => setSync(syncState()), []));
  const ent = useEntitlement();
  useScheduleState();
  const [range, setRange] = useState(/** @type {'yesterday'|'week'|'custom'} */ ('yesterday'));
  const [customDays, setCustomDays] = useState(3);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(/** @type {{tone:'good'|'warn',text:string}|null} */ (null));
  const yesterday = addDays(today(), -1);
  const p = usePrefs();
  // Demo data is never written.
  const demo = useDemo();
  const { scope } = exportScope({ sync, demo, chosen: p.exportScope });
  const dates = useMemo(() => {
    const n = range === 'yesterday' ? 1 : range === 'week' ? 7 : customDays;
    return Array.from({ length: n }, (_, i) => addDays(yesterday, -(n - 1 - i)));
  }, [range, customDays, yesterday]);
  const formatsOn = /** @type {('md'|'json'|'csv')[]} */ (['md', 'json', 'csv']).filter(
    (f) => settings.formats[f],
  );
  const dest = settings.destination;
  const server = dest.kind === 'endpoint';
  const noFormat = !formatsOn.length && !server;
  const sc = settings.schedule;
  const goals =
    p.weekly || p.goals.dailyMinutes !== null || Object.keys(p.goals.categories).length > 0;

  const run = async () => {
    if (demo) return;
    setBusy(true);
    setResult(null);
    try {
      const entry = await runExport(dates, 'manual');
      setResult({ tone: entry.status === 'skipped' ? 'warn' : 'good', text: entry.message });
    } catch (error) {
      if (error instanceof ProRequiredError) router.push('/paywall?from=export');
      else
        setResult({
          tone: 'warn',
          text: error instanceof Error ? error.message : 'The export failed.',
        });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      testID="screen-export"
      grid
      footer={
        <View style={{ gap: 10 }}>
          {result && <Banner tone={result.tone}>{result.text}</Banner>}
          {demo && (
            <Banner tone="warn" testID="export-demo-note">
              Demo data isn't exported.
            </Banner>
          )}
          <Button
            label={busy ? 'Exporting…' : noFormat ? 'Choose a format' : 'Export'}
            onPress={() => void run()}
            disabled={demo || busy || noFormat}
            testID="export-run"
          />
        </View>
      }
    >
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}
      >
        <Title>Export</Title>
        <Pressable
          onPress={() => router.push(ent.pro ? '/pro' : '/paywall?from=export')}
          accessibilityRole="button"
          testID="pro-chip"
          style={{ paddingBottom: 6 }}
        >
          <Badge tone={ent.pro ? 'good' : 'accent'}>{ent.pro ? 'Pro' : 'Get Pro'}</Badge>
        </Pressable>
      </View>

      <Columns spans={[7, 5]}>
        <Col>
          <Segmented
            label="Date range"
            value={range}
            onChange={(v) => {
              setResult(null);
              setRange(v);
            }}
            options={[
              { value: 'yesterday', label: 'Yesterday' },
              { value: 'week', label: 'Last 7 days' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          {range === 'custom' && (
            <Card
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={{ fontSize: 15, color: color.ink }}>
                {customDays === 1 ? 'Last day' : `Last ${customDays} days`}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Stepper
                  icon="remove"
                  label="Fewer days"
                  onPress={() => setCustomDays((d) => Math.max(1, d - 1))}
                />
                <Stepper
                  icon="add"
                  label="More days"
                  onPress={() => setCustomDays((d) => Math.min(31, d + 1))}
                />
              </View>
            </Card>
          )}

          <Card padded={false}>
            <Row
              first
              icon="folder-outline"
              title={
                server
                  ? 'Your own server'
                  : dest.kind === 'documents'
                    ? copy.onThisPhone
                    : dest.folderName || 'Choose a folder'
              }
              onPress={() => router.push('/destination')}
              testID="destination-row"
            />
            {!server && (
              <Row
                icon="document-text-outline"
                title={formatsOn.map((f) => formatNames[f]).join(', ') || 'Choose a format'}
                onPress={() => router.push('/export-settings')}
                testID="formats-row"
              />
            )}
          </Card>

          <Card padded={false}>
            <Row
              first
              icon="time-outline"
              title={
                sc.enabled
                  ? `${sc.repeat === 'daily' ? 'Daily' : cadenceLabel(sc)} at ${clock(sc.minuteOfDay)}`
                  : 'Scheduled exports'
              }
              value={sc.enabled ? '' : ent.pro ? 'Off' : 'Pro'}
              onPress={() => router.push(ent.pro ? '/schedule' : '/paywall?from=schedule')}
              testID="schedule-row"
            />
            <Row
              icon="laptop-outline"
              title="Sync with your Mac"
              value={sync.folderId ? 'On' : ''}
              onPress={() => router.push('/sync')}
              testID="sync-row"
            />
            <Row
              icon="disc-outline"
              title="Goals"
              value={goals ? 'On' : ''}
              onPress={() => router.push('/nudges')}
              testID="nudges-row"
            />
            <Row
              icon="settings-outline"
              title="Settings"
              onPress={() => router.push('/export-settings')}
              testID="export-settings-row"
            />
          </Card>
        </Col>
        {columns && !server && <NotePreview date={yesterday} all={scope === 'all'} />}
      </Columns>
    </Screen>
  );
}

/** Yesterday's note as it would be written. @param {{date:string,all:boolean}} props */
function NotePreview({ date, all }) {
  const { include, destination: dest } = useSettings();
  const own = useDays(date, 1);
  const combined = useCombined(date, 1, all).data?.combined[0];
  const generatedAt = new Date().toISOString();
  const note =
    all && combined
      ? combinedMarkdown(combined, generatedAt)
      : own.data
        ? markdown({
            date,
            apps: own.data.apps[0] ?? null,
            websites: own.data.websites[0] ?? null,
            include,
            partial: false,
            generatedAt,
            platform: Platform.OS,
          })
        : '';
  if (!note) return null;
  return (
    <View style={{ backgroundColor: color.ink, borderRadius: 14, padding: 14, gap: 6 }}>
      <Text style={[mono, { fontSize: 11, color: '#a8a8a8' }]}>
        {`${dest.subfolder ? `${dest.subfolder}/` : ''}${date}.md`}
      </Text>
      <Text
        style={[mono, { fontSize: 11, lineHeight: 16, color: '#f2f2f2' }]}
        numberOfLines={40}
        testID="export-preview"
      >
        {note}
      </Text>
    </View>
  );
}

/** @param {{icon:string,label:string,onPress:()=>void}} props */
function Stepper({ icon, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: color.faint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={/** @type {any} */ (icon)} size={18} color={color.ink} />
    </Pressable>
  );
}
