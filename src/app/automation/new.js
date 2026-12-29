import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Choice, Screen, Title, TopLink, s } from '../../ui/kit.js';
import { destinationKinds, proDestinations } from '../../ui/export-options.js';
import { useEntitlement } from '../../ui/hooks.js';

/** New automation, step 1: where it sends. The editor (automation/edit) takes it from there. */
export default function NewAutomationScreen() {
  const [kind, setKind] = useState(
    /** @type {import('../../../core/settings.js').DestinationKind} */ ('vault'),
  );
  const ent = useEntitlement();
  /** @param {import('../../../core/settings.js').DestinationKind} k */
  const locked = (k) => !ent.pro && proDestinations.includes(k);
  return (
    <Screen testID="screen-automation-new" edges={['top', 'bottom']} inTabs={false}>
      <TopLink label="Cancel" onPress={() => router.back()} testID="automation-new-cancel" />
      <Title>New automation</Title>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 17, fontWeight: '600' }}>Where should it send?</Text>
        <Text style={s.small}>You can add more automations later, each to its own place.</Text>
      </View>
      <Card padded={false}>
        {destinationKinds.map((d, i) => (
          <Choice
            key={d.kind}
            first={i === 0}
            mark="radio"
            checked={kind === d.kind}
            onPress={() =>
              locked(d.kind) ? router.push('/paywall?from=schedule') : setKind(d.kind)
            }
            title={d.title}
            hint={d.hint}
            locked={locked(d.kind)}
            testID={`new-${d.testID}`}
          />
        ))}
      </Card>
      <Text style={s.small}>Next: pick formats, data and a schedule for this automation.</Text>
      <Button
        label="Continue"
        onPress={() => router.replace(`/automation/edit?kind=${kind}`)}
        testID="automation-new-continue"
      />
    </Screen>
  );
}
