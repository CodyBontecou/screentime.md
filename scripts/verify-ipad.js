import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

/** Checks the iPad wording (client/platform.js, client/usage.js) and that a native Screen Time
 * authorization error never reaches the user (client/access.js). react-native and expo are
 * replaced by stand-ins; Platform.isPad is switched per case. */
Object.assign(globalThis, { __DEV__: false });
/** @type {{OS:string,isPad:boolean,authorize:()=>Promise<string>}} */
const state = { OS: 'ios', isPad: false, authorize: async () => 'authorized' };
Object.assign(globalThis, { __state: state });
/** @type {Record<string,string>} */
const mocks = {
  'react-native': `export const Platform = { get OS() { return globalThis.__state.OS; }, get isPad() { return globalThis.__state.isPad; } };`,
  expo: `export const requireOptionalNativeModule = () => ({ status: async () => 'notDetermined', authorize: () => globalThis.__state.authorize() });`,
};
registerHooks({
  resolve(specifier, context, next) {
    return specifier in mocks
      ? { url: `mock:${specifier}`, shortCircuit: true }
      : next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('mock:')) return next(url, context);
    return { format: 'module', source: mocks[url.slice(5)] ?? '', shortCircuit: true };
  },
});

/** @param {boolean} isPad */
async function load(isPad) {
  state.OS = 'ios';
  state.isPad = isPad;
  return import(`../client/platform.js?pad=${isPad}`);
}
const usage = await import('../client/usage.js');
const { requestUsageAccess } = await import('../client/access.js');

test('iPad wording', async () => {
  const { copy, device } = await load(true);
  assert.equal(device, 'iPad');
  assert.equal(copy.thisPhone, 'This iPad');
  assert.equal(copy.onThisPhone, 'On this iPad');
  assert.equal(copy.documentsPath, 'Files › On My iPad › screentime.md');
  assert.match(usage.noAccessMessage('limited'), /This iPad can't share/);
  for (const text of Object.values(copy).filter((v) => typeof v === 'string'))
    assert.doesNotMatch(text, /iPhone/);
});

test('iPhone wording', async () => {
  const { copy, device } = await load(false);
  assert.equal(device, 'iPhone');
  assert.equal(copy.thisPhone, 'This iPhone');
  assert.equal(copy.documentsPath, 'Files › On My iPhone › screentime.md');
  assert.match(usage.noAccessMessage('limited'), /This iPhone can't share/);
  assert.doesNotMatch(usage.noAccessMessage('limited'), /iPad/);
  // Skipped or refused access can still be turned on: never blame the region for it.
  for (const status of ['not-requested', 'denied']) {
    assert.equal(usage.cannotShare(status), false);
    assert.doesNotMatch(usage.noAccessMessage(status), /EU|can't share/);
  }
  assert.equal(usage.cannotShare('limited'), true);
});

test('sync.js and which-iphone.js use the device noun', () => {
  const sync = readFileSync('client/sync.js', 'utf8');
  assert.match(sync, /import \{ device \} from '\.\/platform\.js'/);
  assert.match(sync, /more than one \$\{device\} on this account/);
  const which = readFileSync('src/app/which-iphone.js', 'utf8');
  assert.match(which, /Which \$\{device\} is this\?/);
});

test('a native authorization error shows only the fixed message', async () => {
  state.OS = 'ios';
  for (const text of [
    'FamilyControls.FamilyControlsError error 1',
    'Denied: com.apple.x',
    'boom',
  ]) {
    state.authorize = async () => {
      throw new Error(text);
    };
    const result = await requestUsageAccess();
    assert.equal(result.status, 'denied');
    assert.equal(result.message, 'Screen time access was not granted. Try again.');
    assert.ok(!result.message.includes(text));
  }
  // The onboarding access step can't run in node; check its source shows the same fixed text.
  const onboarding = readFileSync('src/app/onboarding.js', 'utf8');
  assert.doesNotMatch(onboarding, /message: e instanceof Error \? e\.message : 'Access/);
  assert.match(
    onboarding,
    /status: 'denied',\n\s+message: 'Screen time access was not granted\. Try again\.'/,
  );
});
