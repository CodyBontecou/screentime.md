// Removes the QA Live Mac's files from the Sample sync folder (setup and cleanup).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { liveDevice, sampleSyncFolders } from './sim-sample-sync.mjs';

for (const { udid, path } of sampleSyncFolders()) {
  rmSync(join(path, 'screentime.md', 'devices', liveDevice.id), { recursive: true, force: true });
  console.log(`removed ${liveDevice.id} on ${udid}`);
}
