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
