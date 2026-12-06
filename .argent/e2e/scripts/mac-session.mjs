// Shared by the desktop-focus-write scripts: the test profile's location and the Mac's console state.
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';

/** Fixed so the test's launch args can name it. Rewritten by every run. */
export const profile = '/tmp/screentime-md-e2e/desktop-focus-write';

/** Switching the front app needs this user's console session unlocked (no monitor needed).
 * Checks this user's own session: the Mac-wide IOConsoleLocked is also true when another user's
 * session (fast user switching) is locked. */
export function assertUnlocked() {
  const root = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8' });
  const user = userInfo().username;
  const sessions = root.split('<dict>').filter((d) => d.includes('kCGSSessionUserNameKey'));
  const mine = sessions.find((d) =>
    new RegExp(`<key>kCGSSessionUserNameKey</key>\\s*<string>${user}</string>`).test(d),
  );
  if (!mine || /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(mine))
    throw new Error(
      "This Mac's screen is locked for this user, so no app can come to the front. Unlock it (e.g. over Screen Sharing); Lock Screen › Require password: Never keeps it unlocked.",
    );
}

/** Bundle id of the front app, via lsappinfo (no Automation permission prompt). */
export function frontBundleId() {
  const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim();
  const info = execFileSync('lsappinfo', ['info', '-only', 'bundleid', asn], { encoding: 'utf8' });
  return /bundleID="([^"]+)"/.exec(info)?.[1] ?? null;
}
