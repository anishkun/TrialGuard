import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate, type Db } from './client.ts';
import { schema } from './schema.ts';

/**
 * In-process Postgres (PGlite, WASM) for tests and Docker-free local runs. Migrated, then
 * switched to the unprivileged `tg_app` role so row-level security is actually enforced —
 * PGlite's default user is a superuser, which would silently bypass every policy.
 */
export async function createPgliteDb(dataDir?: string): Promise<{ db: Db; owner: PGlite; close: () => Promise<void> }> {
  const pg = new PGlite(dataDir);
  await migrate(
    (text) => pg.exec(text),
    async (text) => (await pg.query<{ name: string }>(text)).rows,
  );
  await pg.exec('SET ROLE tg_app');
  const db = drizzle(pg, { schema }) as unknown as Db;
  return { db, owner: pg, close: () => pg.close() };
}

/** Run owner-level SQL (bootstrap, admin jobs) on a PGlite instance, then drop back to tg_app. */
export async function asOwner<T>(pg: PGlite, fn: () => Promise<T>): Promise<T> {
  await pg.exec('RESET ROLE');
  try {
    return await fn();
  } finally {
    await pg.exec('SET ROLE tg_app');
  }
}
