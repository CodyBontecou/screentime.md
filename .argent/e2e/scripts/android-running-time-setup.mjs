// Mutes the phone's media volume and serves a page with a looping tone to it at
// http://localhost:8765/ (adb reverse to a local server). Chrome playing it is the background app
// with a foreground service (media playback) that the test needs.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adb } from './android-adb.mjs';

const dir = '/tmp/screentime-md-e2e/android-running-time';
const port = 8765;
mkdirSync(dir, { recursive: true });

adb(['shell', 'cmd', 'media_session', 'volume', '--stream', '3', '--set', '0']);
console.log('media volume set to 0');

// 10 s of a 440 Hz tone, 8 kHz 16-bit mono WAV, looped by the page.
const rate = 8000;
const samples = rate * 10;
const wav = Buffer.alloc(44 + samples * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + samples * 2, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++)
  wav.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
writeFileSync(join(dir, 'tone.wav'), wav);
writeFileSync(
  join(dir, 'index.html'),
  `<!doctype html><meta name=viewport content="width=device-width"><title>Tone</title>
<audio id=a src=tone.wav loop></audio>
<button id=play style="font-size:2em;margin:2em" onclick="a.play().then(()=>s.textContent='Playing')">Play tone</button>
<p id=s>Stopped</p>
`,
);

// A detached server outlives this script; the cleanup script stops it by its pid file.
const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
  cwd: dir,
  detached: true,
  stdio: 'ignore',
});
server.unref();
writeFileSync(join(dir, 'server.pid'), String(server.pid));
adb(['reverse', `tcp:${port}`, `tcp:${port}`]);
for (let i = 0; i < 20; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
console.log(`tone page served at http://localhost:${port}/ on the phone`);
