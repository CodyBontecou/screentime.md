import { router } from 'expo-router';
import { Button, Screen, Title } from '../ui/kit.js';
import { useEntitlement } from '../ui/hooks.js';
import { DestinationCard } from '../ui/destination.js';

/** Export › where notes go. */
export default function DestinationScreen() {
  const ent = useEntitlement();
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
      <DestinationCard
        full
        onLocked={ent.pro ? undefined : () => router.push('/paywall?from=export')}
      />
    </Screen>
  );
}
