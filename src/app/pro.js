import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Banner, Button, Card, Row, Screen, Title, color, mono, s } from '../ui/kit.js';
import { useEntitlement, useHistory, useSettings } from '../ui/hooks.js';
import { endSamplePro, manageSubscriptions, restore } from '../../client/purchases.js';
import { sampleMode } from '../../client/env.js';
import { trialDays } from '../../core/plans.js';
import { whenLabel } from '../ui/time.js';
import { RemindMeButton, useTrialReminder } from '../ui/reminder.js';
import { trialReminderAt } from '../../client/notify.js';
import { copy } from '../../client/platform.js';
import { nextRun } from '../../core/automations.js';

export default function ProScreen() {
  const ent = useEntitlement();
  const settings = useSettings();
  const entries = useHistory();
  const [message, setMessage] = useState('');
  const now = Date.now();
  const inTrial = ent.pro && ent.trialEndsAt !== null && ent.trialEndsAt > now;
  const { reminder, remindMe } = useTrialReminder(inTrial ? ent.trialEndsAt : null);
  const length = ent.trialDays ?? trialDays;
  const trialDay =
    inTrial && ent.trialEndsAt
      ? Math.min(length, length - Math.ceil((ent.trialEndsAt - now) / 86400000) + 1)
      : 0;
  const date = (/** @type {number|null} */ ms) =>
    ms
      ? new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
      : '';
  const headline = !ent.pro
    ? 'Not active'
    : inTrial
      ? 'Free trial active'
      : ent.plan === 'lifetime'
        ? 'Pro · Lifetime'
        : `Pro · ${ent.plan === 'weekly' ? 'Weekly' : 'Yearly'}`;
  const detail = !ent.pro
    ? 'Restore if you bought Pro on another device.'
    : inTrial
      ? `Cancel before ${date(ent.trialEndsAt)} and you won't be charged.`
      : ent.plan === 'lifetime'
        ? 'Yours for good. No renewals.'
        : ent.expiresAt
          ? `Renews or ends ${date(ent.expiresAt)}.`
          : 'Active.';
  const last = entries.find((e) => e.kind !== 'refresh');
  const on = settings.automations.filter((a) => a.schedule.enabled);
  const next = nextRun(settings.automations, Date.now());
  const perks = [
    [
      'Automations',
      on.length
        ? `${on.length} on${next === null ? '' : ` · next ${whenLabel(next).toLowerCase()}`}`
        : settings.automations.length
          ? 'All paused'
          : 'None yet',
      '/export',
    ],
    [
      'Formats',
      Object.entries(settings.formats)
        .filter(([, on]) => on)
        .map(([f]) => (f === 'md' ? 'Markdown' : f.toUpperCase()))
        .join(', ') || 'None',
      '/export',
    ],
    ['Export history', last ? `Last run ${whenLabel(last.at)}` : 'No exports yet', '/history'],
  ];
  return (
    <Screen testID="screen-pro" edges={['top', 'bottom']}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        accessibilityRole="button"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: 36,
          alignSelf: 'flex-start',
        }}
      >
        <Ionicons name="chevron-back" size={18} color={color.accent} />
        <Text style={{ color: color.accent, fontSize: 15, fontWeight: '500' }}>Back</Text>
      </Pressable>
      <Title>screentime.md Pro</Title>
      <View
        style={{
          backgroundColor: ent.pro ? color.goodSoft : color.faint,
          borderRadius: 16,
          padding: 16,
          flexDirection: 'row',
          gap: 12,
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            backgroundColor: ent.pro ? color.good : color.muted,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={ent.pro ? 'checkmark' : 'lock-closed-outline'} size={18} color="#fff" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{ fontSize: 16, fontWeight: '600', color: ent.pro ? color.goodInk : color.ink }}
            testID="pro-headline"
          >
            {headline}
          </Text>
          <Text
            style={{ fontSize: 13, lineHeight: 19, color: ent.pro ? color.goodInk : color.text2 }}
          >
            {detail}
          </Text>
        </View>
      </View>
      {inTrial && (
        <Card style={{ gap: 10 }}>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              columnGap: 8,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.ink }}>Trial</Text>
            <Text style={[mono, { fontSize: 13, color: color.text2 }]}>
              day {trialDay} of {length}
            </Text>
          </View>
          <View
            style={{ height: 6, backgroundColor: color.faint, borderRadius: 3, overflow: 'hidden' }}
          >
            <View
              style={{
                height: 6,
                width: `${(trialDay / length) * 100}%`,
                backgroundColor: color.accent,
                borderRadius: 3,
              }}
            />
          </View>
          {!!reminder && reminder !== 'late' && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <Text style={[s.small, { flexGrow: 1 }]} testID="pro-reminder">
                {reminder === 'off'
                  ? 'No trial reminder: notifications are off.'
                  : `${reminder === 'scheduled' ? 'Reminder set for' : 'Trial reminder'} ${date(trialReminderAt(ent.trialEndsAt ?? now))}`}
              </Text>
              {reminder === 'ask' && <RemindMeButton onPress={remindMe} testID="pro-remind" />}
            </View>
          )}
        </Card>
      )}
      {ent.pro && (
        <Card padded={false}>
          {perks.map(([title, hint, href], i) => (
            <Row
              key={title}
              first={!i}
              title={title ?? ''}
              hint={hint ?? ''}
              onPress={() => router.push(/** @type {any} */ (href))}
            />
          ))}
        </Card>
      )}
      {!!message && <Banner>{message}</Banner>}
      {!ent.pro && <Button label="See plans" onPress={() => router.replace('/paywall?from=pro')} />}
      {ent.pro && ent.plan !== 'lifetime' && (
        <Button
          kind="outline"
          label="Manage subscription"
          onPress={() =>
            void manageSubscriptions().catch((e) => setMessage(String(e?.message ?? e)))
          }
        />
      )}
      {ent.pro && ent.plan === 'yearly' && (
        <Button
          kind="quiet"
          label="Switch to Lifetime"
          onPress={() => router.push('/paywall?from=pro')}
          testID="pro-lifetime"
        />
      )}
      <Button
        kind="quiet"
        label="Restore purchases"
        onPress={() =>
          void restore()
            .then((e) =>
              setMessage(
                e.pro ? 'Pro is active.' : `No purchase was found for this ${copy.storeAccount}.`,
              ),
            )
            .catch((e) => setMessage(String(e?.message ?? e)))
        }
      />
      {sampleMode && ent.pro && (
        // Sample builds only (App Review, e2e): see the lapsed paywall without waiting a week.
        <Button
          kind="quiet"
          label="Sample: end Pro now"
          onPress={() => {
            endSamplePro();
            router.replace('/lapsed');
          }}
          testID="sample-end-pro"
        />
      )}
    </Screen>
  );
}
