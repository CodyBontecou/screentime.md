import { useEffect, useState } from 'react';
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Banner, Button, Card, Label, Row, Title, Toggle, TopLink, color, s } from './kit.js';
import { connectMyself, myselfStatus } from '../../client/myselfmd.js';
import { historyStart as coreHistoryStart, usedLabel } from '../../core/myselfmd.js';
import { device } from '../../client/platform.js';

/** The first day "Also send history" offers, YYYY-MM-DD (core/myselfmd.js). */
export const historyStart = (now = new Date()) => coreHistoryStart(now);

/** "Nov 24". @param {string} date YYYY-MM-DD */
export function shortDate(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

const points = [
  [
    'What goes up',
    'Only what your myself.md automations send, when they run, or a day you export once.',
  ],
  [
    'How it’s kept',
    'Encrypted at rest. Unlike screentime.md Cloud, myself.md can read it, so it can run your agents and insights.',
  ],
  [
    'Across your apps',
    'See late-night phone use next to your sleep from Health.md and your days from Whereday.',
  ],
  [
    'Private until you share',
    'Nothing is shared with anyone until you choose who sees what on myself.md.',
  ],
];

/** Connect to myself.md: what it is, then sign-in in the browser sheet. On Android Google comes
 * first. `profile` is the automation (or `once` for Export once) the connection belongs to.
 * @param {{visible:boolean,profile:{id:string,name:string,schedule:string},onConnected:(account:{email:string,usedBytes:number|null})=>void,onClose:()=>void}} props */
export function ConnectSheet({ visible, profile, onConnected, onClose }) {
  const [busy, setBusy] = useState(/** @type {'apple'|'google'|'other'|null} */ (null));
  const [error, setError] = useState('');
  /** @param {'apple'|'google'|'other'} provider 'other': myself.md's own page, every way in */
  const go = async (provider) => {
    setBusy(provider);
    setError('');
    try {
      const summary = await connectMyself(profile, provider === 'other' ? undefined : provider);
      onConnected({ email: summary.email, usedBytes: summary.usedBytes });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Sign-in to myself.md failed. Try again.';
      if (!/cancelled/i.test(message)) setError(message);
    } finally {
      setBusy(null);
    }
  };
  /** @type {('apple'|'google')[]} */
  const providers = Platform.OS === 'android' ? ['google', 'apple'] : ['apple', 'google'];
  const android = Platform.OS === 'android';
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      // iOS: the system page sheet. Android has none for a Modal, so it draws one: a card from
      // the bottom over a dimmed screen, like the iOS sheet (canvas note).
      {...(android
        ? { transparent: true, statusBarTranslucent: true }
        : { presentationStyle: /** @type {const} */ ('pageSheet') })}
      onRequestClose={onClose}
    >
      {android && (
        // The sheet draws under the status bar (statusBarTranslucent), which takes its own taps
        // and is taller around a camera cutout: the strip that closes it starts below that.
        <View style={{ paddingTop: insets.top, backgroundColor: 'rgba(0,0,0,0.35)' }}>
          <Pressable
            accessibilityLabel="Close"
            onPress={onClose}
            style={{ height: 48 }}
            testID="myselfmd-connect-backdrop"
          />
        </View>
      )}
      <SafeAreaView
        edges={android ? ['bottom'] : ['top', 'bottom', 'left', 'right']}
        style={[
          { flex: 1, backgroundColor: color.ground },
          android && { borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
        ]}
        testID="myselfmd-connect"
      >
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
          <TopLink label="Cancel" onPress={onClose} testID="myselfmd-connect-cancel" />
          <Title>Connect to myself.md</Title>
          <Text style={{ fontSize: 15, lineHeight: 21, color: color.text2 }}>
            Send your exports to your own myself.md account, where you explore them on the web and
            your agents can find patterns in them.
          </Text>
          <Card>
            <View style={{ gap: 12 }}>
              {points.map(([title, text]) => (
                <View key={title} style={{ gap: 2 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>{title}</Text>
                  <Text style={{ fontSize: 14, lineHeight: 19, color: color.text2 }}>{text}</Text>
                </View>
              ))}
            </View>
          </Card>
          {!!error && (
            <Banner tone="warn" testID="myselfmd-connect-error">
              {error}
            </Banner>
          )}
          {providers.map((p, i) => (
            <Button
              key={p}
              kind={i === 0 ? 'primary' : 'outline'}
              label={
                busy === p ? 'Signing in…' : `Continue with ${p === 'apple' ? 'Apple' : 'Google'}`
              }
              disabled={busy !== null}
              onPress={() => void go(p)}
              testID={`myselfmd-continue-${p}`}
            />
          ))}
          <Text style={[s.small, { textAlign: 'center' }]}>
            Already use myself.md?{' '}
            <Text
              onPress={() => (busy === null ? void go('other') : undefined)}
              accessibilityRole="link"
              style={{ color: color.accent }}
              testID="myselfmd-continue-other"
            >
              Sign in with the same account.
            </Text>
          </Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** The connected account and its storage, read from myself.md when shown. A failed read keeps
 * the saved email. @param {{profileId:string,email:string}} props */
export function useMyselfAccount({ profileId, email }) {
  const [state, setState] = useState(
    /** @type {{email:string,used:string,openUrl:string,error:string}} */ ({
      email,
      used: '',
      openUrl: '',
      error: '',
    }),
  );
  useEffect(() => {
    if (!email) return;
    let live = true;
    myselfStatus(profileId)
      .then((st) => {
        if (live)
          setState({
            email: st.email || email,
            used: usedLabel(st.usedBytes),
            openUrl: st.openUrl,
            error: '',
          });
      })
      .catch((/** @type {unknown} */ e) => {
        if (live)
          setState((x) => ({ ...x, error: e instanceof Error ? e.message : 'Not reachable.' }));
      });
    return () => {
      live = false;
    };
  }, [profileId, email]);
  return state;
}

/** The myself.md destination in the editor and Export once: the account, or Connect, and
 * "Also send history from [date]" once connected.
 * @param {{profile:{id:string,name:string,schedule:string},account:string,historyFrom:string|null,offerHistory:boolean,onChange:(patch:{account?:string,historyFrom?:string|null})=>void}} props */
export function MyselfDestination({ profile, account, historyFrom, offerHistory, onChange }) {
  const [connecting, setConnecting] = useState(false);
  const status = useMyselfAccount({ profileId: profile.id, email: account });
  const from = historyStart();
  return (
    <View style={{ padding: 14, gap: 10, borderTopWidth: 1, borderTopColor: color.faint }}>
      {account ? (
        <Row
          first
          title={status.email}
          hint={status.error || status.used || 'myself.md'}
          testID="myselfmd-account"
          right={
            status.openUrl ? (
              <Button
                kind="quiet"
                label="Storage"
                onPress={() => void Linking.openURL(status.openUrl)}
                testID="myselfmd-storage"
              />
            ) : undefined
          }
        />
      ) : (
        <Button
          label="Connect to myself.md"
          onPress={() => setConnecting(true)}
          testID="myselfmd-connect-open"
        />
      )}
      <Text style={s.small}>
        Sends this {device}’s screen time as myself.md records. Days myself.md already has are
        skipped.
      </Text>
      {!!account && offerHistory && (
        <Card padded={false}>
          <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
            <Label>History</Label>
          </View>
          <Row
            first
            title={`Also send history from ${shortDate(from)}`}
            hint={
              historyFrom
                ? 'Sent once, in the background, after you save.'
                : 'Screen Time keeps about four weeks.'
            }
            right={
              <Toggle
                value={!!historyFrom}
                onChange={(on) => onChange({ historyFrom: on ? from : null })}
                label={`Also send history from ${shortDate(from)}`}
                testID="myselfmd-history"
              />
            }
          />
        </Card>
      )}
      <ConnectSheet
        visible={connecting}
        profile={profile}
        onClose={() => setConnecting(false)}
        onConnected={(a) => {
          setConnecting(false);
          // The first time, offer the history right away.
          onChange({ account: a.email, ...(offerHistory ? { historyFrom: from } : {}) });
        }}
      />
    </View>
  );
}

/** The fix for a failed myself.md run: Sign in (connects again), Manage storage, Open myself.md
 * (a parent's approval) or Restore Pro. Nothing for failures without one.
 * @param {{entry:import('../../client/store.js').HistoryEntry,profile:{id:string,name:string,schedule:string}|null,openUrl?:string,onConnected?:(account:{email:string})=>void,testID?:string}} props */
export function MyselfFix({ entry, profile, openUrl, onConnected, testID = 'myselfmd-fix' }) {
  const [connecting, setConnecting] = useState(false);
  const fix = entry.fix;
  if (!fix) return null;
  const url = fix.url || openUrl || '';
  if (fix.kind === 'signin')
    return profile ? (
      <>
        <Button
          kind="outline"
          label="Sign in"
          onPress={() => setConnecting(true)}
          testID={testID}
        />
        <ConnectSheet
          visible={connecting}
          profile={profile}
          onClose={() => setConnecting(false)}
          onConnected={(a) => {
            setConnecting(false);
            onConnected?.(a);
          }}
        />
      </>
    ) : null;
  if (fix.kind === 'restore')
    return (
      <Button
        kind="outline"
        label="Restore Pro"
        onPress={() => router.push('/paywall?from=pro')}
        testID={testID}
      />
    );
  if ((fix.kind === 'storage' || fix.kind === 'consent' || fix.kind === 'plan') && url)
    return (
      <Button
        kind="outline"
        label={fix.kind === 'storage' ? 'Manage storage' : 'Open myself.md'}
        onPress={() => void Linking.openURL(url)}
        testID={testID}
      />
    );
  return null;
}
