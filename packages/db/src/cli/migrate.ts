/**
 * Apply pending migrations as the schema owner:
 *   DATABASE_OWNER_URL=postgres://owner@host/trialguard pnpm --filter @trialguard/db migrate
 * In production this runs as a one-off ECS task (infra/envs/prod, "migrate") before each deploy.
 * The API itself connects with a login role that is a member of `tg_app` (RLS enforced).
 */
import postgres from 'postgres';
import { migrate } from '../migrate.ts';

// Either a full URL, or the pieces (RDS keeps the master password in Secrets Manager as JSON, and
// ECS can inject individual JSON keys but not assemble a URL from them).
const env = process.env;
const url = env.DATABASE_OWNER_URL;
if (!url && !(env.DB_HOST && env.DB_OWNER_USER && env.DB_OWNER_PASSWORD)) {
  console.error('Set DATABASE_OWNER_URL, or DB_HOST + DB_OWNER_USER + DB_OWNER_PASSWORD (+ DB_NAME), for the owner role');
  process.exit(2);
}
const client = url
  ? postgres(url, { max: 1 })
  : postgres({
      host: env.DB_HOST,
      port: Number(env.DB_PORT ?? 5432),
      database: env.DB_NAME ?? 'trialguard',
      username: env.DB_OWNER_USER,
      password: env.DB_OWNER_PASSWORD,
      ssl: env.DB_SSL === 'false' ? false : 'require',
      max: 1,
    });
try {
  const ran = await migrate(
    (text) => client.unsafe(text).simple(),
    async (text) => (await client.unsafe(text)) as unknown as { name: string }[],
  );
  console.log(ran.length ? `applied: ${ran.join(', ')}` : 'up to date');

  // Login roles for the services, passwords from the environment (Secrets Manager in production).
  // Idempotent: created once, password re-set every run so rotation is just a redeploy.
  for (const [role, member, env] of [
    ['tg_api', 'tg_app', 'TG_API_DB_PASSWORD'],
    ['tg_worker', 'tg_app', 'TG_WORKER_DB_PASSWORD'],
    ['tg_dashboard', 'tg_control', 'TG_DASHBOARD_DB_PASSWORD'],
  ] as const) {
    const password = process.env[env];
    if (!password) continue;
    const exists = (await client`select 1 from pg_roles where rolname = ${role}`).length > 0;
    const literal = `'${password.replaceAll("'", "''")}'`;
    await client.unsafe(exists ? `ALTER ROLE ${role} WITH LOGIN PASSWORD ${literal}` : `CREATE ROLE ${role} LOGIN PASSWORD ${literal} IN ROLE ${member}`);
    console.log(`login role ${role} ${exists ? 'password updated' : 'created'} (member of ${member})`);
  }
} finally {
  await client.end();
}
