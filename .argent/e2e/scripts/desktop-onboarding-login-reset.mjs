// Deletes the fresh-install profile, so the next launch starts first-run setup with no settings.
import { rmSync } from 'node:fs';

rmSync('/tmp/screentime-md-e2e/desktop-onboarding-login', { recursive: true, force: true });
console.log('profile removed');
