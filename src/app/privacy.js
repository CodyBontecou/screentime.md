import { Text } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Screen, Title, s } from '../ui/kit.js';
import { copy } from '../../client/platform.js';

export default function PrivacyScreen() {
  return (
    <Screen testID="screen-privacy" edges={['top', 'bottom']}>
      <Title>Privacy</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          screentime.md has no account and no server. It reads Screen Time on this phone and keeps
          settings and export history on this phone.
        </Text>
        <Text style={s.body}>
          Usage data leaves the phone only when you export it, and only to the place you choose: a
          folder, or an endpoint you set up.
        </Text>
        <Text style={s.body}>
          Export history keeps dates, formats and file counts — never usage values. An endpoint
          token is stored in the {copy.secretStore}.
        </Text>
        <Text style={s.body}>
          Purchases are handled by the App Store or Google Play. The app only asks the store whether
          Pro is active.
        </Text>
      </Card>
      <Button kind="outline" label="Done" onPress={() => router.back()} />
    </Screen>
  );
}
