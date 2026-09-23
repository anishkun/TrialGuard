/**
 * Create an organisation (live + test tenants and keys) on a real Postgres. Runs as the owner:
 *   DATABASE_OWNER_URL=… TG_MASTER_KEY=… pnpm --filter @trialguard/api bootstrap "Acme Inc" growth
 * Until the dashboard exists this is how design partners are onboarded. Keys print once.
 */
import { LocalKeyProvider } from '@trialguard/crypto';
import { connectPostgres } from '@trialguard/db';
import { provisionOrganisation } from '../provision.ts';
import { PLAN_FEATURES, type Plan } from '../settings.ts';

const [name, plan = 'free'] = process.argv.slice(2);
const url = process.env.DATABASE_OWNER_URL;
const master = process.env.TG_MASTER_KEY;
if (!name || !url || !master || !(plan in PLAN_FEATURES)) {
  console.error('usage: DATABASE_OWNER_URL=… TG_MASTER_KEY=… bootstrap "<organisation name>" [free|starter|growth|scale]');
  process.exit(2);
}

const { db, close } = connectPostgres(url, { max: 1 });
try {
  const org = await provisionOrganisation(db, new LocalKeyProvider(Buffer.from(master, 'base64')), { name, plan: plan as Plan });
  console.log(JSON.stringify(org, null, 2));
  console.error('Store these keys now — they are not recoverable.');
} finally {
  await close();
}
