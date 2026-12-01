// Shared by the phone-live-reload-sample scripts: the "Sample sync" folder that sample mode reads
// other devices from (client/devices.js), inside every booted simulator that has the app.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export const bundleId = 'tech.isolated.screentime';
export const liveDevice = {
  id: 'qa-live-mac',
  name: 'QA Live Mac',
  platform: 'macos',
  kind: 'computer',
};

/** Documents/Sample sync of each booted simulator with the app installed. */
export function sampleSyncFolders() {
  const list = JSON.parse(
    execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], { encoding: 'utf8' }),
  );
  const folders = [];
  for (const device of Object.values(list.devices).flat()) {
    let data;
    try {
      data = execFileSync('xcrun', ['simctl', 'get_app_container', device.udid, bundleId, 'data'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      continue; // app not installed on this simulator
    }
    folders.push({ udid: device.udid, path: join(data, 'Documents', 'Sample sync') });
  }
  if (!folders.length) throw new Error(`No booted simulator has ${bundleId} installed.`);
  return folders;
}
