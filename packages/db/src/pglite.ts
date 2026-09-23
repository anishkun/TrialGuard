import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Db } from './client.ts';
import { migrate } from './migrate.ts';
import { schema } from './schema.ts';

/**
 * In-process Postgres (PGlite, WASM) for tests and Docker-free local runs. Migrated, then
 * switched to the unprivileged `tg_app` role so row-level security is actually enforced —
 * PGlite's default user is a superuser, which would silently bypass every policy.
 */
export async function createPgliteDb(
  dataDir?: string,
  /** `tg_app` for the API and worker, `tg_control` for the dashboard. */
  role: 'tg_app' | 'tg_control' = 'tg_app',
): Promise<{ db: Db; owner: PGlite; close: () => Promise<void> }> {
  const pg = new PGlite(dataDir);
  await migrate(
    (text) => pg.exec(text),
    async (text) => (await pg.query<{ name: string }>(text)).rows,
  );
  await pg.exec(`SET ROLE ${role}`);
  roles.set(pg, role);
  const db = drizzle(pg, { schema }) as unknown as Db;
  return { db, owner: pg, close: () => pg.close() };
}

const roles = new WeakMap<PGlite, string>();

/** Run owner-level SQL (bootstrap, admin jobs) on a PGlite instance, then drop back to its role. */
export async function asOwner<T>(pg: PGlite, fn: () => Promise<T>): Promise<T> {
  await pg.exec('RESET ROLE');
  try {
    return await fn();
  } finally {
    await pg.exec(`SET ROLE ${roles.get(pg) ?? 'tg_app'}`);
  }
}
