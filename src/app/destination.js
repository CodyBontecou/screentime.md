import { router } from 'expo-router';
import { Button, Screen, Title } from '../ui/kit.js';
import { ExportOnceOptions } from '../ui/export-once.js';

/** Export › where notes go. */
export default function DestinationScreen() {
  return (
    <Screen
      testID="screen-destination"
      edges={['top', 'bottom']}
      footer={
        <Button
          kind="outline"
          label="Done"
          onPress={() => router.back()}
          testID="destination-done"
        />
      }
    >
      <Title kicker="Export">Where notes go</Title>
      <ExportOnceOptions show="destination" />
    </Screen>
  );
}
