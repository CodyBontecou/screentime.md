import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Screen, Title, color, mono, s } from '../ui/kit.js';
import { ownAliases, setAlias } from '../../client/names.js';
import { aliases } from '../../client/names.js';
import { syncState } from '../../client/sync-state.js';
import { syncNow } from '../../client/sync.js';

/** "Name this app": Screen Time sometimes reports an app only by its bundle ID. The name is kept
 * on this phone and shared with your other devices through the sync folder. */
export default function NameApp() {
  const params = useLocalSearchParams();
  const id = typeof params.id === 'string' ? params.id : '';
  const current = aliases()[id] ?? '';
  // Starts empty, with the current name as the placeholder: typing gives exactly the new name.
  const [name, setName] = useState('');
  const had = !!aliases()[id] || id in ownAliases().aliases;
  const save = (/** @type {string} */ value) => {
    setAlias(id, value);
    // Share it with the computer now when a sync folder is set; failures show on the Sync screen.
    if (syncState().folderId) void syncNow().catch(() => {});
    router.back();
  };
  return (
    <Screen testID="screen-name-app" edges={['top', 'bottom']}>
      <Title kicker="Apps">Name this app</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Screen Time reports this app only by its ID. Give it a name and it shows everywhere:
          Today, Trends, exports, and your other devices that sync the same folder.
        </Text>
        <Text style={[mono, { fontSize: 12, color: color.muted }]} testID="name-app-id">
          {id}
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={current || 'App name'}
          autoFocus
          maxLength={80}
          // App names aren't dictionary words: autocorrect would turn "Thumble" into "Tumble".
          autoCorrect={false}
          spellCheck={false}
          autoCapitalize="words"
          returnKeyType="done"
          onSubmitEditing={() => name.trim() && save(name)}
          accessibilityLabel="App name"
          testID="name-app-input"
          style={{
            height: 44,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: color.line,
            paddingHorizontal: 12,
            fontSize: 15,
            color: color.ink,
            backgroundColor: color.ground,
          }}
        />
      </Card>
      <View style={{ gap: 10 }}>
        <Button
          label="Save name"
          disabled={!name.trim() || !id}
          testID="name-app-save"
          onPress={() => save(name)}
        />
        {had && (
          <Button
            kind="outline"
            label="Remove name"
            testID="name-app-clear"
            onPress={() => save('')}
          />
        )}
        <Button
          kind="quiet"
          label="Cancel"
          testID="name-app-cancel"
          onPress={() => router.back()}
        />
      </View>
    </Screen>
  );
}
