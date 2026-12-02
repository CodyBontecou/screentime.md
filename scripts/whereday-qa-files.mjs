// Fictional Whereday "Visits" JSON exports for device QA of Places (docs/places.md): the 7 days
// before today, from the sample generator with every place renamed "Test …", so a test can tell
// this folder from the built-in sample one. Usage: node scripts/whereday-qa-files.mjs <out-dir>
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sampleWheredayFile } from '../core/sample.js';

const out = process.argv[2];
if (!out) throw new Error('Usage: node scripts/whereday-qa-files.mjs <out-dir>');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
/** @type {Record<string,string>} */
const names = {
  Office: 'Test Studio',
  'Blue Bottle Coffee': 'Test Cafe',
  'Dolores Park': 'Test Park',
  Home: 'Test Home',
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
for (let back = 7; back >= 1; back--) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  let text = sampleWheredayFile({ date: ymd, start: d.toISOString(), end: '' });
  for (const [from, to] of Object.entries(names)) text = text.replaceAll(`"${from}"`, `"${to}"`);
  // Whereday's default file name: "Whereday - {day} {date} - {type}".
  writeFileSync(join(out, `Whereday - ${weekdays[d.getDay()]} ${ymd} - visits.json`), text);
}
console.log(`Wrote 7 days to ${out}`);
