import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  allowedMilestone,
  batchLimit,
  consentBasis,
  emptyMilestoneState,
  milestoneLabels,
  parseMilestoneState,
  parseRegion,
  queueLimit,
  sendableVersion,
  welcomePresentation,
} from '../core/milestones.js';
import { createRecorder } from '../client/milestone-recorder.js';

/** Anonymous setup counts (docs/analytics/app-milestones.md): the contract, consent table, queue
 * and delivery rules, run in Node against the recorder with fake storage and network. */

/** @typedef {import('../core/milestones.js').MilestoneState} MilestoneState */
/** @typedef {import('../core/milestones.js').RegionRule} RegionRule */

/** @param {{delivery?:import('../client/milestone-recorder.js').Delivery,version?:unknown,stored?:MilestoneState,statuses?:(number|null)[],region?:RegionRule|null,lookup?:boolean,override?:RegionRule|null}} [o] */
function setup(o = {}) {
  /** @type {MilestoneState|null} */
  let saved = o.stored ?? null;
  /** @type {any[]} */
  const sent = [];
  /** @type {string[]} */
  const logs = [];
  const statuses = [...(o.statuses ?? [])];
  let lookups = 0;
  const recorder = createRecorder({
    delivery: o.delivery ?? 'production',
    platform: 'ios',
    version: 'version' in o ? o.version : '1.0',
    load: () => saved ?? emptyMilestoneState(),
    save: (s) => void (saved = JSON.parse(JSON.stringify(s))),
    send: async (body) => {
      sent.push(JSON.parse(body));
      return statuses.length ? (statuses.shift() ?? null) : 204;
    },
    lookup:
      o.lookup === false
        ? null
        : async () => {
            lookups++;
            return o.region === undefined ? 'opt-out' : o.region;
          },
    override: o.override ?? null,
    log: (line) => void logs.push(line),
  });
  return { recorder, sent, logs, saved: () => saved, lookups: () => lookups };
}

/** @type {[string, () => void | Promise<void>][]} */
const tests = [];
/** @param {string} name @param {() => void | Promise<void>} fn */
const test = (name, fn) => void tests.push([name, fn]);

test('the contract: names and labels match the wire patterns', () => {
  const names = Object.keys(milestoneLabels);
  assert.ok(names.length >= 8 && names.length <= 15, `${names.length} names`);
  for (const [name, labels] of Object.entries(milestoneLabels)) {
    assert.match(name, /^[a-z][a-z0-9_]{0,39}$/);
    for (const label of labels) assert.match(label, /^[a-z0-9_]{0,40}$/);
  }
  assert.ok(allowedMilestone({ name: 'onboarding_step', label: 'welcome' }));
  assert.ok(allowedMilestone({ name: 'demo_start', label: '' }));
  assert.ok(!allowedMilestone({ name: 'onboarding_step', label: '' }));
  assert.ok(!allowedMilestone({ name: 'toString', label: '' }));
  assert.ok(!allowedMilestone({ name: 'app', label: 'instagram' }));
});

test('the contract doc lists exactly the names and labels the app sends', () => {
  const doc = readFileSync(
    fileURLToPath(new URL('../docs/analytics/app-milestones.md', import.meta.url).href),
    'utf8',
  );
  /** @type {Record<string,string[]>} */
  const table = {};
  for (const m of doc.matchAll(/^\|\s*`([a-z0-9_]+)`\s*\|([^|]*)\|/gm)) {
    const labels = [...(m[2] ?? '').matchAll(/`([a-z0-9_]*)`/g)].map((l) => l[1] ?? '');
    // A name without labels is written `(none)` and sends label "".
    table[m[1] ?? ''] = labels.length ? labels : [''];
  }
  assert.deepEqual(
    table,
    Object.fromEntries(Object.entries(milestoneLabels).map(([n, l]) => [n, [...l]])),
  );
});

test('version filter: MAJOR.MINOR[.PATCH] only', () => {
  assert.equal(sendableVersion('1.0'), '1.0');
  assert.equal(sendableVersion('1.2.3'), '1.2.3');
  for (const bad of ['1.0-e2e', '1', '1.0.0.1', '1000.0', 'v1.0', '', null, 1.0])
    assert.equal(sendableVersion(bad), null, String(bad));
});

test('region answer parsing', () => {
  assert.equal(parseRegion({ rule: 'opt-in' }), 'opt-in');
  assert.equal(parseRegion({ rule: 'opt-out' }), 'opt-out');
  assert.equal(parseRegion({ rule: 'maybe' }), null);
  assert.equal(parseRegion(null), null);
  assert.equal(parseRegion('opt-out'), null);
});

test('consent table: region x choice', () => {
  /** @type {[RegionRule|null, import('../core/milestones.js').Choice, string|null][]} */
  const table = [
    ['opt-out', 'undecided', 'default'],
    ['opt-out', 'allowed', 'explicit'],
    ['opt-out', 'declined', null],
    ['opt-in', 'undecided', null],
    ['opt-in', 'allowed', 'explicit'],
    ['opt-in', 'declined', null],
    [null, 'undecided', null],
    [null, 'allowed', 'explicit'],
    [null, 'declined', null],
  ];
  for (const [rule, choice, want] of table)
    assert.equal(consentBasis(rule, choice), want, `${rule} ${choice}`);
  assert.equal(welcomePresentation('opt-out', true, 'undecided'), 'notice');
  assert.equal(welcomePresentation('opt-in', true, 'undecided'), 'prompt');
  assert.equal(welcomePresentation(null, true, 'undecided'), 'prompt');
  assert.equal(welcomePresentation('opt-out', false, 'undecided'), 'none');
  assert.equal(welcomePresentation('opt-in', true, 'allowed'), 'none');
  assert.equal(welcomePresentation('opt-out', true, 'declined'), 'none');
});

test('opt-out region: on by default, sent with consent "default" and exact keys', async () => {
  const t = setup({ region: 'opt-out' });
  await t.recorder.start();
  assert.equal(t.recorder.view().welcome, 'notice');
  assert.equal(t.recorder.view().sharing, true);
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.deepEqual(
    [...t.sent],
    [
      {
        consent: 'default',
        platform: 'ios',
        version: '1.0',
        events: [{ name: 'onboarding_step', label: 'welcome' }],
      },
    ],
  );
  assert.deepEqual(Object.keys(t.sent[0]), ['consent', 'platform', 'version', 'events']);
  assert.deepEqual(Object.keys(t.sent[0].events[0]), ['name', 'label']);
  assert.deepEqual(t.saved()?.regionRule, 'opt-out');
});

test('opt-in region: nothing recorded or sent until Allow, then "explicit"', async () => {
  const t = setup({ region: 'opt-in' });
  await t.recorder.start();
  assert.equal(t.recorder.view().welcome, 'prompt');
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.equal(t.sent.length, 0);
  assert.deepEqual(t.recorder.state().recorded, []);
  t.recorder.allow();
  assert.equal(t.recorder.view().welcome, 'none');
  t.recorder.record('onboarding_step', 'data');
  await t.recorder.flush();
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].consent, 'explicit');
  assert.deepEqual(t.sent[0].events, [{ name: 'onboarding_step', label: 'data' }]);
});

test('a failed region lookup counts as opt-in and is asked again next launch', async () => {
  const t = setup({ region: null });
  await t.recorder.start();
  assert.equal(t.recorder.view().welcome, 'prompt');
  assert.equal(t.recorder.view().sharing, false);
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.equal(t.sent.length, 0);
  assert.equal(t.saved()?.regionRule ?? null, null);
  // Next launch, same storage: the lookup runs again.
  const next = setup({ region: 'opt-out', stored: t.saved() ?? emptyMilestoneState() });
  await next.recorder.start();
  assert.equal(next.lookups(), 1);
  assert.equal(next.recorder.view().sharing, true);
});

test('a cached region is not looked up again', async () => {
  const t = setup({ stored: { ...emptyMilestoneState(), regionRule: 'opt-in' } });
  await t.recorder.start();
  assert.equal(t.lookups(), 0);
  assert.equal(t.recorder.view().welcome, 'prompt');
});

test('milestones reached during the lookup: queued for opt-out, dropped for opt-in', async () => {
  for (const [region, want] of /** @type {const} */ ([
    ['opt-out', 1],
    ['opt-in', 0],
  ])) {
    const t = setup({ region });
    t.recorder.record('onboarding_step', 'welcome');
    t.recorder.record('onboarding_step', 'welcome');
    await t.recorder.start();
    assert.equal(t.sent.flatMap((b) => b.events).length, want, region);
    assert.equal(t.recorder.state().queue.length, 0);
  }
});

test('once per install: a pair is recorded once, even across launches', async () => {
  const t = setup({ region: 'opt-out' });
  await t.recorder.start();
  t.recorder.record('onboarding_step', 'welcome');
  t.recorder.record('onboarding_step', 'welcome');
  t.recorder.record('onboarding_step', 'data');
  await t.recorder.flush();
  assert.equal(t.sent[0].events.length, 2);
  const next = setup({ stored: t.saved() ?? emptyMilestoneState() });
  await next.recorder.start();
  next.recorder.record('onboarding_step', 'welcome');
  await next.recorder.flush();
  assert.equal(next.sent.length, 0);
});

test('queue cap 50: new ones past it are dropped (and stay unrecorded)', async () => {
  assert.equal(queueLimit, 50);
  const full = Array.from({ length: 50 }, () => ({ name: 'demo_start', label: '' }));
  const t = setup({
    stored: { ...emptyMilestoneState(), regionRule: 'opt-out', queue: full },
    statuses: [500],
  });
  await t.recorder.start();
  t.recorder.record('onboarding_step', 'welcome');
  assert.equal(t.recorder.state().queue.length, 50);
  assert.ok(!t.recorder.state().recorded.includes('onboarding_step|welcome'));
});

test('batches of at most 20; a failed batch keeps the rest for the next trigger', async () => {
  assert.equal(batchLimit, 20);
  const t = setup({ region: 'opt-out', statuses: [500] });
  await t.recorder.start();
  for (const [name, labels] of Object.entries(milestoneLabels))
    for (const label of labels) t.recorder.record(/** @type {any} */ (name), label);
  const total = Object.values(milestoneLabels).flat().length;
  assert.equal(t.recorder.state().queue.length, total);
  await t.recorder.flush();
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].events.length, 20);
  assert.equal(t.recorder.state().queue.length, total, '500 keeps everything');
  await t.recorder.flush();
  const sizes = t.sent.slice(1).map((b) => b.events.length);
  assert.deepEqual(sizes, [20, 20, total - 40]);
  assert.equal(t.recorder.state().queue.length, 0);
  for (const b of t.sent) assert.ok(JSON.stringify(b).length <= 4000);
});

test('the stored queue is capped at 50 and filtered to the contract', () => {
  const queue = Array.from({ length: 70 }, () => ({ name: 'demo_start', label: '' }));
  queue.unshift({ name: 'app_name', label: 'instagram' });
  const s = parseMilestoneState({ queue, choice: 'allowed', regionRule: 'opt-in', recorded: [1] });
  assert.equal(s.queue.length, 50);
  assert.ok(s.queue.every((e) => e.name === 'demo_start'));
  assert.equal(s.choice, 'allowed');
  assert.deepEqual(s.recorded, []);
  assert.deepEqual(parseMilestoneState('junk'), emptyMilestoneState());
});

test('204 clears, 400 drops, anything else or no response keeps', async () => {
  for (const [status, left] of /** @type {const} */ ([
    [204, 0],
    [400, 0],
    [500, 1],
    [429, 1],
    [null, 1],
  ])) {
    const t = setup({ region: 'opt-out', statuses: [status] });
    await t.recorder.start();
    t.recorder.record('demo_start');
    await t.recorder.flush();
    assert.equal(t.recorder.state().queue.length, left, String(status));
  }
});

test('a send that throws keeps the queue', async () => {
  const t = createRecorder({
    delivery: 'production',
    platform: 'android',
    version: '1.0',
    load: emptyMilestoneState,
    save: () => {},
    send: async () => {
      throw new Error('offline');
    },
    lookup: async () => 'opt-out',
    log: () => {},
  });
  await t.start();
  t.record('demo_start');
  await t.flush();
  assert.equal(t.state().queue.length, 1);
});

test('turning sharing off deletes the unsent queue and stops recording', async () => {
  const t = setup({ region: 'opt-out', statuses: [500] });
  await t.recorder.start();
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.equal(t.recorder.state().queue.length, 1);
  t.recorder.setSharing(false);
  assert.equal(t.recorder.state().queue.length, 0);
  assert.equal(t.saved()?.queue.length, 0);
  assert.equal(t.saved()?.choice, 'declined');
  t.recorder.record('onboarding_step', 'data');
  assert.equal(t.recorder.state().queue.length, 0);
  assert.equal(t.recorder.view().sharing, false);
  t.recorder.setSharing(true);
  assert.equal(t.recorder.view().sharing, true);
});

test('unknown milestones are refused', async () => {
  const t = setup({ region: 'opt-out' });
  await t.recorder.start();
  t.recorder.record(/** @type {any} */ ('app_used'), 'instagram');
  t.recorder.record('onboarding_step', 'Instagram');
  assert.equal(t.recorder.state().queue.length, 0);
  assert.equal(t.logs.filter((l) => l.includes('unknown milestone')).length, 2);
});

test('a version with a suffix is never sent', async () => {
  const t = setup({ region: 'opt-out', version: '1.0-e2e' });
  await t.recorder.start();
  t.recorder.record('demo_start');
  await t.recorder.flush();
  assert.equal(t.sent.length, 0);
  assert.equal(t.recorder.state().queue.length, 0);
});

test('log-only delivery (development, QA, sample builds) logs the batch and never sends', async () => {
  const t = setup({ delivery: 'logOnly', lookup: false, override: 'opt-out' });
  await t.recorder.start();
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.equal(t.sent.length, 0);
  assert.equal(t.recorder.state().queue.length, 0);
  assert.deepEqual(t.recorder.lastLogged()?.events, [
    { name: 'onboarding_step', label: 'welcome' },
  ]);
  assert.ok(
    t.logs.some((l) => l.startsWith('[AppMilestones] not sent, log-only: {"consent":"default"')),
  );
});

test('a QA build without the override never looks up the region and shows nothing', async () => {
  const t = setup({ delivery: 'logOnly', lookup: false });
  await t.recorder.start();
  assert.equal(t.lookups(), 0);
  assert.equal(t.recorder.view().welcome, 'none');
  t.recorder.record('onboarding_step', 'welcome');
  await t.recorder.flush();
  assert.deepEqual(t.logs, []);
});

test('the QA override is not stored', async () => {
  const t = setup({ delivery: 'logOnly', lookup: false, override: 'opt-in' });
  await t.recorder.start();
  t.recorder.allow();
  assert.equal(t.saved()?.regionRule, null);
  assert.equal(t.recorder.view().welcome, 'none');
});

test('disabled delivery records, stores and sends nothing', async () => {
  const t = setup({ delivery: 'disabled' });
  await t.recorder.start();
  t.recorder.allow();
  t.recorder.record('demo_start');
  await t.recorder.flush();
  assert.equal(t.saved(), null);
  assert.equal(t.sent.length, 0);
  assert.equal(t.lookups(), 0);
  assert.equal(t.recorder.view().welcome, 'none');
});

test('the view object changes only when sharing changes (useSyncExternalStore)', async () => {
  const t = setup({ region: 'opt-in' });
  let calls = 0;
  t.recorder.subscribe(() => calls++);
  const before = t.recorder.view();
  assert.equal(t.recorder.view(), before);
  await t.recorder.start();
  assert.notEqual(t.recorder.view(), before);
  t.recorder.allow();
  assert.equal(calls, 2);
});

test('no screen-time data can reach a milestone: every call site uses a fixed label', () => {
  // Call sites pass literals, step ids, plan ids or a small set of statuses; labels outside the
  // contract are refused by the recorder (above). This checks the call sites don't pass names.
  const files = [
    'src/app/onboarding.js',
    'src/app/paywall.js',
    'src/app/lapsed.js',
    'src/ui/plans.js',
    'client/background.js',
  ];
  for (const f of files) {
    const src = readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url).href), 'utf8');
    for (const m of src.matchAll(/milestones?(?:\.record)?\(\s*'([a-z_]+)'/g))
      assert.ok((m[1] ?? '') in milestoneLabels, `${f}: ${m[1]}`);
    assert.doesNotMatch(
      src,
      /milestones?(?:\.record)?\([^)]*\b(apps|name|domain|minutes|category)\b/,
    );
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await fn();
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}\n`, e);
  }
}
console.log(`${tests.length - failed}/${tests.length} milestone checks passed`);
process.exit(failed ? 1 : 0);
