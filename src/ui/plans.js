import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Badge, Banner, Button, Screen, color, mono, s, useLayout } from './kit.js';
import { buy, loadOffers, restore } from '../../client/purchases.js';
import { sampleMode } from '../../client/env.js';
import { copy } from '../../client/platform.js';
import { milestone } from '../../client/milestones.js';
import { entitlement, subscribe } from '../../client/store.js';
import { proActive, trialSpan, weeklyPrice, yearlySaving } from '../../core/plans.js';

/** The paywall pieces shared by onboarding step 4, the lapsed paywall and the Pro screen's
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
  return 'Start free trial';
}

/** What a trial costs once it ends, shown large right under the button so the price is never
 * hidden behind "free" (App Review 3.1.2): "7 days free, then $29.99 a year". Empty without a trial, since the
 * button then shows the price itself. @param {Offer|undefined} offer */
export function trialPriceText(offer) {
  if (!offer?.available || offer.id === 'lifetime' || !offer.trial) return '';
  return `${freeFor(offer)}, then ${offer.price} a ${per(offer.id)}`;
}

/** Renewal terms, shown under the button and the price. @param {Offer|undefined} offer */
export function termsText(offer) {
  if (!offer?.available) return '';
  if (offer.id === 'lifetime') return 'Pay once. No renewals.';
  return `Renews ${offer.id}. Cancel anytime.`;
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
 * the setup counts: onboarding step 4 records `purchase_tap` (and onboarding records its own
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

/** What Pro includes. Everything: there is no free tier. `viewOnly`: this phone can't share its own
 * screen time (iOS outside the EU), so Pro is about the Mac's.
 * @param {{viewOnly?:boolean}} props */
export function ProPoints({ viewOnly = false }) {
  const points = viewOnly
    ? [
        ['laptop-outline', 'See your Mac here'],
        ['document-text-outline', 'Notes from your Mac'],
      ]
    : [
        ['time-outline', 'Daily or weekly notes'],
        ['bar-chart-outline', 'All your devices together'],
        ['document-text-outline', 'Markdown, JSON or CSV'],
        ['globe-outline', 'myself.md included'],
      ];
  return (
    <View style={{ gap: 9, paddingHorizontal: 2 }}>
      {points.map(([icon, text]) => (
        <View key={text} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Ionicons name={/** @type {any} */ (icon)} size={18} color={color.accent} />
          <Text style={{ flex: 1, fontSize: 15, lineHeight: 20, color: color.ink }}>{text}</Text>
        </View>
      ))}
    </View>
  );
}

/** The plan radio list. @param {{offers:Record<PlanId,Offer>|null,loading:boolean,plan:PlanId,onPick:(id:PlanId)=>void}} props */
export function PlanList({ offers, loading, plan, onPick }) {
  // With large text the price goes under the name, so neither is squeezed.
  const stacked = useWindowDimensions().fontScale > 1.3;
  if (!offers) return loading ? <ActivityIndicator /> : null;
  const week = weeklyPrice(offers.yearly.price, offers.yearly.amount);
  const saving = yearlySaving(offers.yearly, offers.weekly);
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Plan">
      {planIds.map((id) => {
        const o = offers[id];
        const on = plan === id;
        // The amount charged stands out more than the per-week figure (App Review 3.1.2).
        const price = (
          <Text style={[mono, { fontSize: 15, fontWeight: '600', color: color.ink }]}>
            {o.price}
          </Text>
        );
        const badge = id === 'yearly' && saving ? `Save ${saving}%` : '';
        const sub = !o.available
          ? 'Not available yet'
          : id === 'lifetime'
            ? 'Pay once'
            : id === 'yearly' && week
              ? `${week} a week`
              : `Billed ${id}`;
        return (
          <Pressable
            key={id}
            onPress={() => onPick(id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !o.available }}
            accessibilityLabel={[names[id], badge, sub, o.price].filter(Boolean).join(', ')}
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
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
              >
                <Text style={{ fontSize: 16, fontWeight: '600', color: color.ink }}>
                  {names[id]}
                </Text>
                {!!badge && <Badge tone="good">{badge}</Badge>}
              </View>
              {stacked && price}
              <Text style={{ fontSize: 13, color: color.text2 }}>{sub}</Text>
            </View>
            {!stacked && price}
          </Pressable>
        );
      })}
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
    <View style={{ gap: 8 }}>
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
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 36, flexWrap: 'wrap' }}>
        <Button
          kind="quiet"
          label="Restore"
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
 * A paywall screen: the pitch (what Pro does), the plans, and the buy button pinned at the bottom.
 * On a wide iPad the pitch and the plans sit side by side, with the button inside the plans card.
 * @param {{testID:string,header?:React.ReactNode,pitch:React.ReactNode,plans:React.ReactNode,footer:React.ReactNode}} props
 */
export function PaywallLayout({ testID, header, pitch, plans, footer }) {
  const { columns } = useLayout({ inTabs: false });
  return (
    <Screen
      testID={testID}
      edges={['top', 'bottom']}
      grid
      inTabs={false}
      footer={columns ? null : footer}
      footerCard
    >
      {header}
      {columns ? (
        <View style={{ flexDirection: 'row', gap: 40, alignItems: 'center' }}>
          <View style={{ flex: 1, gap: 18 }}>{pitch}</View>
          <View style={[s.card, { flex: 1, padding: 24, gap: 14, borderRadius: 20 }]}>
            {plans}
            {footer}
          </View>
        </View>
      ) : (
        <View style={{ gap: 22 }}>
          <View style={{ gap: 18 }}>{pitch}</View>
          {plans}
        </View>
      )}
    </Screen>
  );
}
