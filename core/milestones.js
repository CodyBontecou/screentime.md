/** Anonymous app setup counts (docs/analytics/app-milestones.md): the contract and the pure
 * consent and queue rules. The phone app's recorder (client/milestone-recorder.js) keeps the state
 * and does the I/O. A milestone is a fixed name and label: never usage data, app or site names,
 * durations, categories, device names, paths or identifiers. */

/** Every name the app may send and its allowed labels ('' = no label). The server drops anything
 * else, so a name or label must be in the contract doc and the server's allowlist first. */
export const milestoneLabels = /** @type {const} */ ({
  onboarding_step: ['welcome', 'data', 'access', 'destination', 'sync', 'first_note', 'paywall'],
  usage_access: ['granted', 'denied', 'limited', 'unavailable', 'skipped'],
  demo_start: [''],
  destination: ['vault', 'files', 'documents', 'endpoint'],
  sync_choice: ['folder', 'cloud', 'skipped'],
  first_note: ['real', 'sample'],
  first_note_result: ['saved', 'skipped'],
  paywall_offer: ['trial', 'subscribe', 'unavailable', 'pro_active'],
  purchase_tap: ['yearly', 'weekly', 'lifetime'],
  onboarding_done: ['yearly', 'weekly', 'lifetime', 'restored'],
  paywall_view: ['export', 'schedule', 'sync', 'pro', 'lapsed'],
  paywall_tap: ['yearly', 'weekly', 'lifetime'],
  purchase_done: ['yearly', 'weekly', 'lifetime', 'restored'],
  first_scheduled_export: [''],
});

/** @typedef {keyof typeof milestoneLabels} MilestoneName */
/** @typedef {{name:string,label:string}} Milestone */
/** @typedef {'opt-in'|'opt-out'} RegionRule */
/** @typedef {'undecided'|'allowed'|'declined'} Choice */
/** @typedef {'none'|'notice'|'prompt'} WelcomePresentation */
/** Install-local state: the cached region rule, the user's choice, the pairs already recorded
 * (each is sent at most once per install) and the unsent queue.
 * @typedef {{regionRule:RegionRule|null,choice:Choice,recorded:string[],queue:Milestone[]}} MilestoneState */
/** The POST body. Only these four keys are ever sent.
 * @typedef {{consent:'explicit'|'default',platform:'ios'|'android',version:string,events:Milestone[]}} MilestonePayload */

export const queueLimit = 50;
export const batchLimit = 20;

/** @param {Milestone} m */
export const milestoneKey = (m) => `${m.name}|${m.label}`;

/** True when the contract allows this name and label. @param {Milestone} m */
export function allowedMilestone(m) {
  if (!Object.hasOwn(milestoneLabels, m.name)) return false;
  return /** @type {readonly string[]} */ (
    milestoneLabels[/** @type {MilestoneName} */ (m.name)]
  ).includes(m.label);
}

/** The marketing version, or null when it has any suffix ("1.0-e2e") or isn't MAJOR.MINOR[.PATCH].
 * @param {unknown} raw */
export function sendableVersion(raw) {
  return typeof raw === 'string' && /^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(raw) ? raw : null;
}

/** The rule from `GET /_i/region` (`{"rule":"opt-in"|"opt-out"}`), or null. @param {unknown} body */
export function parseRegion(body) {
  const rule = body && typeof body === 'object' ? /** @type {{rule?:unknown}} */ (body).rule : null;
  return rule === 'opt-in' || rule === 'opt-out' ? rule : null;
}

/** The `consent` value to send, or null while sharing is off. An unknown region (a failed lookup)
 * counts as opt-in: nothing until the user allows it.
 * @param {RegionRule|null} rule @param {Choice} choice @returns {'explicit'|'default'|null} */
export function consentBasis(rule, choice) {
  if (choice === 'allowed') return 'explicit';
  if (choice === 'declined') return null;
  return rule === 'opt-out' ? 'default' : null;
}

/** What onboarding's first screen shows about sharing: nothing while the region is unknown or
 * after a decision, a one-line notice in opt-out regions, Allow / No thanks in opt-in regions.
 * @param {RegionRule|null} rule @param {boolean} resolved @param {Choice} choice
 * @returns {WelcomePresentation} */
export function welcomePresentation(rule, resolved, choice) {
  if (!resolved || choice !== 'undecided') return 'none';
  return rule === 'opt-out' ? 'notice' : 'prompt';
}

/** @returns {MilestoneState} */
export const emptyMilestoneState = () => ({
  regionRule: null,
  choice: 'undecided',
  recorded: [],
  queue: [],
});

/** Stored state, with anything malformed or outside the contract dropped. @param {unknown} v
 * @returns {MilestoneState} */
export function parseMilestoneState(v) {
  const o = v && typeof v === 'object' ? /** @type {Record<string,unknown>} */ (v) : {};
  const choice = o.choice === 'allowed' || o.choice === 'declined' ? o.choice : 'undecided';
  const recorded = Array.isArray(o.recorded)
    ? o.recorded.filter((k) => typeof k === 'string' && k.length <= 82)
    : [];
  const queue = Array.isArray(o.queue)
    ? o.queue
        .map((e) =>
          e && typeof e === 'object'
            ? { name: String(e.name ?? ''), label: String(e.label ?? '') }
            : null,
        )
        .filter((e) => e !== null && allowedMilestone(e))
        .slice(0, queueLimit)
    : [];
  return {
    regionRule: o.regionRule === 'opt-in' || o.regionRule === 'opt-out' ? o.regionRule : null,
    choice,
    recorded: /** @type {string[]} */ ([...new Set(recorded)]),
    queue: /** @type {Milestone[]} */ (queue),
  };
}

/** Adds a milestone to the queue unless this install already recorded it or the queue is full
 * (new ones past the cap are dropped, and not marked recorded). Returns the same object when
 * nothing changed. @param {MilestoneState} state @param {Milestone} m @returns {MilestoneState} */
export function enqueueMilestone(state, m) {
  const key = milestoneKey(m);
  if (!allowedMilestone(m) || state.recorded.includes(key) || state.queue.length >= queueLimit)
    return state;
  return {
    ...state,
    recorded: [...state.recorded, key],
    queue: [...state.queue, { name: m.name, label: m.label }],
  };
}

/** The user's choice. Declining deletes the unsent queue.
 * @param {MilestoneState} state @param {Choice} choice @returns {MilestoneState} */
export function chooseSharing(state, choice) {
  return { ...state, choice, queue: choice === 'declined' ? [] : state.queue };
}

/** The next batch's body, or null when there is nothing to send, sharing is off or the version
 * can't be sent. @param {MilestoneState} state @param {'explicit'|'default'|null} consent
 * @param {'ios'|'android'} platform @param {string|null} version
 * @returns {MilestonePayload|null} */
export function nextPayload(state, consent, platform, version) {
  if (!consent || !version || !state.queue.length) return null;
  return { consent, platform, version, events: state.queue.slice(0, batchLimit) };
}

/** How a send ended, for the queue: 204 accepted, 400 malformed (never retried), anything else
 * or no response is kept for later. @param {number|null} status @returns {'sent'|'drop'|'keep'} */
export const sendOutcome = (status) => (status === 204 ? 'sent' : status === 400 ? 'drop' : 'keep');

/** Removes a batch that was sent or dropped. @param {MilestoneState} state @param {number} count
 * @returns {MilestoneState} */
export const removeSent = (state, count) => ({ ...state, queue: state.queue.slice(count) });
