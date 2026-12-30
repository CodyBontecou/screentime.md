import { Text, View } from 'react-native';
import { Button, Card, s } from './kit.js';
import { startDemo } from '../../client/demo.js';
import { useCanDemo, useDemo } from './hooks.js';

/** "See it with demo data", for an empty Today or Trends on a phone that can't provide data
 * (client/demo.js). Renders nothing while demo is on, while real data is available, or when
 * `empty` is false. @param {{empty:boolean}} props */
export function DemoOffer({ empty }) {
  const demo = useDemo();
  const can = useCanDemo();
  if (!empty || demo || !can) return null;
  return (
    <View testID="demo-offer">
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Nothing to show yet. Demo data shows what screentime.md does. It is never exported or
          synced.
        </Text>
        <Button
          kind="outline"
          label="Try demo data"
          onPress={() => void startDemo()}
          testID="demo-offer-start"
        />
      </Card>
    </View>
  );
}
