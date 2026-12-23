// What the desktop myself.md test expects in the profile at each step (WANT):
//   connected: one automation, to myself.md, with the reviewer's account and an upload credential
//   history:   its history went (historyFrom cleared, "backfill" runs all ok)
//   gone:      no automations and no credential left (Remove disconnected it)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const profile = '/tmp/screentime-md-e2e/desktop-myselfmd';
const want = process.env.WANT;
const read = (/** @type {string} */ f) => {
  try {
    return JSON.parse(readFileSync(join(profile, 'data', f), 'utf8'));
  } catch {
    return null;
  }
};
const deadline = Date.now() + 20000;
for (;;) {
  try {
    const s = read('settings.json');
    const creds = read('myselfmd.json')?.credentials ?? {};
    const autos = s?.export?.automations ?? [];
    if (want === 'gone') {
      assert.equal(autos.length, 0);
      assert.equal(Object.keys(creds).length, 0, 'credential removed');
    } else {
      assert.equal(autos.length, 1);
      const a = autos[0];
      assert.equal(a.destination, 'myselfmd');
      assert.match(a.account, /@/);
      assert.match(creds[a.id] ?? '', /^mup_/);
      if (want === 'history') {
        assert.equal(a.historyFrom, null);
        const runs = s.export.history.filter((/** @type {any} */ r) => r.reason === 'backfill');
        assert.ok(runs.length >= 20, `history runs: ${runs.length}`);
        assert.ok(runs.every((/** @type {any} */ r) => r.ok));
      }
    }
    console.log(`ok: ${want}`);
    break;
  } catch (error) {
    if (Date.now() > deadline) throw error;
    await new Promise((r) => setTimeout(r, 500));
  }
}
