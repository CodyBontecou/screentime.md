import { Platform } from 'react-native';
import { defaultDatabaseDirectory, openDatabaseSync } from 'expo-sqlite';
import { sampleMode } from './env.js';

/** One small key-value store for settings, schedule state, history and the entitlement cache.
 * Sample mode uses its own file so fictional state never mixes with real state. */
const name = sampleMode ? 'screentime-sample.sqlite' : 'screentime.sqlite';
/* The app's Documents folder is visible in Files (exports live there), so on iOS keep the
 * database in Library/SQLite instead of expo-sqlite's Documents/SQLite. */
const base = String(defaultDatabaseDirectory ?? '');
const directory =
  Platform.OS === 'ios' && /\/Documents\/SQLite\/?$/.test(base)
    ? base.replace(/\/Documents\/SQLite\/?$/, '/Library/SQLite')
    : undefined;
const db = openDatabaseSync(name, undefined, directory);
db.execSync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

/** @template T @param {string} key @param {T} fallback @returns {T} */
export function getJSON(key, fallback) {
  const row = /** @type {{value:string}|null} */ (
    db.getFirstSync('SELECT value FROM kv WHERE key=?', key)
  );
  if (!row) return fallback;
  try {
    return /** @type {T} */ (JSON.parse(row.value));
  } catch {
    return fallback;
  }
}
/** @param {string} key @param {unknown} value */
export function setJSON(key, value) {
  db.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}
