import {
  allowedMilestone,
  chooseSharing,
  consentBasis,
  emptyMilestoneState,
  enqueueMilestone,
  milestoneKey,
  nextPayload,
  removeSent,
  sendOutcome,
  sendableVersion,
  welcomePresentation,
} from '../core/milestones.js';

/** The anonymous setup counts recorder (docs/analytics/app-milestones.md), without React Native,
 * so scripts/verify-milestones.js can run it in Node. client/milestones.js wires the live one.
 *
 * Delivery: `production` POSTs; `logOnly` (development, QA, sample and store-screenshot builds)
 * logs each batch and clears it without touching the network; `disabled` records nothing.
 *
 * @typedef {import('../core/milestones.js').MilestoneState} MilestoneState
 * @typedef {import('../core/milestones.js').MilestonePayload} MilestonePayload
 * @typedef {import('../core/milestones.js').RegionRule} RegionRule
 * @typedef {import('../core/milestones.js').Choice} Choice
 * @typedef {import('../core/milestones.js').MilestoneName} MilestoneName
 * @typedef {'production'|'logOnly'|'disabled'} Delivery
 * @typedef {{
 *   delivery:Delivery,
 *   platform:'ios'|'android',
 *   version:unknown,
 *   load:()=>MilestoneState,
 *   save:(state:MilestoneState)=>void,
 *   send:(body:string)=>Promise<number|null>,
 *   lookup:(()=>Promise<RegionRule|null>)|null,
 *   override?:RegionRule|null,
 *   log:(line:string)=>void,
 * }} RecorderOptions
 * @typedef {{sharing:boolean,choice:Choice,resolved:boolean,welcome:import('../core/milestones.js').WelcomePresentation}} SharingView */

/** @param {RecorderOptions} o */
export function createRecorder(o) {
  const active = o.delivery !== 'disabled';
  const version = sendableVersion(o.version);
  let state = active ? o.load() : emptyMilestoneState();
  const override = o.override ?? null;
  /** The rule in force: the QA override, else the cached lookup, else (failed) null. */
  let rule = override ?? state.regionRule;
  let resolved = override !== null || state.regionRule !== null;
  /** Milestones reached while the region lookup is in flight, in memory only: queued if the region
   * turns out to be opt-out, dropped otherwise. @type {import('../core/milestones.js').Milestone[]} */
  let awaiting = [];
  let started = false;
  let flushing = false;
  /** @type {MilestonePayload|null} */
  let lastLogged = null;
  const listeners = new Set();
  /** @type {SharingView} */
  let view = makeView();

  function makeView() {
    return {
      sharing: active && consentBasis(rule, state.choice) !== null,
      choice: state.choice,
      resolved,
      welcome: active ? welcomePresentation(rule, resolved, state.choice) : 'none',
    };
  }
  function changed() {
    view = makeView();
    for (const l of listeners) l();
  }
  /** @param {MilestoneState} next */
  function persist(next) {
    if (next === state) return;
    state = next;
    if (active) o.save(state);
  }
  const consent = () => consentBasis(rule, state.choice);

  async function resolveRegion() {
    // Without a lookup (QA override or none) the region stays as it is.
    if (!active || resolved || !o.lookup) return;
    const found = await o.lookup().catch(() => null);
    // A failed lookup is not cached (asked again next launch) and counts as opt-in.
    if (found) persist({ ...state, regionRule: found });
    rule = found;
    resolved = true;
    const held = awaiting;
    awaiting = [];
    if (consent()) for (const m of held) persist(enqueueMilestone(state, m));
    changed();
  }

  /** @param {Choice} choice */
  function choose(choice) {
    if (!active) return;
    if (choice === 'declined') awaiting = [];
    persist(chooseSharing(state, choice));
    changed();
  }

  /** @param {MilestonePayload} payload @param {string} [note] */
  function logBatch(payload, note = 'not sent, log-only') {
    lastLogged = payload;
    o.log(`[AppMilestones] ${note}: ${JSON.stringify(payload)}`);
  }

  return {
    /** Once per launch: resolve the region, then send what an earlier session left queued. */
    async start() {
      if (!active || started) return;
      started = true;
      await resolveRegion();
      await this.flush();
    },
    resolveRegion,
    /** Allow on the first onboarding screen, or the switch turned on. */
    allow: () => choose('allowed'),
    /** No thanks, or the switch turned off: also deletes the unsent queue. */
    decline: () => choose('declined'),
    /** @param {boolean} on */
    setSharing: (on) => choose(on ? 'allowed' : 'declined'),
    /** Records a milestone once per install while sharing is on. Unknown pairs are refused.
     * @param {MilestoneName} name @param {string} [label] */
    record(name, label = '') {
      if (!active) return;
      const m = { name, label };
      if (!allowedMilestone(m)) {
        o.log(`[AppMilestones] unknown milestone ${milestoneKey(m)}`);
        return;
      }
      if (!resolved && state.choice === 'undecided') {
        const key = milestoneKey(m);
        if (!state.recorded.includes(key) && !awaiting.some((a) => milestoneKey(a) === key))
          awaiting.push(m);
        return;
      }
      if (!consent()) return;
      persist(enqueueMilestone(state, m));
    },
    /** Sends the queue in batches of at most 20. 204 clears a batch, 400 drops it, anything else
     * keeps the rest for the next trigger. No retry loop. */
    async flush() {
      if (!active || flushing) return;
      flushing = true;
      try {
        while (state.queue.length && consent()) {
          if (!version) {
            // A suffixed or malformed version is never sent; the queue is dropped.
            o.log('[AppMilestones] not sent: version is not MAJOR.MINOR[.PATCH]');
            persist(removeSent(state, state.queue.length));
            return;
          }
          const payload = nextPayload(state, consent(), o.platform, version);
          if (!payload) return;
          if (o.delivery === 'logOnly') {
            logBatch(payload);
            persist(removeSent(state, payload.events.length));
            continue;
          }
          // oxlint-disable-next-line eslint/no-await-in-loop
          const status = await o.send(JSON.stringify(payload)).catch(() => null);
          if (sendOutcome(status) === 'keep') return;
          persist(removeSent(state, payload.events.length));
        }
      } finally {
        flushing = false;
      }
    },
    /** For React: the sharing state, a new object only when it changes. */
    view: () => view,
    /** @param {()=>void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Tests and QA. */
    state: () => state,
    lastLogged: () => lastLogged,
  };
}
