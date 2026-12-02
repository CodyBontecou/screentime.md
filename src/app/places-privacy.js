import { Text } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Label, Screen, Title, s } from '../ui/kit.js';

/** What Places reads from Whereday's files, and what it never does (docs/places.md). */
export default function PlacesPrivacyScreen() {
  return (
    <Screen testID="screen-places-privacy" edges={['top', 'bottom']}>
      <Title kicker="Places">What screentime.md reads</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Only the files in the folder you choose. screentime.md opens that folder read-only and
          never changes, moves or deletes Whereday’s files.
        </Text>
        <Text style={s.body}>
          It never asks for location access. Whereday records where you go; screentime.md reads what
          Whereday has already written.
        </Text>
        <Text style={s.body}>
          Places stay on this phone. They leave it only inside notes you export, to the folder or
          endpoint you choose.
        </Text>
      </Card>
      <Label>From each visit</Label>
      <Card style={{ gap: 8 }}>
        <Text style={s.body}>Used: arrival and departure times, and the place name.</Text>
        <Text style={s.body}>
          Not used: coordinates, notes, and the street address (except as a name when a visit has
          none).
        </Text>
      </Card>
      <Label>To remove it</Label>
      <Card style={{ gap: 8 }}>
        <Text style={s.body}>
          Places › Disconnect Whereday forgets the folder and the places read from it. Notes you
          already exported keep their Place column.
        </Text>
      </Card>
      <Button kind="outline" label="Done" onPress={() => router.back()} />
    </Screen>
  );
}
