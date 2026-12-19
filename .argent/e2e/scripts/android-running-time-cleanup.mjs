// Stops the tone (pauses the active media session), removes the port forward and stops the
// local server the setup script started. Media volume stays at 0.
import { readFileSync, rmSync } from 'node:fs';
import { adb } from './android-adb.mjs';

const dir = '/tmp/screentime-md-e2e/android-running-time';
adb(['shell', 'cmd', 'media_session', 'dispatch', 'pause']);
try {
  adb(['reverse', '--remove', 'tcp:8765']);
} catch {}
try {
  process.kill(Number(readFileSync(`${dir}/server.pid`, 'utf8')));
} catch {}
rmSync(`${dir}/server.pid`, { force: true });
console.log('tone paused, server stopped');
