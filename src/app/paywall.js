import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Screen, color } from '../ui/kit.js';
import {
  BuyFooter,
  PaywallSplit,
  PlanList,
  ProPoints,
  TrialTimeline,
  usePlans,
} from '../ui/plans.js';
import { milestone } from '../../client/milestones.js';

/** Where the paywall was opened from (`/paywall?from=…`), as setup counts label it. */
const entryPoints = ['export', 'schedule', 'sync', 'pro'];

/** Plans, opened from the Pro screen (switch plan, or Lifetime). It can be closed: the hard
 * paywalls are onboarding step 7 and the lapsed screen (src/app/lapsed.js). */
export default function PaywallScreen() {
  const plans = usePlans(() => router.replace('/pro'), 'paywall');
  const { from } = useLocalSearchParams();
  useEffect(() => {
    if (typeof from === 'string' && entryPoints.includes(from)) milestone('paywall_view', from);
  }, [from]);
  return (
    <Screen testID="screen-paywall" edges={['top', 'bottom']} grid inTabs={false}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          accessibilityRole="button"
          accessibilityLabel="Close"
          testID="paywall-close"
          hitSlop={8}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: color.line,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="close" size={18} color={color.text2} />
        </Pressable>
      </View>
      <PaywallSplit
        pitch={
          <>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: color.accentInk }}>
                screentime.md Pro
              </Text>
              <Text
                style={{ fontSize: 28, fontWeight: '700', color: color.ink, letterSpacing: -0.4 }}
                accessibilityRole="header"
              >
                Your screen time, kept every day
              </Text>
            </View>
            <ProPoints />
          </>
        }
        plans={
          <>
            <PlanList
              offers={plans.offers}
              loading={plans.loading}
              plan={plans.plan}
              onPick={plans.setPlan}
            />
            {!!plans.offer?.trial && <TrialTimeline offer={plans.offer} />}
            <BuyFooter plans={plans} />
          </>
        }
      />
    </Screen>
  );
}
