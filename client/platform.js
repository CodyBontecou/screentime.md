import { Platform } from 'react-native';

/** Words that differ between the iPhone and Android builds. Kept in one place so screens stay
 * the same and only the nouns change. */
const android = Platform.OS === 'android';

export const copy = {
  /** "This iPhone" / "This phone": this device's own series. */
  thisPhone: android ? 'This phone' : 'This iPhone',
  /** The app's own export folder as a destination. */
  onThisPhone: android ? 'In the app' : 'On this iPhone',
  documentsHint: android
    ? 'Kept inside screentime.md. Pick a folder to open notes in other apps.'
    : "The app's own folder in Files. Change it any time.",
  documentsPath: android ? 'In the app › Screen Time' : 'Files › On My iPhone › screentime.md',
  documentsRoot: android ? 'In the app' : 'On this iPhone',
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
  /** Where the endpoint token lives. */
  secretStore: android ? 'Android Keystore' : 'Keychain',
  store: android ? 'Google Play' : 'the App Store',
  storeTitle: android ? 'Google Play' : 'The App Store',
  /** The store account purchases belong to. */
  storeAccount: android ? 'Google account' : 'Apple ID',
  manageSubscriptions: android
    ? 'Google Play › Payments & subscriptions › Subscriptions'
    : 'Settings › Apple ID › Subscriptions',
  /** Why a view-only phone writes no days of its own. */
  noOwnData: android
    ? "This phone doesn't have Usage Access, so it writes no days."
    : "This iPhone can't share its own Screen Time, so it writes no days.",
  noOwnDataConnected: android
    ? "This phone doesn't have Usage Access, so it shows your other devices."
    : "This iPhone can't share its own Screen Time, so it shows your other devices.",
  noOwnDataExport: android
    ? "All devices. This phone doesn't have Usage Access, so exports hold your other devices."
    : "All devices. This iPhone can't share its own Screen Time, so exports hold your other devices.",
  viewOnlyRow: android
    ? 'View only: Usage Access is off for this phone'
    : 'View only: this iPhone has no Screen Time data access',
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
  syncStepBody: android
    ? 'Choose a folder that a sync app shares with your Mac. This phone writes its screen time there, and the screentime.md Mac app does the same, so both show all your devices.'
    : 'Choose a folder in iCloud Drive. This phone writes its screen time there, and the screentime.md Mac app does the same, so both show all your devices.',
  syncStepFolderTitle: android ? 'A synced folder.' : 'iCloud Drive.',
  syncStepFolderBody: android
    ? 'Syncthing, Dropbox or Google Drive. Create a folder like “screentime.md sync” and pick it.'
    : 'Create a folder like “screentime.md sync” and pick it.',
  waitingForMac: android
    ? 'Install screentime.md on your Mac and choose the same folder. Its files appear here once your sync app has copied them.'
    : 'Install screentime.md on your Mac and choose the same folder. Its files appear here once iCloud has synced them.',
};
