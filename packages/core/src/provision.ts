import { sql } from 'drizzle-orm';
import { generateApiKey, newId, type KeyProvider } from '@trialguard/crypto';
import { apiKeys, organisations, tenants, type Db } from '@trialguard/db';
import type { Plan } from './settings.ts';

export interface ProvisionedTenant {
  tenantId: string;
  secretKey: string;
  publishableKey: string;
}

export interface ProvisionedOrganisation {
  orgId: string;
  live: ProvisionedTenant;
  test: ProvisionedTenant;
}

/**
 * Control-plane operation (the dashboard's sign-up flow will call this): one organisation with a
 * live and a test tenant, each with its own salt, data key, token secret and key pair.
 * Runs as the owner (bootstrap CLI) or as `tg_control` (dashboard sign-up) — the API's `tg_app`
 * role cannot create tenants. Each tenant's rows are written with that tenant set as the RLS
 * context, so the insert passes the same policy every later read goes through.
 * Secret keys are returned once and only their hashes are stored.
 */
export async function provisionOrganisation(ownerDb: Db, kms: KeyProvider, input: { name: string; plan?: Plan }): Promise<ProvisionedOrganisation> {
  const orgId = newId('org');
  const made: Partial<Record<'live' | 'test', ProvisionedTenant>> = {};
  await ownerDb.transaction(async (tx) => {
    await tx.insert(organisations).values({ id: orgId, name: input.name });
    for (const mode of ['live', 'test'] as const) {
      const tenantId = newId('ten');
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      const [salt, dek, tokenSecret] = await Promise.all([kms.generateDataKey(), kms.generateDataKey(), kms.generateDataKey()]);
      await tx.insert(tenants).values({
        id: tenantId,
        orgId,
        mode,
        plan: input.plan ?? 'free',
        saltWrapped: salt.wrapped,
        dekWrapped: dek.wrapped,
        tokenSecretWrapped: tokenSecret.wrapped,
        settings: {},
        periodResetAt: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)),
      });
      const secret = generateApiKey('secret', mode);
      const publishable = generateApiKey('publishable', mode);
      await tx.insert(apiKeys).values([
        { id: newId('key'), tenantId, kind: 'secret', sha256: secret.sha256, last4: secret.last4 },
        { id: newId('key'), tenantId, kind: 'publishable', sha256: publishable.sha256, last4: publishable.last4, display: publishable.key },
      ]);
      made[mode] = { tenantId, secretKey: secret.key, publishableKey: publishable.key };
    }
  });
  return { orgId, live: made.live!, test: made.test! };
}
