import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Badge, Banner, Button, color, mono, s, useLayout } from './kit.js';
import { buy, loadOffers, restore } from '../../client/purchases.js';
import { sampleMode } from '../../client/env.js';
import { copy } from '../../client/platform.js';
import { milestone } from '../../client/milestones.js';
import { entitlement, subscribe } from '../../client/store.js';
import { proActive, trialAdjective, trialSpan } from '../../core/plans.js';

/** The paywall pieces shared by onboarding step 7, the lapsed paywall and the Pro screen's
 * plan picker. Prices and trials come from the store (client/purchases.js `loadOffers`). */

/** @typedef {import('../../client/purchases.js').Offer} Offer */
/** @typedef {import('../../core/plans.js').PlanId} PlanId */

const planIds = /** @type {const} */ (['yearly', 'weekly', 'lifetime']);
const names = { yearly: 'Yearly', weekly: 'Weekly', lifetime: 'Lifetime' };

/** @param {PlanId} id */
const per = (id) => (id === 'yearly' ? 'year' : 'week');

/** "7 days free", or "Free trial" when the store gives no length. @param {Offer} offer */
const freeFor = (offer) =>
  offer.trialLength ? `${trialSpan(offer.trialLength)} free` : 'Free trial';

/** The plan button's label. @param {Offer|undefined} offer */
export function ctaLabel(offer) {
  if (!offer?.available) return 'Plans unavailable';
  if (offer.id === 'lifetime') return `Buy Lifetime · ${offer.price}`;
  if (!offer.trial) return `Subscribe · ${offer.price}/${per(offer.id)}`;
  return offer.trialLength
    ? `Start ${trialAdjective(offer.trialLength)} free trial`
    : 'Start free trial';
}

/** What a trial costs once it ends, shown large right under the button so the price is never
 * hidden behind "free" (App Review 3.1.2): "then $39.99/year". Empty without a trial, since the
 * button then shows the price itself. @param {Offer|undefined} offer */
export function trialPriceText(offer) {
  if (!offer?.available || offer.id === 'lifetime' || !offer.trial) return '';
  return `then ${offer.price}/${per(offer.id)}`;
}

/** Price and renewal terms, shown under the button. @param {Offer|undefined} offer */
export function termsText(offer) {
  if (!offer?.available) return '';
  if (offer.id === 'lifetime') return 'One-time purchase. No renewals.';
  const p = per(offer.id);
  return `${offer.trial ? `${freeFor(offer)}, then ${offer.price} per ${p}` : `${offer.price} per ${p}`}. Renews automatically; cancel anytime in ${copy.manageSubscriptions}.`;
}

/** Where notes land, for paywall copy: "Obsidian › Screen Time", "Files › On My iPhone › screentime.md".
 * @param {import('../../core/settings.js').Settings} st */
export function notesPlace(st) {
  const d = st.destination;
  if (d.kind === 'documents') return copy.documentsPath;
  if (d.kind === 'endpoint') return 'your endpoint';
  return [d.folderName || 'your folder', d.subfolder].filter(Boolean).join(' › ');
}

/** Offers, the chosen plan (yearly by default) and the purchase and restore actions.
 * `onPro` runs once Pro is active, with the offer bought (null after a restore). `source` picks
 * the setup counts: onboarding step 7 records `purchase_tap` (and onboarding records its own
 * `onboarding_done`); the other paywalls record `paywall_tap` and `purchase_done`.
 * @param {(offer:Offer|null)=>void|Promise<void>} onPro @param {'onboarding'|'paywall'} source */
export function usePlans(onPro, source) {
  const [offers, setOffers] = useState(/** @type {Record<PlanId,Offer>|null} */ (null));
  const [plan, setPlan] = useState(/** @type {PlanId} */ ('yearly'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The offer whose payment is pending; Pro turns on when the store finishes it.
  const [waiting, setWaiting] = useState(/** @type {Offer|null} */ (null));
  /** @param {Offer|null} bought */
  const done = (bought) => {
    if (source === 'paywall') milestone('purchase_done', bought?.id ?? 'restored');
    return onPro(bought);
  };
  useEffect(() => {
    if (!waiting) return;
    const check = () => {
      if (!proActive(entitlement(), Date.now())) return;
      setWaiting(null);
      if (source === 'paywall') milestone('purchase_done', waiting.id);
      void onPro(waiting);
    };
    check();
    return subscribe(check);
  }, [waiting, onPro, source]);
  // Loading the plans: retried on its own twice, then with "Try again" (BuyFooter).
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let gone = false;
    const load = async () => {
      setLoading(true);
      let problem = '';
      for (const wait of [0, 1500, 4000]) {
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        if (gone) return;
        try {
          const loaded = await loadOffers();
          if (gone) return;
          setOffers(loaded);
          problem = planIds.every((id) => loaded[id].available)
            ? ''
            : `${copy.storeTitle} didn't return every plan.`;
        } catch {
          // The store's own message is a bare error code.
          problem = `${copy.storeTitle} couldn't load the plans. Check your connection and try again.`;
        }
        if (!problem) break;
      }
      if (gone) return;
      if (problem) setError(problem);
      setLoading(false);
    };
    void load();
    return () => {
      gone = true;
    };
  }, [attempt]);
  const reload = () => {
    setError('');
    setAttempt((n) => n + 1);
  };
  const offer = offers?.[plan];
  const purchase = async () => {
    if (!offer?.available) return;
    milestone(source === 'onboarding' ? 'purchase_tap' : 'paywall_tap', offer.id);
    setBusy(true);
    setError('');
    setWaiting(null);
    try {
      if ((await buy(offer)) === 'pending') setWaiting(offer);
      else await done(offer);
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
    setWaiting(null);
    try {
      const ent = await restore();
      if (proActive(ent, Date.now())) await done(null);
      else setError(`No purchase was found for this ${copy.storeAccount}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };
  const pending = waiting ? 'Payment pending; Pro turns on when it completes.' : '';
  return {
    offers,
    plan,
    setPlan,
    offer,
    loading,
    reload,
    busy,
    error,
    pending,
    purchase,
    restore: doRestore,
  };
}

/** What Pro includes. Everything: there is no free tier. */
export function ProPoints() {
  const points = [
    ['time-outline', 'Daily or weekly notes on a schedule, with retries'],
    ['bar-chart-outline', 'Today, Trends and all your devices together'],
    ['document-text-outline', 'Markdown, JSON, CSV or your own endpoint'],
    ['lock-closed-outline', 'screentime.md Cloud sync, end-to-end encrypted'],
  ];
  return (
    <View style={{ gap: 9, paddingHorizontal: 2 }}>
      {points.map(([icon, text]) => (
        <View key={text} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <Ionicons name={/** @type {any} */ (icon)} size={18} color={color.accent} />
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 19, color: color.ink }}>{text}</Text>
        </View>
      ))}
    </View>
  );
}

/** The plan radio list. @param {{offers:Record<PlanId,Offer>|null,loading:boolean,plan:PlanId,onPick:(id:PlanId)=>void}} props */
export function PlanList({ offers, loading, plan, onPick }) {
  if (!offers) return loading ? <ActivityIndicator /> : null;
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Plan">
      {planIds.map((id) => {
        const o = offers[id];
        const on = plan === id;
        const trial = id !== 'lifetime' && o.trial;
        const badge =
          id === 'lifetime' ? 'One-time' : trial ? freeFor(o) : id === 'yearly' ? 'Best value' : '';
        const sub = !o.available
          ? 'Not available yet'
          : id === 'lifetime'
            ? 'Pay once, keep Pro'
            : `${trial ? `${freeFor(o)}, then billed` : 'Billed'} every ${per(id)}`;
        return (
          <Pressable
            key={id}
            onPress={() => onPick(id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !o.available }}
            accessibilityLabel={`${names[id]}, ${sub}, ${o.price}`}
            testID={`plan-${id}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              minHeight: 64,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: 14,
              backgroundColor: color.card,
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
                borderColor: on ? color.accent : '#949494',
              }}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: color.ink }}>
                  {names[id]}
                </Text>
                {!!badge && <Badge tone={id === 'lifetime' ? 'plain' : 'accent'}>{badge}</Badge>}
              </View>
              <Text style={{ fontSize: 13, color: color.text2 }}>{sub}</Text>
            </View>
            <Text style={[mono, { fontSize: 13, color: color.ink }]}>{o.price}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Today / Day 5 / Day 7 (for a 7-day trial), shown when the chosen plan starts with a free
 * trial. The reminder comes two days before the end (client/notify.js).
 * @param {{offer:Offer|undefined}} props */
export function TrialTimeline({ offer }) {
  const t = offer?.trialLength;
  const days = t?.unit === 'day' && t.count >= 3 ? t.count : null;
  const steps = [
    ['TODAY', 'Trial starts, notes turn on', color.accentInk],
    [days ? `DAY ${days - 2}` : '2 DAYS BEFORE', 'We remind you', color.muted],
    [
      days ? `DAY ${days}` : t ? `AFTER ${trialSpan(t).toUpperCase()}` : 'TRIAL ENDS',
      'First charge, unless you cancel',
      color.muted,
    ],
  ];
  return (
    <View
      style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 4 }}
      testID="paywall-trial-timeline"
    >
      {steps.map(([when, what, tint]) => (
        <View key={when} style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 11, fontWeight: '600', color: tint }}>{when}</Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: color.text2 }}>{what}</Text>
        </View>
      ))}
    </View>
  );
}

/** Error, the buy button with price and renewal terms, then Restore, Terms and Privacy.
 * @param {{plans:ReturnType<typeof usePlans>}} props */
export function BuyFooter({ plans }) {
  const { offer, loading, busy, error, pending } = plans;
  const missing = !offer?.available;
  const terms = termsText(offer);
  const then = trialPriceText(offer);
  return (
    <View style={{ gap: 10 }}>
      {sampleMode && <Banner>Sample mode: purchases are simulated and nothing is charged.</Banner>}
      {!!error && (
        <Banner tone="warn" testID="paywall-error">
          {error}
        </Banner>
      )}
      {!!pending && <Banner testID="paywall-pending">{pending}</Banner>}
      <Button
        label={busy ? 'Working…' : missing && loading ? 'Loading plans…' : ctaLabel(offer)}
        disabled={busy || missing}
        onPress={() => void plans.purchase()}
        testID="paywall-buy"
      />
      {missing && !loading && (
        <Button
          kind="outline"
          label="Try again"
          disabled={busy}
          onPress={plans.reload}
          testID="paywall-retry"
        />
      )}
      {!!then && (
        <Text
          style={{ fontSize: 17, fontWeight: '600', color: color.ink, textAlign: 'center' }}
          testID="paywall-trial-price"
        >
          {then}
        </Text>
      )}
      {!!terms && (
        <Text style={[s.small, { textAlign: 'center' }]} testID="paywall-terms-text">
          {terms}
        </Text>
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 4, flexWrap: 'wrap' }}>
        <Button
          kind="quiet"
          label="Restore purchase"
          disabled={busy}
          onPress={() => void plans.restore()}
          testID="paywall-restore"
        />
        <Button
          kind="quiet"
          label="Terms"
          onPress={() => void Linking.openURL(copy.termsUrl)}
          testID="paywall-terms"
        />
        <Button
          kind="quiet"
          label="Privacy"
          onPress={() => router.push('/privacy')}
          testID="paywall-privacy"
        />
      </View>
    </View>
  );
}

/**
 * A paywall's two halves: the pitch (what Pro does) and the plans with the buy button. On a wide
 * iPad they sit side by side, the plans on a card; on a phone they stack as before.
 * @param {{pitch:React.ReactNode,plans:React.ReactNode}} props
 */
export function PaywallSplit({ pitch, plans }) {
  const { columns } = useLayout({ inTabs: false });
  if (!columns)
    return (
      <>
        {pitch}
        {plans}
      </>
    );
  return (
    <View style={{ flexDirection: 'row', gap: 40, alignItems: 'center' }}>
      <View style={{ flex: 1, gap: 18 }}>{pitch}</View>
      <View style={[s.card, { flex: 1, padding: 24, gap: 14, borderRadius: 20 }]}>{plans}</View>
    </View>
  );
}
