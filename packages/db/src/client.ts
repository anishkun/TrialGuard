import { readdir, readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema } from './schema.ts';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A transaction whose `app.tenant_id` is set: RLS confines every statement to that tenant. */
export type TenantTx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Production / docker-compose: node-postgres-compatible `postgres` driver. */
export function connectPostgres(url: string, opts: { max?: number } = {}): { db: Db; close: () => Promise<void> } {
  const client = postgres(url, { max: opts.max ?? 10, prepare: false });
  return { db: drizzlePostgres(client, { schema }) as unknown as Db, close: () => client.end() };
}

/**
 * Run `fn` in a transaction scoped to one tenant (NFR-3.3). `set_config(..., true)` is
 * transaction-local, so it is safe behind a transaction-pooling PgBouncer (§15.11).
 */
export async function withTenant<T>(db: Db, tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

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
