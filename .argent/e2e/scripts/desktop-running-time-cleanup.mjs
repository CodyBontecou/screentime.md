// Quits Calculator, which desktop-running-time-check.mjs left open.
import { execFileSync } from 'node:child_process';

try {
  execFileSync('pkill', ['-x', 'Calculator']);
} catch {
  // not running
}
