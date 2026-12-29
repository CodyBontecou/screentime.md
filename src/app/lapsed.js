import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Screen, color, s } from '../ui/kit.js';
import { useHistory, usePro, useSettings } from '../ui/hooks.js';
import {
  BuyFooter,
  PaywallSplit,
  PlanList,
  TrialTimeline,
  notesPlace,
  usePlans,
} from '../ui/plans.js';
import { rangeLabel } from '../ui/time.js';
import { lastPro } from '../../client/store.js';
import { lapseReason } from '../../core/plans.js';
import { milestone } from '../../client/milestones.js';

/** The hard paywall after Pro ends (trial over, subscription expired or refunded). The tabs
 * are out of reach until Pro is back, and there is no close button. Notes already written stay;
 * the schedule resumes on purchase and catches up missed occurrences (core/schedule.js). */
export default function LapsedScreen() {
  const pro = usePro();
  const st = useSettings();
  const entries = useHistory();
  const plans = usePlans(() => router.replace('/'), 'paywall');
  useEffect(() => {
    milestone('paywall_view', 'lapsed');
  }, []);
  useEffect(() => {
    if (pro) router.replace('/');
  }, [pro]);
  const reason = lapseReason(lastPro());
  const heading =
    reason === 'trial'
      ? 'Your trial has ended'
      : reason === 'subscription'
        ? 'Your subscription has ended'
        : 'screentime.md now runs on Pro';
  const last = entries
    .filter((e) => e.kind !== 'refresh' && (e.status === 'done' || e.status === 'partial'))
    .flatMap((e) => e.dates)
    .sort()
    .at(-1);
  const kept =
    st.destination.kind === 'endpoint'
      ? 'Every day already sent to your endpoint stays there.'
      : `Every note already in ${notesPlace(st)} stays there: they're your files.`;
  const resume = st.schedule.enabled
    ? `Subscribe to pick up where you left off. Missed days catch up, up to 7 ${st.schedule.repeat === 'weekly' ? 'weeks' : 'days'} back.`
    : 'Subscribe to pick up where you left off.';
  return (
    <Screen testID="screen-lapsed" edges={['top', 'bottom']} grid inTabs={false}>
      <PaywallSplit
        pitch={
          <>
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 28,
                marginTop: 24,
                backgroundColor: color.warnSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="hourglass-outline" size={26} color={color.warn} />
            </View>
            <View style={{ gap: 6 }}>
              <Text
                style={{ fontSize: 28, lineHeight: 32, fontWeight: '700', color: color.ink }}
                accessibilityRole="header"
                testID="lapsed-heading"
              >
                {heading}
              </Text>
              <Text style={s.body}>
                {last ? `The last note was ${rangeLabel([last])}. ` : ''}
                {kept}
              </Text>
            </View>
            <View
              style={{
                flexDirection: 'row',
                gap: 10,
                alignItems: 'flex-start',
                backgroundColor: color.accentSoft,
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 14,
              }}
            >
              <Ionicons name="refresh-outline" size={16} color={color.accentInk} />
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: color.accentInk }}>
                {resume}
              </Text>
            </View>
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
