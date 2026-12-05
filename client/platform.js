import { Platform } from 'react-native';

/** Words that differ between the iPhone and Android builds. Kept in one place so screens stay
 * the same and only the nouns change. */
const android = Platform.OS === 'android';
/** An iPad runs the iPhone build (`supportsTablet`), so iOS copy names the device it is on. */
const device = Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';

export const copy = {
  /** "This iPhone" / "This phone": this device's own series. */
  thisPhone: android ? 'This phone' : `This ${device}`,
  /** "phone" / "iPhone" / "iPad", lower-case after "this". */
  deviceNoun: android ? 'phone' : device,
  /** The app's own export folder as a destination. */
  onThisPhone: android ? 'In the app' : `On this ${device}`,
  documentsHint: android
    ? 'Kept inside screentime.md. Pick a folder to open notes in other apps.'
    : "The app's own folder in Files. Change it any time.",
  documentsPath: android ? 'In the app › Screen Time' : `Files › On My ${device} › screentime.md`,
  documentsRoot: android ? 'In the app' : `On this ${device}`,
  folderHint: android
    ? 'Any folder, including synced ones. Works with any Markdown app.'
    : 'iCloud Drive or any folder. Works with any Markdown app.',
  folderTitle: android ? 'A folder on this phone' : 'A folder in Files',
  folderShortTitle: android ? 'Folder' : 'Files folder',
  welcome: android
    ? 'screentime.md turns your screen time into notes and files you keep — in Obsidian, in any folder, or on your own server.'
    : 'screentime.md turns Screen Time into notes and files you keep — in Obsidian, in Files, or on your own server.',
  readJustNow: android
    ? 'Read from this phone just now. Save it to see how it looks in your notes.'
    : 'Read from Screen Time just now. Save it to see how it looks in your notes.',
  folderShortHint: android ? 'Any folder on this phone' : 'iCloud Drive or any folder',
  /** Where Whereday's Auto Export should save (Places setup). */
  wheredayFolderHint: android
    ? 'Format JSON, data Visits, saved to a folder on this phone'
    : 'Format JSON, data Visits, saved to a folder in Files',
  /** Where the endpoint token lives. */
  secretStore: android ? 'Android Keystore' : 'Keychain',
  /** Android blocks cleartext HTTP (target SDK 36); iOS allows it on the local network. */
  localHttp: !android,
  endpointRule: android
    ? 'Use an https URL. Android allows only https, also on a local network.'
    : 'Use an https URL (http works only on a local network).',
  store: android ? 'Google Play' : 'the App Store',
  storeTitle: android ? 'Google Play' : 'The App Store',
  /** The store account purchases belong to. */
  storeAccount: android ? 'Google account' : 'Apple ID',
  /** The paywall's Terms link: Apple's standard EULA on the App Store, our own terms on Play. */
  termsUrl: android
    ? 'https://screentime.md/terms'
    : 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
  manageSubscriptions: android
    ? 'Google Play › Payments & subscriptions › Subscriptions'
    : 'Settings › Apple ID › Subscriptions',
  /** Why a view-only phone writes no days of its own. */
  noOwnData: android
    ? "This phone doesn't have Usage Access, so it writes no days."
    : `This ${device} can't share its own Screen Time, so it writes no days.`,
  noOwnDataConnected: android
    ? "This phone doesn't have Usage Access, so it shows your other devices."
    : `This ${device} can't share its own Screen Time, so it shows your other devices.`,
  noOwnDataExport: android
    ? "All devices. This phone doesn't have Usage Access, so exports hold your other devices."
    : `All devices. This ${device} can't share its own Screen Time, so exports hold your other devices.`,
  viewOnlyRow: android
    ? 'View only: Usage Access is off for this phone'
    : `View only: this ${device} has no Screen Time data access`,
  /** The system that decides when background work runs. */
  backgroundOS: android ? 'Android' : 'iOS',
  /** When background runs are unavailable. */
  backgroundOff: android
    ? 'Background work is restricted for screentime.md, so exports, sync and nudges run when you open the app. Allow background use in Settings › Apps › screentime.md › App battery usage.'
    : 'Background App Refresh is off, so exports, sync and nudges run when you open the app. Turn it on in Settings › General for them to run in the background.',
  usageAccess: android ? 'Usage Access' : 'Screen Time access',
  /** What the access screen says the app reads. */
  reads: android
    ? 'Time per app, by hour, and how often you unlock the phone.'
    : 'Time per app and website, by hour. Pickups and notifications.',
  pickupsTitle: android ? 'Pickups' : 'Pickups and notifications',
  pickupsHint: android
    ? 'How often you unlocked the phone, and the first app you opened.'
    : 'How often you picked up the phone, per app.',
  /** The sync folder: iCloud Drive on iPhone; Android has no iCloud, so any folder that a sync
   * app (Syncthing, Dropbox, Google Drive, …) shares with the computer. */
  syncFolderIntro: android
    ? 'Pick a folder that also syncs to your Mac, for example with Syncthing, Dropbox or Google Drive, and choose it here.'
    : 'Pick a folder that also syncs to your Mac. iCloud Drive works best: create a folder there (for example “screentime.md sync”) and choose it here.',
  /** Onboarding's sync choice next to screentime.md Cloud. */
  syncOptionFolder: android ? 'A synced folder' : 'iCloud Drive folder',
  syncOptionFolderHint: android
    ? 'Syncthing, Dropbox or Google Drive. Create a folder like “screentime.md sync” and pick it here and on your Mac.'
    : 'Create a folder like “screentime.md sync” and pick it here and on your Mac.',
  waitingForMac: android
    ? 'Install screentime.md on your Mac and choose the same folder. Its files appear here once your sync app has copied them.'
    : 'Install screentime.md on your Mac and choose the same folder. Its files appear here once iCloud has synced them.',
};
