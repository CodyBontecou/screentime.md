// Shared by the desktop-focus-write scripts: the test profile's location and the Mac's console state.
import { execFileSync } from 'node:child_process';

/** Fixed so the test's launch args can name it. Rewritten by every run. */
export const profile = '/tmp/screentime-md-e2e/desktop-focus-write';

/** Switching the front app needs an unlocked console session (no monitor needed). */
export function assertUnlocked() {
  const root = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8' });
  if (/<key>IOConsoleLocked<\/key>\s*<true\/>/.test(root))
    throw new Error(
      "This Mac's screen is locked, so no app can come to the front. Unlock it (e.g. over Screen Sharing); Lock Screen › Require password: Never keeps it unlocked.",
    );
}

/** Bundle id of the front app, via lsappinfo (no Automation permission prompt). */
export function frontBundleId() {
  const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim();
  const info = execFileSync('lsappinfo', ['info', '-only', 'bundleid', asn], { encoding: 'utf8' });
  return /bundleID="([^"]+)"/.exec(info)?.[1] ?? null;
}
