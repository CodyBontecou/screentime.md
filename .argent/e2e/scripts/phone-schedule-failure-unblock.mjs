// Remove the folder that blocked yesterday's note, so a retry can write it.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { day, out } from './phone-schedule-state.mjs';

rmSync(join(out, `${day(-1)}.md`), { recursive: true, force: true });
console.log(`unblocked ${day(-1)}.md`);
