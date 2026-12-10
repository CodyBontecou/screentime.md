// adb for the Android e2e scripts: the run's device (ARGENT_DEVICE_ID, set by the e2e runner), else
// ANDROID_SERIAL, else the only connected device.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const sdkAdb = join(homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb');
const bin = existsSync(sdkAdb) ? sdkAdb : 'adb';
// adb 37 on macOS crashes at start with mDNS discovery on.
const env = { ...process.env, ADB_MDNS: '0' };

/** The target serial. Several devices and no ANDROID_SERIAL is an error, never a guess. */
export function serial() {
  if (process.env.ARGENT_DEVICE_PLATFORM === 'android' && process.env.ARGENT_DEVICE_ID)
    return process.env.ARGENT_DEVICE_ID;
  if (process.env.ANDROID_SERIAL) return process.env.ANDROID_SERIAL;
  const out = execFileSync(bin, ['devices'], { encoding: 'utf8', env });
  const found = out
    .split('\n')
    .slice(1)
    .map((l) => l.split('\t'))
    .filter((p) => p[1] === 'device')
    .map((p) => p[0]);
  if (found.length !== 1)
    throw new Error(`Set ANDROID_SERIAL: ${found.length} Android devices are connected.`);
  return found[0];
}

/** Run adb against the target device. @param {string[]} args */
export function adb(args) {
  return execFileSync(bin, ['-s', serial(), ...args], { encoding: 'utf8', env });
}
