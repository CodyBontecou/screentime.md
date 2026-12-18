import { Platform, Text } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Label, Screen, Title, s } from '../ui/kit.js';
import { copy } from '../../client/platform.js';
import { SharingSwitch } from '../ui/milestones.js';

/** The privacy policy, the same as https://screentime.md/privacy/. */
export default function PrivacyScreen() {
  return (
    <Screen testID="screen-privacy" edges={['top', 'bottom']}>
      <Title>Privacy</Title>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          screentime.md has no account. It reads screen time on this phone and keeps your usage
          data, settings and export history on this phone. Unless you turn on screentime.md Cloud,
          we do not collect, receive or store your usage data.
        </Text>
        {Platform.OS === 'android' ? (
          <Text style={s.body}>
            Usage Access, which you turn on in Settings, and the list of apps installed on this
            phone are read on the phone. They are never uploaded, except inside the encrypted files
            of screentime.md Cloud if you turn it on.
          </Text>
        ) : null}
        <Text style={s.body}>
          Usage data leaves the phone only when you send it, and only to the place you choose: a
          folder, an endpoint you set up, or screentime.md Cloud. Folders and endpoints you choose
          are under your control, not ours.
        </Text>
      </Card>
      <Label>Anonymous setup counts</Label>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          The app can send anonymous counts of which setup steps are reached, such as “Screen Time
          access: granted”, with the app version and platform. Never usage data: no apps, websites,
          categories, minutes or device names. No identifiers, timestamps or cookies. Each step is
          counted at most once per install, and the server keeps only daily totals per country.
        </Text>
        <Text style={s.body}>
          In the EEA, the UK and Switzerland, or when the region is unknown, nothing is sent until
          you allow it. Elsewhere it is on by default. Turning it off also deletes counts not yet
          sent.
        </Text>
      </Card>
      <SharingSwitch />
      <Label>screentime.md Cloud</Label>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Optional, part of Pro, and off until you turn it on in Sync. It is end-to-end encrypted:
          the server never has your sync key, so it cannot read device names, dates, apps, websites
          or usage.
        </Text>
        <Text style={s.body}>
          The server stores the encrypted files and a hash of your group’s access token. To start a
          sync group the app sends proof of your purchase to the server, which checks it with{' '}
          {copy.store} and keeps only a keyed hash of the purchase id and the date Pro ends.
        </Text>
        <Text style={s.body}>
          Your IP address is used to rate-limit requests and appears in Cloudflare’s request logs
          (kept up to 7 days). Cloudflare runs the server on our behalf.
        </Text>
        <Text style={s.body}>
          When Pro has ended for a sync group, its data is deleted 30 days later. Sync › “Delete
          cloud data” deletes it from the server at once. Neither touches the data on your devices.
        </Text>
      </Card>
      <Label>On this phone</Label>
      <Card style={{ gap: 10 }}>
        <Text style={s.body}>
          Export history keeps dates, formats and file counts — never usage values. An endpoint
          token is stored in the {copy.secretStore}.
        </Text>
        <Text style={s.body}>
          Purchases are handled by {copy.store}. The app asks the store whether Pro is active. We
          never see your payment details.
        </Text>
        <Text style={s.body}>
          Questions or requests about your data: support@isolated.tech. The full policy is at
          screentime.md/privacy.
        </Text>
      </Card>
      <Button kind="outline" label="Done" onPress={() => router.back()} />
    </Screen>
  );
}
