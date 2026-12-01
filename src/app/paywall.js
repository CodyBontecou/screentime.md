import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Badge, Banner, Button, Card, Screen, color, mono, s } from '../ui/kit.js';
import { buy, loadOffers, restore } from '../../client/purchases.js';
import { setScheduleEnabled } from '../../client/background.js';
import { updateSettings } from '../../client/store.js';
import { sampleMode } from '../../client/env.js';
import { copy } from '../../client/platform.js';

const termsUrl = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const rows = [
  ['Today and Trends', '✓', '✓'],
  ['Exports', '1 to try', 'Unlimited'],
  ['Daily or weekly schedule', '—', '✓'],
  ['JSON, CSV, your endpoint', 'Markdown', '✓'],
  ['Refresh today, auto-retry', '—', '✓'],
];

export default function PaywallScreen() {
  const fromOnboarding = useLocalSearchParams().from === 'onboarding';
  const [offers, setOffers] = useState(
    /** @type {Record<string,import('../../client/purchases.js').Offer>|null} */ (null),
  );
  const [plan, setPlan] = useState(/** @type {'yearly'|'weekly'|'lifetime'} */ ('yearly'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    loadOffers()
      .then(setOffers)
      .catch((e) => setError(e instanceof Error ? e.message : 'Plans could not be loaded.'));
  }, []);
  const offer = offers?.[plan];
  const finish = async () => {
    if (fromOnboarding) {
      // Onboarding promised a note every morning, so buying there turns the schedule on.
      updateSettings((x) => ({ ...x, onboarded: true }));
      await setScheduleEnabled(true).catch(() => {});
      router.replace('/');
    } else router.replace('/pro');
  };
  const purchase = async () => {
    if (!offer) return;
    setBusy(true);
    setError('');
    try {
      await buy(offer);
      await finish();
    } catch (e) {
      if (!(e instanceof Error && e.message === 'cancelled'))
        setError(e instanceof Error ? e.message : 'The purchase failed.');
    } finally {
      setBusy(false);
    }
  };
  const doRestore = async () => {
    setBusy(true);
    setError('');
    try {
      const ent = await restore();
      if (ent.pro) router.replace('/pro');
      else setError(`No purchase was found for this ${copy.storeAccount}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };
  const period = plan === 'yearly' ? 'year' : 'week';
  const cta = !offer?.available
    ? 'Unavailable'
    : plan === 'lifetime'
      ? `Buy Lifetime · ${offer.price}`
      : offer.trial
        ? 'Start 7-day free trial'
        : `Subscribe · ${offer.price}`;
  const terms = !offer?.available
    ? ''
    : plan === 'lifetime'
      ? 'One-time purchase. No renewals.'
      : `${offer.trial ? `7 days free, then ${offer.price} per ${period}` : `${offer.price} per ${period}`}. Auto-renews; cancel anytime in ${copy.manageSubscriptions}.`;

  return (
    <Screen testID="screen-paywall" edges={['top', 'bottom']}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Pressable
          onPress={() => router.back()}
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
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: color.accent }}>
          screentime.md Pro
        </Text>
        <Text
          style={{ fontSize: 28, fontWeight: '700', color: color.ink, letterSpacing: -0.4 }}
          accessibilityRole="header"
        >
          Your screen time, kept every day
        </Text>
      </View>
      {sampleMode && <Banner>Sample mode: purchases are simulated and nothing is charged.</Banner>}
      <Card style={{ paddingVertical: 4 }}>
        <View style={{ flexDirection: 'row', paddingVertical: 8 }}>
          <Text style={{ flex: 1 }} />
          <Text style={[th, { color: color.muted }]}>Free</Text>
          <Text style={[th, { color: color.accent }]}>Pro</Text>
        </View>
        {rows.map(([label, free, pro]) => (
          <View
            key={label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 8,
              borderTopWidth: 1,
              borderTopColor: color.faint,
            }}
          >
            <Text style={{ flex: 1, fontSize: 14, color: color.ink }}>{label}</Text>
            <Text style={[td, { color: color.text2 }]}>{free}</Text>
            <Text style={[td, { color: color.accent, fontWeight: '600' }]}>{pro}</Text>
          </View>
        ))}
      </Card>
      {!offers && !error && <ActivityIndicator />}
      {offers && (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Plan">
          {
            /** @type {const} */ (['yearly', 'weekly', 'lifetime']).map((id) => {
              const o = offers[id];
              if (!o) return null;
              const on = plan === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => setPlan(id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: !o.available }}
                  testID={`plan-${id}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    borderRadius: 14,
                    backgroundColor: '#fff',
                    borderWidth: on ? 2 : 1,
                    borderColor: on ? color.accent : color.line,
                    opacity: o.available ? 1 : 0.5,
                  }}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      borderWidth: on ? 6 : 2,
                      borderColor: on ? color.accent : '#c9c9c9',
                    }}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 16, fontWeight: '600', color: color.ink }}>
                        {id === 'yearly' ? 'Yearly' : id === 'weekly' ? 'Weekly' : 'Lifetime'}
                      </Text>
                      {id !== 'lifetime' && o.trial && <Badge tone="accent">7 days free</Badge>}
                      {id === 'lifetime' && <Badge>One-time</Badge>}
                    </View>
                    <Text style={s.small}>
                      {!o.available
                        ? 'Not available yet'
                        : id === 'lifetime'
                          ? 'Pay once, keep Pro'
                          : `${o.trial ? '7 days free, then billed' : 'Billed'} ${id === 'yearly' ? 'yearly' : 'weekly'}`}
                    </Text>
                  </View>
                  <Text style={[mono, { fontSize: 14, color: color.ink }]}>{o.price}</Text>
                </Pressable>
              );
            })
          }
        </View>
      )}
      {!!error && <Banner tone="warn">{error}</Banner>}
      <Button
        label={busy ? 'Working…' : cta}
        disabled={busy || !offer?.available}
        onPress={() => void purchase()}
        testID="paywall-buy"
      />
      {!!terms && <Text style={[s.small, { textAlign: 'center' }]}>{terms}</Text>}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 4 }}>
        <Button
          kind="quiet"
          label="Restore"
          onPress={() => void doRestore()}
          testID="paywall-restore"
        />
        <Button kind="quiet" label="Terms" onPress={() => void Linking.openURL(termsUrl)} />
        <Button kind="quiet" label="Privacy" onPress={() => router.push('/privacy')} />
      </View>
    </Screen>
  );
}
const th = {
  width: 64,
  textAlign: /** @type {const} */ ('center'),
  fontSize: 12,
  fontWeight: /** @type {const} */ ('600'),
};
const td = { width: 64, textAlign: /** @type {const} */ ('center'), fontSize: 12 };
