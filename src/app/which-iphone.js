import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Choice, Label, Screen, Title, s } from '../ui/kit.js';
import { chooseOwn, ownChoices } from '../../client/own.js';
import { syncState } from '../../client/sync-state.js';
import { syncNow } from '../../client/sync.js';
import { copy, device } from '../../client/platform.js';

/** "Which iPhone is this?" Screen Time reports every device of the Apple Account and does not say
 * which one is this phone. With one iPhone that is obvious; with two, the user picks once. */
export default function WhichIphone() {
  const { candidates, chosen } = ownChoices();
  const [picked, setPicked] = useState(chosen || '');
  const list = chosen && !candidates.includes(chosen) ? [chosen, ...candidates] : candidates;
  return (
    <Screen testID="screen-which-iphone" edges={['top', 'bottom']}>
      <Title kicker={`This ${device}`}>{`Which ${device} is this?`}</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          {`Screen Time on this Apple Account reports more than one ${device}, and iOS doesn't say which one is this ${device}. Pick it once: its time shows as “${copy.thisPhone}” and it syncs as that device. The other ${device} appears as its own device.`}
        </Text>
        <Text style={s.small}>
          {`Not sure? The ${device}'s name is in Settings › General › About › Name.`}
        </Text>
      </Card>
      <Label>{`${device}s in Screen Time`}</Label>
      <Card padded={false}>
        {list.length ? (
          list.map((name, i) => (
            <Choice
              key={name}
              first={i === 0}
              mark="radio"
              title={name}
              checked={picked === name}
              onPress={() => setPicked(name)}
              testID={`own-choice-${i}`}
            />
          ))
        ) : (
          <Text style={[s.small, { padding: 14 }]}>
            Open Today first so this phone can read Screen Time.
          </Text>
        )}
      </Card>
      <View style={{ gap: 10 }}>
        <Button
          label={`This is my ${device}`}
          disabled={!picked}
          testID="own-choice-save"
          onPress={() => {
            chooseOwn(picked);
            // Write its own days now when a sync folder is set; failures show on the Sync screen.
            if (syncState().folderId) void syncNow().catch(() => {});
            router.back();
          }}
        />
        <Button kind="quiet" label="Cancel" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
