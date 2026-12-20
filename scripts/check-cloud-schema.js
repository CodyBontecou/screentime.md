import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Checks that the remote D1 database has every column cloud/schema.sql defines (the Worker
 * uses them all), before .github/workflows/deploy-cloud.yml deploys. The deploy applies no
 * migrations, so a missing column (say `paid_until`) would break the Worker after the deploy.
 *
 * Usage: node scripts/check-cloud-schema.js <dir>, where <dir> holds `<table>.json`, the output
 * of `wrangler d1 execute --remote --json --command "PRAGMA table_info(<table>)"` per table. */

/** The columns of each table in a schema. @param {string} sql
 * @returns {Record<string,string[]>} */
export function schemaColumns(sql) {
  /** @type {Record<string,string[]>} */
  const tables = {};
  const plain = sql.replace(/--[^\n]*/g, '');
  for (const m of plain.matchAll(/create table if not exists (\w+) \(([^;]*)\);/gi)) {
    const name = String(m[1]);
    tables[name] = String(m[2])
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[0] ?? '')
      .filter((word) => /^\w+$/.test(word) && word.toLowerCase() !== 'primary');
  }
  return tables;
}

/** Column names in wrangler's `--json` output. @param {unknown} output @returns {string[]} */
export function wranglerColumns(output) {
  const results = Array.isArray(output) ? output : [output];
  return results.flatMap((r) =>
    Array.isArray(r?.results) ? r.results.map((/** @type {any} */ row) => String(row?.name)) : [],
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: node scripts/check-cloud-schema.js <dir>');
  const schema = readFileSync(
    fileURLToPath(new URL('../cloud/schema.sql', import.meta.url).href),
    'utf8',
  );
  let missing = 0;
  for (const [table, columns] of Object.entries(schemaColumns(schema))) {
    const have = wranglerColumns(JSON.parse(readFileSync(join(dir, `${table}.json`), 'utf8')));
    const lacking = columns.filter((col) => !have.includes(col));
    missing += lacking.length;
    console.log(
      lacking.length
        ? `::error::D1 table ${table} lacks ${lacking.join(', ')}: apply the migration in cloud/schema.sql`
        : `ok ${table}: ${columns.join(', ')}`,
    );
  }
  process.exit(missing ? 1 : 0);
}
