import { readdir, readFile } from 'node:fs/promises';

/**
 * Kept out of the package's main entry: bundlers (the dashboard's) must never try to trace the
 * migrations directory. Import from `@trialguard/db/migrate`.
 */
const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);

/**
 * Apply `migrations/*.sql` in order, once each, recorded in `schema_migrations`. Runs as the
 * owner role, never as `tg_app`. `exec` must accept multi-statement SQL.
 */
export async function migrate(exec: (sqlText: string) => Promise<unknown>, query: (sqlText: string) => Promise<{ name: string }[]>): Promise<string[]> {
  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set((await query(`SELECT name FROM schema_migrations`)).map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const body = await readFile(new URL(file, MIGRATIONS_DIR), 'utf8');
    await exec(`BEGIN;\n${body}\nINSERT INTO schema_migrations (name) VALUES ('${file.replace(/'/g, "''")}');\nCOMMIT;`);
    ran.push(file);
  }
  return ran;
}
