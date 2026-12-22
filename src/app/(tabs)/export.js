import { useCallback, useMemo, useState } from 'react';
import { Image, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Badge,
  Banner,
  Button,
  Card,
  Choice,
  Col,
  Columns,
  Label,
  Row,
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
  useSettings,
} from '../../ui/hooks.js';
import { SharingSwitch } from '../../ui/milestones.js';
import { updatePrefs } from '../../../client/prefs.js';
import { sampleMode } from '../../../client/env.js';
import { combinedMarkdown } from '../../../core/combined.js';
import { addDays, today } from '../../../client/data.js';
import { updateSettings } from '../../../client/store.js';
import { documentsLabel, pickFolder } from '../../../client/folder.js';
import { runExport, ProRequiredError } from '../../../client/exporter.js';
import { syncState } from '../../../client/sync.js';
import { endpointToken, setEndpointToken } from '../../../client/endpoint.js';
import { markdown } from '../../../core/format.js';
import { cadenceLabel, nextOccurrence } from '../../../core/schedule.js';
import { defaultSchedule } from '../../../core/settings.js';
import { validEndpoint } from '../../../core/settings.js';
import { whenLabel } from '../../ui/time.js';
import { wheredayIcon } from '../../ui/places.js';
import { copy } from '../../../client/platform.js';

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
  const [token, setToken] = useState(/** @type {string|null} */ (null));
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
  const needsPro = (/** @type {boolean} */ cond) => cond && !ent.pro;
  // The Schedule row shows the first automation until the Automations list replaces it.
  const sched = settings.automations[0]?.schedule ?? defaultSchedule();
  const next = nextOccurrence(sched, Date.now());

  /** @param {'md'|'json'|'csv'} f */
  const toggleFormat = (f) => {
    if (needsPro(f !== 'md')) return router.push('/paywall?from=export');
    updateSettings((x) => ({ ...x, formats: { ...x.formats, [f]: !x.formats[f] } }));
  };
  /** @param {import('../../../core/settings.js').DestinationKind} kind */
  const chooseDestination = async (kind) => {
    if (needsPro(kind === 'endpoint')) return router.push('/paywall?from=export');
    if ((kind === 'vault' || kind === 'files') && (dest.kind !== kind || !dest.folderId)) {
      try {
        const folder = await pickFolder();
        updateSettings((x) => ({
          ...x,
          destination: {
            ...x.destination,
            kind,
            folderId: folder.id,
            folderName: folder.name,
            subfolder: kind === 'vault' ? 'Screen Time' : '',
          },
        }));
      } catch (error) {
        if (error instanceof Error && !/cancel/i.test(error.message))
          setResult({ tone: 'warn', text: error.message });
      }
      return;
    }
    updateSettings((x) => ({ ...x, destination: { ...x.destination, kind } }));
    if (kind === 'endpoint' && token === null) setToken(await endpointToken());
  };
  const changeFolder = async () => {
    try {
      const folder = await pickFolder();
      updateSettings((x) => ({
        ...x,
        destination: { ...x.destination, folderId: folder.id, folderName: folder.name },
      }));
    } catch (error) {
      if (error instanceof Error && !/cancel/i.test(error.message))
        setResult({ tone: 'warn', text: error.message });
    }
  };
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
  const folderLabel =
    dest.kind === 'documents'
      ? `${documentsLabel()}/${dest.subfolder}`
      : dest.kind === 'endpoint'
        ? dest.endpoint || 'Not set'
        : `${dest.folderName || 'Choose a folder'}/${dest.subfolder}`;
  const footer = 'Files are named by date. Exporting a day again follows the file-exists rule.';
  const cta =
    !formatsOn.length && dest.kind !== 'endpoint'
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
          <Pressable
            onPress={() => router.push(ent.pro ? '/schedule' : '/paywall?from=schedule')}
            accessibilityRole="button"
            testID="schedule-row"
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
                <Ionicons name="time-outline" size={18} color={color.accentInk} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
                  {sched.enabled
                    ? `Scheduled · ${sched.repeat === 'weekly' ? 'Weekly' : sched.repeat === 'daily' ? 'Daily' : cadenceLabel(sched)}`
                    : 'Scheduled exports'}
                </Text>
                <Text style={s.small}>
                  {sched.enabled
                    ? `Next: ${whenLabel(next)}`
                    : ent.pro
                      ? 'Off — tap to set up'
                      : 'A note every morning, with Pro'}
                </Text>
              </View>
              {!ent.pro && <Badge tone="accent">Pro</Badge>}
              <Ionicons name="chevron-forward" size={16} color={color.muted} />
            </Card>
          </Pressable>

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
                    : 'Show this phone in the desktop app'}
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

          {canAll && (
            <>
              <Label>What to export</Label>
              {viewOnly ? (
                <Text style={s.small} testID="export-view-only">
                  {copy.noOwnDataExport}
                </Text>
              ) : (
                <Segmented
                  label="What to export"
                  value={scope}
                  onChange={(v) => updatePrefs({ exportScope: v })}
                  options={[
                    { value: 'phone', label: copy.thisPhone },
                    { value: 'all', label: 'All devices' },
                  ]}
                />
              )}
              {scope === 'all' && (
                <Text style={s.small}>
                  One note per day with every device that syncs the folder, each listed on its own.
                  Scheduled exports use this too.
                </Text>
              )}
            </>
          )}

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

          {dest.kind !== 'endpoint' && (
            <Card padded={false}>
              <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
                <Label>Formats</Label>
              </View>
              <Choice
                first
                checked={settings.formats.md}
                onPress={() => toggleFormat('md')}
                title="Markdown note"
                detail=".md"
                testID="format-md"
              />
              <Choice
                checked={settings.formats.json}
                onPress={() => toggleFormat('json')}
                title="JSON"
                detail=".json"
                locked={!ent.pro}
                testID="format-json"
              />
              <Choice
                checked={settings.formats.csv}
                onPress={() => toggleFormat('csv')}
                title="CSV (hourly rows)"
                detail=".csv"
                locked={!ent.pro}
                testID="format-csv"
              />
            </Card>
          )}

          <Card padded={false}>
            <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
              <Label>Destination</Label>
            </View>
            <Choice
              first
              mark="radio"
              checked={dest.kind === 'vault'}
              onPress={() => void chooseDestination('vault')}
              title="Obsidian vault"
              hint={dest.kind === 'vault' ? folderLabel : 'Pick your vault folder'}
              testID="dest-vault"
            />
            <Choice
              mark="radio"
              checked={dest.kind === 'files'}
              onPress={() => void chooseDestination('files')}
              title={copy.folderShortTitle}
              hint={dest.kind === 'files' ? folderLabel : copy.folderShortHint}
              testID="dest-files"
            />
            <Choice
              mark="radio"
              checked={dest.kind === 'documents'}
              onPress={() => void chooseDestination('documents')}
              title={copy.onThisPhone}
              hint={copy.documentsPath}
              testID="dest-documents"
            />
            <Choice
              mark="radio"
              checked={dest.kind === 'endpoint'}
              onPress={() => void chooseDestination('endpoint')}
              title="Your own endpoint"
              hint="POST one JSON record per day"
              locked={!ent.pro}
              testID="dest-endpoint"
            />
            {(dest.kind === 'vault' || dest.kind === 'files') && (
              <Row
                title="Folder"
                hint={folderLabel}
                right={<Button kind="quiet" label="Change" onPress={() => void changeFolder()} />}
              />
            )}
            {dest.kind === 'endpoint' && (
              <View style={{ padding: 14, gap: 8, borderTopWidth: 1, borderTopColor: color.faint }}>
                <TextInput
                  value={dest.endpoint}
                  onChangeText={(t) =>
                    updateSettings((x) => ({
                      ...x,
                      destination: { ...x.destination, endpoint: t.trim() },
                    }))
                  }
                  placeholder="https://example.com/ingest"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  accessibilityLabel="Endpoint URL"
                  style={inputStyle}
                  testID="endpoint-url"
                />
                <TextInput
                  value={token ?? ''}
                  onChangeText={setToken}
                  onEndEditing={() => void setEndpointToken(token ?? '')}
                  placeholder="Bearer token (optional)"
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  accessibilityLabel="Bearer token"
                  style={inputStyle}
                />
                {!!dest.endpoint && !validEndpoint(dest.endpoint, copy.localHttp) && (
                  <Text style={[s.small, { color: color.warn }]}>{copy.endpointRule}</Text>
                )}
                <Text style={s.small}>
                  Each day is sent as one complete JSON snapshot; resending a day should replace it.
                  The token is kept in the {copy.secretStore}.
                </Text>
              </View>
            )}
          </Card>

          <Card padded={false}>
            <View style={{ paddingHorizontal: 14, paddingTop: 12, gap: 8, paddingBottom: 12 }}>
              <Label>Devices</Label>
              <Segmented
                label="Devices"
                value={settings.devices}
                onChange={(v) => updateSettings((x) => ({ ...x, devices: v }))}
                options={[
                  { value: 'main', label: 'Main device' },
                  { value: 'each', label: 'Each device' },
                ]}
              />
              <Label>When the file exists</Label>
              <Segmented
                label="When the file exists"
                value={settings.conflict}
                onChange={(v) => updateSettings((x) => ({ ...x, conflict: v }))}
                options={[
                  { value: 'replace', label: 'Replace' },
                  { value: 'keep', label: 'Keep both' },
                  { value: 'skip', label: 'Skip' },
                ]}
              />
            </View>
          </Card>
        </Col>
        <Col>
          {!!previewNote && dest.kind !== 'endpoint' && (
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

const inputStyle = {
  height: 44,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: color.line,
  paddingHorizontal: 12,
  fontSize: 15,
  color: color.ink,
  backgroundColor: color.ground,
};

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
