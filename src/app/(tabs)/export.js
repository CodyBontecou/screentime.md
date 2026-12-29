import { useCallback, useMemo, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Badge,
  Banner,
  Button,
  Card,
  Col,
  Columns,
  Label,
  Screen,
  Segmented,
  Title,
  color,
  mono,
  s,
  useLayout,
} from '../../ui/kit.js';
import {
  useCombined,
  useDays,
  useDemo,
  useEntitlement,
  usePlaceSettings,
  usePrefs,
  useAutomationStates,
  useHistory,
  useSettings,
} from '../../ui/hooks.js';
import { ExportOptions } from '../../ui/export-options.js';
import { automationLine, automationTitle } from '../../ui/automations.js';
import { SharingSwitch } from '../../ui/milestones.js';
import { copy } from '../../../client/platform.js';
import { updatePrefs } from '../../../client/prefs.js';
import { sampleMode } from '../../../client/env.js';
import { combinedMarkdown } from '../../../core/combined.js';
import { addDays, today } from '../../../client/data.js';
import { historyAutomationId, updateSettings } from '../../../client/store.js';
import { runExport, ProRequiredError } from '../../../client/exporter.js';
import { syncState } from '../../../client/sync.js';
import { markdown } from '../../../core/format.js';
import { nextOccurrence } from '../../../core/schedule.js';
import { maxAutomations } from '../../../core/settings.js';
import { whenLabel } from '../../ui/time.js';
import { wheredayIcon } from '../../ui/places.js';

export default function ExportScreen() {
  // On a wide iPad the preview has a column of its own, so it shows more of the note.
  const { columns } = useLayout();
  const settings = useSettings();
  const [sync, setSync] = useState(syncState());
  useFocusEffect(useCallback(() => setSync(syncState()), []));
  const ent = useEntitlement();
  useAutomationStates();
  const [range, setRange] = useState(/** @type {'yesterday'|'week'|'custom'} */ ('yesterday'));
  const [customDays, setCustomDays] = useState(3);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(/** @type {{tone:'good'|'warn',text:string}|null} */ (null));
  const yesterday = addDays(today(), -1);
  const preview = useDays(yesterday, 1);
  const p = usePrefs();
  const places = usePlaceSettings();
  // Demo data is previewed here but never written, and never mixed with other devices.
  const demo = useDemo();
  const canAll = !demo && (sampleMode || !!sync.folderId);
  const viewOnly = canAll && sync.viewOnly && !sampleMode;
  const scope = viewOnly ? 'all' : canAll ? p.exportScope : 'phone';
  const combinedPreview = useCombined(yesterday, 1, scope === 'all');
  const dates = useMemo(() => {
    const n = range === 'yesterday' ? 1 : range === 'week' ? 7 : customDays;
    return Array.from({ length: n }, (_, i) => addDays(yesterday, -(n - 1 - i)));
  }, [range, customDays, yesterday]);
  const formatsOn = /** @type {('md'|'json'|'csv')[]} */ (['md', 'json', 'csv']).filter(
    (f) => settings.formats[f],
  );
  const dest = settings.destination;
  const entries = useHistory();
  // The newest run of each automation, for its row.
  const lastRuns = useMemo(() => {
    /** @type {Map<string,import('../../../client/store.js').HistoryEntry>} */
    const m = new Map();
    for (const e of entries) {
      const id = historyAutomationId(e);
      if (id && e.kind !== 'refresh' && !m.has(id)) m.set(id, e);
    }
    return m;
  }, [entries]);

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
  const allPreview = combinedPreview.data?.combined[0];
  const previewNote =
    scope === 'all' && allPreview
      ? combinedMarkdown(allPreview, new Date().toISOString())
      : preview.data
        ? markdown({
            date: yesterday,
            apps: preview.data.apps[0] ?? null,
            websites: preview.data.websites[0] ?? null,
            include: settings.include,
            partial: false,
            generatedAt: new Date().toISOString(),
            platform: Platform.OS,
          })
        : '';
  const footer = 'Files are named by date. Exporting a day again follows the file-exists rule.';
  const cta =
    dest.kind === 'myselfmd'
      ? `Export ${dates.length} ${dates.length === 1 ? 'day' : 'days'} to myself.md`
      : !formatsOn.length && dest.kind !== 'endpoint'
        ? 'Choose a format'
        : `Export ${dates.length} ${dates.length === 1 ? 'day' : 'days'}${dest.kind === 'endpoint' ? ' to endpoint' : ` · ${formatsOn.length} ${formatsOn.length === 1 ? 'format' : 'formats'}`}`;

  return (
    <Screen testID="screen-export" grid>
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
          <Label>Automations</Label>
          {settings.automations.length > 0 && (
            <Card padded={false}>
              {settings.automations.map((a, i) => (
                <AutomationRow
                  key={a.id}
                  automation={a}
                  last={lastRuns.get(a.id) ?? null}
                  first={i === 0}
                  index={i}
                />
              ))}
            </Card>
          )}
          <Button
            kind="outline"
            icon="add"
            label="New automation"
            onPress={() => router.push(ent.pro ? '/automation/new' : '/paywall?from=schedule')}
            disabled={settings.automations.length >= maxAutomations}
            testID="automation-new"
          />
          <Text style={s.small}>
            {ent.pro
              ? 'Each automation has its own destination, data, format and schedule, and runs on its own.'
              : 'Automations export on a schedule, each to its own place. A Pro feature.'}
          </Text>

          <Pressable
            onPress={() => router.push('/sync')}
            accessibilityRole="button"
            testID="sync-row"
          >
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: color.accentSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="laptop-outline" size={18} color={color.accentInk} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                  Sync with your computer
                </Text>
                <Text style={{ fontSize: 13, color: color.text2 }}>
                  {sync.folderId
                    ? `To ${sync.folderName || 'your folder'}`
                    : `Show this ${copy.deviceNoun} in the desktop app`}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={color.muted} />
            </Card>
          </Pressable>

          <Pressable
            onPress={() => router.push('/places')}
            accessibilityRole="button"
            testID="places-row"
          >
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Image
                source={wheredayIcon}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: color.line,
                }}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                  Places from Whereday
                </Text>
                <Text style={{ fontSize: 13, color: color.text2 }}>
                  {places.folderId
                    ? `On · a Place column for each hour`
                    : 'Add where each hour happened'}
                </Text>
              </View>
              <Text style={{ fontSize: 14, fontWeight: '500', color: color.accent }}>
                {places.folderId ? 'Settings' : 'Set up'}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={color.muted} />
            </Card>
          </Pressable>

          <Pressable
            onPress={() => router.push('/nudges')}
            accessibilityRole="button"
            testID="nudges-row"
          >
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: color.accentSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="notifications-outline" size={18} color={color.accentInk} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                  Goals & weekly summary
                </Text>
                <Text style={{ fontSize: 13, color: color.text2 }}>
                  {p.weekly ||
                  p.goals.dailyMinutes !== null ||
                  Object.keys(p.goals.categories).length
                    ? 'On'
                    : 'Gentle nudges, off by default'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={color.muted} />
            </Card>
          </Pressable>

          <View style={{ gap: 2, marginTop: 8 }}>
            <Text style={{ fontSize: 20, fontWeight: '700', color: color.ink }}>Export once</Text>
            <Text style={s.small}>A one-off export by hand, outside your automations.</Text>
          </View>
          <Label>Range</Label>
          <Segmented
            label="Date range"
            value={range}
            onChange={setRange}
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
              <Text style={{ fontSize: 15, color: color.ink }}>Last {customDays} days</Text>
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

          <ExportOptions
            value={{ ...settings, scope: p.exportScope }}
            onChange={({ scope: chosen, ...patch }) => {
              if (chosen) updatePrefs({ exportScope: chosen });
              if (Object.keys(patch).length) updateSettings((x) => ({ ...x, ...patch }));
            }}
            locked={!ent.pro}
            onPaywall={() => router.push('/paywall?from=export')}
            onError={(text) => setResult({ tone: 'warn', text })}
            profile={{ id: 'once', name: 'Export once', schedule: 'By hand' }}
          />
        </Col>
        <Col>
          {!!previewNote && dest.kind !== 'endpoint' && dest.kind !== 'myselfmd' && (
            <View style={{ backgroundColor: color.ink, borderRadius: 14, padding: 14, gap: 6 }}>
              <Text
                style={[mono, { fontSize: 11, color: '#a8a8a8' }]}
              >{`${dest.subfolder ? `${dest.subfolder}/` : ''}${yesterday}.md`}</Text>
              <Text
                style={[mono, { fontSize: 11, lineHeight: 16, color: '#f2f2f2' }]}
                numberOfLines={columns ? 40 : 12}
                testID="export-preview"
              >
                {previewNote}
              </Text>
            </View>
          )}

          {result && <Banner tone={result.tone === 'good' ? 'good' : 'warn'}>{result.text}</Banner>}
          {demo && (
            <Banner tone="warn" testID="export-demo-note">
              This preview is built from demo data. Nothing is written to your folder, sent to your
              endpoint or synced while demo is on.
            </Banner>
          )}
          <Button
            label={busy ? 'Exporting…' : cta}
            onPress={() => void run()}
            disabled={demo || busy || (!formatsOn.length && dest.kind !== 'endpoint')}
            testID="export-run"
          />
          <View testID="export-footer" accessible accessibilityLabel={footer}>
            <Text style={[s.small, { textAlign: 'center' }]}>{footer}</Text>
          </View>
          <Label>Privacy</Label>
          <SharingSwitch />
          <Button
            kind="quiet"
            label="Privacy policy"
            onPress={() => router.push('/privacy')}
            testID="export-privacy"
          />
        </Col>
      </Columns>
    </Screen>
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

/** One automation on the Export tab: name, schedule line, its last run; opens its detail.
 * @param {{automation:import('../../../core/settings.js').Automation,last:import('../../../client/store.js').HistoryEntry|null,first:boolean,index:number}} props */
function AutomationRow({ automation: a, last, first, index }) {
  const lastLine = !a.schedule.enabled
    ? 'Paused'
    : last
      ? last.status === 'failed'
        ? `Last run failed: ${last.message}`
        : `Last run ${whenLabel(last.at)}`
      : `Next run ${whenLabel(nextOccurrence(a.schedule, Date.now()))}`;
  return (
    <Pressable
      onPress={() => router.push(`/automation/${a.id}`)}
      accessibilityRole="button"
      testID={`automation-${index}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: color.faint,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
          {automationTitle(a)}
        </Text>
        <Text style={s.small}>{automationLine(a)}</Text>
        <Text
          style={[
            s.small,
            last?.status === 'failed' && a.schedule.enabled ? { color: color.warn } : null,
          ]}
          numberOfLines={1}
        >
          {lastLine}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={color.muted} />
    </Pressable>
  );
}
