import { Platform, View } from 'react-native';
import { Card, Choice, Label } from './kit.js';
import { useSettings } from './hooks.js';
import { updateSettings } from '../../client/store.js';
import { sampleMode } from '../../client/env.js';
import { copy } from '../../client/platform.js';

/** What the notes and files include. The last one stays on: an export with nothing in it isn't one. */
export function IncludeCard() {
  const { include } = useSettings();
  /** @param {keyof typeof include} key */
  const flip = (key) =>
    updateSettings((x) => {
      const next = { ...x.include, [key]: !x.include[key] };
      return Object.values(next).some(Boolean) ? { ...x, include: next } : x;
    });
  // Android has no website data, but counts pickups from unlocks.
  const ios = Platform.OS === 'ios' || sampleMode;
  const rows = /** @type {[keyof typeof include, string][]} */ ([
    ['apps', 'Apps by hour'],
    ...(ios ? [['websites', 'Websites']] : []),
    ['pickups', copy.pickupsTitle],
    ['categories', 'Categories'],
  ]);
  return (
    <Card padded={false}>
      <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
        <Label>Include</Label>
      </View>
      {rows.map(([key, title], i) => (
        <Choice
          key={key}
          first={!i}
          checked={include[key]}
          onPress={() => flip(key)}
          title={title}
          testID={`include-${key}`}
        />
      ))}
    </Card>
  );
}
