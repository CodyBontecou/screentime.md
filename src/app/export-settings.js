import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  Button,
  Card,
  Choice,
  Label,
  Row,
  Screen,
  Segmented,
  Title,
  Toggle,
  s,
} from '../ui/kit.js';
import {
  useDemo,
  useEntitlement,
  useMilestoneSharing,
  usePlaceSettings,
  usePrefs,
  useSettings,
} from '../ui/hooks.js';
import { IncludeCard } from '../ui/include.js';
import { exportScope } from '../ui/scope.js';
import { updatePrefs } from '../../client/prefs.js';
import { updateSettings } from '../../client/store.js';
import { milestones } from '../../client/milestones.js';
import { copy } from '../../client/platform.js';
import { syncState } from '../../client/sync.js';

/** Export › Settings: what the notes include, their formats, devices, and the privacy choices. */
export default function ExportSettingsScreen() {
  const settings = useSettings();
  const ent = useEntitlement();
  const p = usePrefs();
  const demo = useDemo();
  const places = usePlaceSettings();
  const sharing = useMilestoneSharing();
  const [sync, setSync] = useState(syncState());
  useFocusEffect(useCallback(() => setSync(syncState()), []));
  const { canAll, viewOnly, scope } = exportScope({ sync, demo, chosen: p.exportScope });

  /** @param {'md'|'json'|'csv'} f */
  const toggleFormat = (f) => {
    if (f !== 'md' && !ent.pro) return router.push('/paywall?from=export');
    updateSettings((x) => ({ ...x, formats: { ...x.formats, [f]: !x.formats[f] } }));
  };
  return (
    <Screen
      testID="screen-export-settings"
      edges={['top', 'bottom']}
      footer={
        <Button
          kind="outline"
          label="Done"
          onPress={() => router.back()}
          testID="export-settings-done"
        />
      }
    >
      <Title kicker="Export">Settings</Title>
      <IncludeCard />

      {settings.destination.kind !== 'endpoint' && (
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
        <View style={{ paddingHorizontal: 14, paddingTop: 12, gap: 8, paddingBottom: 12 }}>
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
            </>
          )}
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

      <Card padded={false}>
        <Row
          first
          icon="location-outline"
          title="Places from Whereday"
          value={places.folderId ? 'On' : ''}
          onPress={() => router.push('/places')}
          testID="places-row"
        />
        <Row
          icon="stats-chart-outline"
          title="Share anonymous counts"
          right={
            <Toggle
              value={sharing.sharing}
              label="Share anonymous setup counts"
              testID="milestones-sharing"
              onChange={(on) => milestones.setSharing(on)}
            />
          }
        />
        <Row
          icon="lock-closed-outline"
          title="Privacy policy"
          onPress={() => router.push('/privacy')}
          testID="export-privacy"
        />
      </Card>
    </Screen>
  );
}
