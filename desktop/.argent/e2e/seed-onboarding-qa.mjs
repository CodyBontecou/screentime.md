// Seeds the first-run setup and Pro gate e2e tests (desktop-onboarding-unlock, desktop-pro-gate).
// Usage: node desktop/.argent/e2e/seed-onboarding-qa.mjs <qa root>
// Resets <root>/data-onboard (empty: a new install), <root>/data-gate (setup already done, no
// Pro) and <root>/icloud-onboard (an empty stand-in for iCloud Drive). No usage data is seeded.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Pass the QA root folder.');
for (const d of ['data-onboard', 'data-gate', 'icloud-onboard']) {
  await rm(join(root, d), { recursive: true, force: true });
  await mkdir(join(root, d), { recursive: true });
}
await writeFile(join(root, 'data-gate', 'settings.json'), JSON.stringify({ onboarded: true }));
console.log(`seeded ${root}`);
