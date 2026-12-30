import { cadenceLabel, windowLabel } from '../../core/schedule.js';
import { copy } from '../../client/platform.js';
import { clock } from './time.js';

/** @typedef {import('../../core/settings.js').Automation} Automation */
/** @typedef {import('../../core/settings.js').Destination} Destination */

/** "Obsidian", "Files", "example.com": a destination in a few words. @param {Destination} d */
export function destinationShort(d) {
  if (d.kind === 'vault') return 'Obsidian';
  if (d.kind === 'files') return d.folderName || copy.folderShortTitle;
  if (d.kind === 'documents') return copy.onThisPhone;
  if (d.kind === 'myselfmd') return 'myself.md';
  return d.endpoint.replace(/^https?:\/\//, '').split('/')[0] || 'your endpoint';
}

/** "Obsidian vault", "Your own endpoint". @param {Destination} d */
export function destinationTitle(d) {
  if (d.kind === 'vault') return 'Obsidian vault';
  if (d.kind === 'files') return copy.folderShortTitle;
  if (d.kind === 'documents') return copy.onThisPhone;
  if (d.kind === 'myselfmd') return 'myself.md';
  return 'Your own endpoint';
}

/** "Daily", "Weekly", "Every 2 weeks". @param {import('../../core/settings.js').Schedule} s */
export function cadenceWord(s) {
  if (s.repeat === 'daily') return 'Daily';
  if (s.repeat === 'weekly') return 'Weekly';
  return cadenceLabel(s);
}

/** "in the app", "on this iPhone": the app's own folder, mid-sentence. */
const savedHere = copy.onThisPhone.replace(/^./, (c) => c.toLowerCase());

/** The automation's name, or "Daily to Obsidian" / "Daily, saved in the app" when it has none.
 * @param {Pick<Automation,'name'|'schedule'|'destination'>} a */
export function automationTitle(a) {
  if (a.name) return a.name;
  const often = cadenceWord(a.schedule);
  return a.destination.kind === 'documents'
    ? `${often}, saved ${savedHere}`
    : `${often} to ${destinationShort(a.destination)}`;
}

/** ".md, .json" or "JSON" for an endpoint. @param {Pick<Automation,'formats'|'destination'>} a */
export function formatsLabel(a) {
  if (a.destination.kind === 'endpoint') return 'JSON';
  if (a.destination.kind === 'myselfmd') return 'records';
  const on = /** @type {('md'|'json'|'csv')[]} */ (['md', 'json', 'csv']).filter(
    (f) => a.formats[f],
  );
  return on.map((f) => `.${f}`).join(', ') || 'No format';
}

/** "06:00 daily · .md · Obsidian vault". @param {Automation} a */
export function automationLine(a) {
  return `${clock(a.schedule.minuteOfDay)} ${cadenceWord(a.schedule).toLowerCase()} · ${formatsLabel(a)} · ${destinationTitle(a.destination)}`;
}

/** "Every day at 06:00, writes yesterday from this iPhone to Obsidian vault as .md."
 * @param {Automation} a */
export function automationSentence(a) {
  const s = a.schedule;
  const when =
    s.repeat === 'weekly'
      ? `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][s.weekday]} at ${clock(s.minuteOfDay)}`
      : s.repeat === 'daily'
        ? `Every day at ${clock(s.minuteOfDay)}`
        : `${cadenceLabel(s)} at ${clock(s.minuteOfDay)}`;
  const what = windowLabel(s).toLowerCase();
  // myself.md gets this phone's own days only, whatever the scope.
  const mine = a.scope !== 'all' || a.destination.kind === 'myselfmd';
  const from = mine ? copy.thisPhone.replace('This', 'this') : 'all devices';
  const verb =
    a.destination.kind === 'endpoint' || a.destination.kind === 'myselfmd' ? 'sends' : 'writes';
  const where =
    a.destination.kind === 'documents'
      ? `, saved ${savedHere}`
      : ` to ${destinationTitle(a.destination)}`;
  return `${when}, ${verb} ${what} from ${from}${where} as ${formatsLabel(a)}.`;
}
