import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Bundle IDs and the like; anything else is never passed to the helper. */
const validId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** App icons by bundle ID, as `data:` PNG URLs from the native helper. Each identifier is looked
 * up once per run (apps not on this Mac, such as iPhone-only ones, are remembered as `null`), and
 * concurrent requests for the same identifier share one lookup. */
export class Icons {
  /** @param {{helper:string,run?:(args:string[])=>Promise<string[]>}} options */
  constructor(options) {
    this.run = options.run ?? ((args) => helperLines(options.helper, args));
    /** @type {Map<string,Promise<string|null>>} */
    this.cache = new Map();
  }

  /** @param {unknown} identifiers @returns {Promise<Record<string,string|null>>} */
  async get(identifiers) {
    const ids = [
      ...new Set(
        (Array.isArray(identifiers) ? identifiers : [])
          .filter((x) => typeof x === 'string' && validId.test(x))
          .slice(0, 200),
      ),
    ];
    const missing = ids.filter((id) => !this.cache.has(id));
    if (missing.length) {
      const batch = this.run(['--icons', ...missing]).then(
        (lines) => {
          /** @type {Map<string,string>} */
          const found = new Map();
          for (const line of lines) {
            try {
              const x = JSON.parse(line);
              if (x?.kind === 'icon' && typeof x.png === 'string' && x.png)
                found.set(String(x.identifier), `data:image/png;base64,${x.png}`);
            } catch {
              // Ignore anything that isn't a JSON line.
            }
          }
          return found;
        },
        () => new Map(),
      );
      for (const id of missing)
        this.cache.set(
          id,
          batch.then((found) => found.get(id) ?? null),
        );
    }
    /** @type {Record<string,string|null>} */
    const out = {};
    for (const id of ids) out[id] = (await this.cache.get(id)) ?? null;
    return out;
  }
}

/** Run the helper once and collect its stdout lines. @param {string} helper @param {string[]} args
 * @returns {Promise<string[]>} */
function helperLines(helper, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    /** @type {string[]} */
    const lines = [];
    createInterface({ input: /** @type {import('node:stream').Readable} */ (child.stdout) }).on(
      'line',
      (line) => lines.push(line),
    );
    child.on('error', reject);
    child.on('close', () => resolve(lines));
  });
}
