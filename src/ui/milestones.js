import { Pressable, Text, View } from 'react-native';
import { Card, Row, Toggle, color, s } from './kit.js';
import { useMilestoneSharing } from './hooks.js';
import { milestones } from '../../client/milestones.js';

/** Anonymous setup counts (docs/analytics/app-milestones.md): the consent line on onboarding's
 * first screen and the switch in Export › Settings and Privacy. English only, like the rest of the app. */

const title = 'Share anonymous setup counts';
const hint = 'Counts which setup steps are reached. No personal data or identifiers.';
const offHint = 'Off. Nothing is recorded or sent.';

/** Opt-out region: one muted line. Opt-in region, undecided: one compact Allow / No thanks row.
 * Nothing while the region is unknown or after a decision. */
export function WelcomeSharing() {
  const v = useMilestoneSharing();
  if (v.welcome === 'notice')
    return (
      <Text style={[s.small, { textAlign: 'center' }]} testID="milestones-notice">
        Anonymous setup counts help improve screentime.md. Turn off in Export › Settings.
      </Text>
    );
  if (v.welcome !== 'prompt') return null;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 }}
      testID="milestones-prompt"
    >
      <Text style={[s.small, { flex: 1 }]}>
        Share anonymous setup counts to help improve screentime.md?
      </Text>
      <Pressable
        onPress={() => milestones.decline()}
        accessibilityRole="button"
        testID="milestones-decline"
        hitSlop={6}
        style={{ paddingHorizontal: 8, paddingVertical: 6 }}
      >
        <Text style={{ fontSize: 13, fontWeight: '500', color: color.text2 }}>No thanks</Text>
      </Pressable>
      <Pressable
        onPress={() => milestones.allow()}
        accessibilityRole="button"
        testID="milestones-allow"
        hitSlop={6}
        style={{
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 14,
          backgroundColor: color.accentSoft,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: '600', color: color.accentInk }}>Allow</Text>
      </Pressable>
    </View>
  );
}

/** "Share anonymous setup counts", on the Privacy screen. Off also deletes the unsent queue. */
export function SharingSwitch() {
  const v = useMilestoneSharing();
  return (
    <Card padded={false}>
      <Row
        first
        title={title}
        hint={v.sharing ? hint : offHint}
        right={
          <Toggle
            value={v.sharing}
            label={title}
            testID="milestones-sharing"
            onChange={(on) => milestones.setSharing(on)}
          />
        }
      />
    </Card>
  );
}
