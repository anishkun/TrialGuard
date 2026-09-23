/**
 * Apply pending migrations as the schema owner:
 *   DATABASE_OWNER_URL=postgres://owner@host/trialguard pnpm --filter @trialguard/db migrate
 * The API itself connects with a login role that is a member of `tg_app` (RLS enforced).
 */
import postgres from 'postgres';
import { migrate } from '../client.ts';

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is required (the owner role, not the tg_app role)');
  process.exit(2);
}
const client = postgres(url, { max: 1 });
try {
  const ran = await migrate(
    (text) => client.unsafe(text).simple(),
    async (text) => (await client.unsafe(text)) as unknown as { name: string }[],
  );
  console.log(ran.length ? `applied: ${ran.join(', ')}` : 'up to date');
} finally {
  await client.end();
}
