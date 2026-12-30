import { router } from 'expo-router';
import { Button, Card, Row, Screen, Title, Toggle } from '../ui/kit.js';
import { useMilestoneSharing, usePlaceSettings } from '../ui/hooks.js';
import { ExportOnceOptions } from '../ui/export-once.js';
import { milestones } from '../../client/milestones.js';

/** Export › Settings: what the notes include, their formats, devices, and the privacy choices. */
export default function ExportSettingsScreen() {
  const places = usePlaceSettings();
  const sharing = useMilestoneSharing();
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
      <ExportOnceOptions show="content" />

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
