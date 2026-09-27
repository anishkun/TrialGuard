import { PLAN_FEATURES, type Kv, type TenantContext } from '@trialguard/core';

/**
 * Free-tier cap (docs/11-pricing.md §11.2): a per-tenant counter per UTC calendar month in Valkey,
 * so billing is never on the hot path (§15.9). Dry runs don't count (§11.4) but are not scored over
 * the cap either. Test and live tenants are capped separately, so a test key cannot be used as an
 * unmetered live key. The counter is a soft cap: concurrent requests at the boundary can overshoot
 * by a few, which is acceptable for a free plan.
 */
const TTL = 40 * 24 * 3600;

export function quotaKey(tenantId: string, now: Date): string {
  return `quota:${tenantId}:${now.toISOString().slice(0, 7)}`;
}

/** Whether the tenant is over its cap. Paid plans never are. A Valkey failure fails open. */
export async function overQuota(kv: Kv, tenant: TenantContext, now: Date): Promise<boolean> {
  const cap = PLAN_FEATURES[tenant.plan].evaluationCap;
  if (cap === null) return false;
  const used = await kv.get(quotaKey(tenant.id, now)).catch(() => null);
  return Number(used ?? 0) >= cap;
}

export async function countEvaluation(kv: Kv, tenant: TenantContext, now: Date): Promise<void> {
  if (PLAN_FEATURES[tenant.plan].evaluationCap === null) return;
  await kv.incrAll([{ key: quotaKey(tenant.id, now), ttlSeconds: TTL }]);
}
