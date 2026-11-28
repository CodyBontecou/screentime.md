import { spawn } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** iCloud Drive with "Optimize Mac Storage" keeps some files only in the cloud. Older macOS
 * shows them as `.<name>.icloud` placeholders; newer macOS keeps the real name but the file is
 * "dataless" (no blocks on disk) and a read blocks until it downloads, or fails. Neither may be
 * read as an empty day: callers skip the file, ask for the download and say it is pending. */

/** `.2026-11-26.json.icloud` → `2026-11-26.json`; null for anything else. @param {string} name */
export function placeholderTarget(name) {
  const m = /^\.(.+)\.icloud$/.exec(name);
  return m?.[1] ?? null;
}

/** The placeholder a cloud-only file has in older macOS. @param {string} file */
export function placeholderFor(file) {
  return join(dirname(file), `.${basename(file)}.icloud`);
}

/** A file whose content isn't on this Mac: it has a size but no allocated blocks.
 * @param {{size:number,blocks:number,isFile:()=>boolean}} stats */
export function isDataless(stats) {
  return stats.isFile() && stats.size > 0 && stats.blocks === 0;
}

/** Day files in a device folder, including those that exist only as placeholders.
 * @param {string[]} names @returns {{dates:string[],placeholders:Set<string>}} */
export function dayEntries(names) {
  const day = /^\d{4}-\d{2}-\d{2}\.json$/;
  /** @type {Set<string>} */
  const real = new Set();
  /** @type {Set<string>} */
  const placeholders = new Set();
  for (const n of names) {
    if (day.test(n)) real.add(n.slice(0, 10));
    const target = placeholderTarget(n);
    if (target && day.test(target)) placeholders.add(target.slice(0, 10));
  }
  for (const d of real) placeholders.delete(d);
  return { dates: [...real, ...placeholders].sort(), placeholders };
}

/** Where a file stands: readable here, still in iCloud (placeholder or dataless) or absent.
 * @param {string} file @returns {Promise<'local'|'cloud'|'missing'>} */
export async function fileState(file) {
  try {
    return isDataless(await lstat(file)) ? 'cloud' : 'local';
  } catch {
    try {
      await lstat(placeholderFor(file));
      return 'cloud';
    } catch {
      return 'missing';
    }
  }
}

const retryMs = 60000;

/** Asks the native helper to download cloud-only files and remembers which are pending. */
export class Downloads {
  /** @param {{helper:string,now?:()=>number,spawnHelper?:(args:string[])=>Promise<void>}} options */
  constructor(options) {
    this.options = options;
    this.now = options.now ?? Date.now;
    /** @type {Map<string,number>} file → when its download was last requested */
    this.pending = new Map();
    /** @type {string|null} */
    this.error = null;
  }

  /** Note a file is still in iCloud; ask for it (at most once a minute per file).
   * @param {string} file */
  want(file) {
    const last = this.pending.get(file);
    const now = this.now();
    if (last !== undefined && now - last < retryMs) return;
    this.pending.set(file, now);
    void this.request([file]);
  }

  /** @param {string} file */
  arrived(file) {
    this.pending.delete(file);
  }

  /** Pending files under a folder. @param {string} root */
  count(root) {
    return [...this.pending.keys()].filter((f) => f.startsWith(root)).length;
  }

  /** @param {string[]} files */
  async request(files) {
    try {
      await (this.options.spawnHelper ?? ((args) => runHelper(this.options.helper, args)))([
        '--download',
        ...files,
      ]);
      this.error = null;
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not ask iCloud to download.';
    }
  }
}

/** Run the helper once and wait for it (it exits after requesting the downloads).
 * @param {string} helper @param {string[]} args @returns {Promise<void>} */
function runHelper(helper, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (/** @type {Buffer} */ d) => (out += d));
    const timer = setTimeout(() => child.kill(), 120000);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', () => {
      clearTimeout(timer);
      const failed = out
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return /** @type {{ok?:boolean,error?:string}} */ (JSON.parse(l));
          } catch {
            return {};
          }
        })
        .find((r) => r.ok === false);
      if (failed) reject(new Error(failed.error ?? 'iCloud download failed.'));
      else resolve();
    });
  });
}
