import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { PLAN_FEATURES, parseSettings, provisionOrganisation, SettingsPatchSchema, type TenantContext, type TenantSettings } from '@trialguard/core';
import { generateApiKey, newId, type KeyProvider } from '@trialguard/crypto';
import { apiKeys, feedback, orgMembers, signupIdentifiers, signups, tenants, withTenant, type Db } from '@trialguard/db';
import { hashIdentifier, normaliseEmail } from '@trialguard/linkage';

/**
 * Write side of the dashboard, framework-free (server actions in app/actions.ts wrap these after
 * checking the session). All tenant writes run under RLS.
 */

/** Sign-up step 2: an organisation with live + test tenants, owned by this user. Keys shown once. */
export async function createOrganisation(db: Db, kms: KeyProvider, userId: string, name: string) {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 80) throw new UserError('Organisation name must be 2–80 characters');
  // Design partners get Growth free (docs/11 §11.5); self-serve starts on Free. MVP: design partners.
  const org = await provisionOrganisation(db, kms, { name: trimmed, plan: 'growth' });
  await db.insert(orgMembers).values({ orgId: org.orgId, userId, role: 'owner' });
  return org;
}

export class UserError extends Error {}

// --- Overrides (Screen 3): one click, no confirmation, reversible ------------------------------------

export async function setOutcome(db: Db, tenant: TenantContext, signupId: string, outcome: 'confirmed_legit' | 'confirmed_abuse', note?: string) {
  await withTenant(db, tenant.id, async (tx) => {
    const [row] = await tx.select({ id: signups.id }).from(signups).where(eq(signups.id, signupId));
    if (!row) throw new UserError('That signup no longer exists');
    await tx.insert(feedback).values({ id: newId('fb'), tenantId: tenant.id, signupId, outcome, note: note ?? null, source: 'dashboard' });
    await tx.update(signups).set({ status: outcome }).where(eq(signups.id, signupId));
  });
}

// --- Deletion (Screens 3 and 6): irreversible, confirmed in the UI ------------------------------------

export async function deleteSignup(db: Db, tenant: TenantContext, signupId: string): Promise<boolean> {
  const deleted = await withTenant(db, tenant.id, (tx) => tx.delete(signups).where(eq(signups.id, signupId)).returning({ id: signups.id }));
  return deleted.length > 0;
}

/** "Delete a user's data": by email (normalised, so aliases go too) or by signup id. */
export async function deleteUserData(db: Db, tenant: TenantContext, query: string): Promise<number> {
  const q = query.trim();
  if (!q) throw new UserError('Enter an email address or a signup id');
  return withTenant(db, tenant.id, async (tx) => {
    let ids: string[];
    if (q.includes('@')) {
      const email = normaliseEmail(q);
      if (!email) throw new UserError('That is not a valid email address');
      const hash = hashIdentifier(tenant.salt, 'email_normalized', email.normalized);
      const found = await tx
        .select({ id: signupIdentifiers.signupId })
        .from(signupIdentifiers)
        .where(and(eq(signupIdentifiers.kind, 'email_normalized'), eq(signupIdentifiers.hash, hash)));
      ids = [...new Set(found.map((f) => f.id))];
    } else {
      ids = [q];
    }
    if (ids.length === 0) return 0;
    const deleted = await tx.delete(signups).where(inArray(signups.id, ids)).returning({ id: signups.id });
    return deleted.length;
  });
}

// --- Settings (Screens 4 and 6) -----------------------------------------------------------------------

export async function updateSettings(db: Db, tenant: TenantContext, patch: unknown): Promise<TenantSettings> {
  const parsed = SettingsPatchSchema.safeParse(patch);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? 'Invalid settings');
  const features = PLAN_FEATURES[tenant.plan];
  if ((parsed.data.allowlist_email_domains?.length || parsed.data.allowlist_ip_ranges?.length) && !features.allowlists) {
    throw new UserError('Allow-lists are available on the Starter plan and above');
  }
  if (parsed.data.retention_days && parsed.data.retention_days > features.maxRetentionDays) {
    throw new UserError(`Your plan keeps raw data for at most ${features.maxRetentionDays} days`);
  }
  const merged = parseSettings({ ...tenant.settings, ...parsed.data, velocity: { ...tenant.settings.velocity, ...parsed.data.velocity } });
  await withTenant(db, tenant.id, (tx) => tx.update(tenants).set({ settings: merged }).where(eq(tenants.id, tenant.id)));
  return merged;
}

// --- Keys (Screen 5) ----------------------------------------------------------------------------------

export const ROLL_GRACE_MS = 24 * 3600_000;

export interface KeyView {
  kind: 'secret' | 'publishable';
  display: string | null;
  last4: string;
  createdAt: Date;
  revokesAt: Date | null;
}

export async function listKeys(db: Db, tenantId: string): Promise<KeyView[]> {
  return withTenant(db, tenantId, async (tx) =>
    (await tx.select().from(apiKeys).where(sql`${apiKeys.revokedAt} is null or ${apiKeys.revokedAt} > now()`).orderBy(apiKeys.createdAt)).map((k) => ({
      kind: k.kind,
      display: k.display,
      last4: k.last4,
      createdAt: k.createdAt,
      revokesAt: k.revokedAt,
    })),
  );
}

/**
 * Roll the secret key: a new key now, the old one keeps working for 24 hours so the customer can
 * deploy the new one without an outage (docs/10 Screen 5). Returns the new key — shown once.
 */
export async function rollSecretKey(db: Db, tenant: TenantContext): Promise<string> {
  const key = generateApiKey('secret', tenant.mode);
  await withTenant(db, tenant.id, async (tx) => {
    await tx
      .update(apiKeys)
      .set({ revokedAt: new Date(Date.now() + ROLL_GRACE_MS) })
      .where(and(eq(apiKeys.kind, 'secret'), isNull(apiKeys.revokedAt)));
    await tx.insert(apiKeys).values({ id: newId('key'), tenantId: tenant.id, kind: 'secret', sha256: key.sha256, last4: key.last4 });
  });
  return key.key;
}

/** New client-token signing secret. Tokens issued in the last 15 minutes stop verifying (§8.8). */
export async function rotateTokenSecret(db: Db, kms: KeyProvider, tenant: TenantContext): Promise<void> {
  const { wrapped } = await kms.generateDataKey();
  await withTenant(db, tenant.id, (tx) =>
    tx.update(tenants).set({ tokenSecretWrapped: wrapped, tokenSecretRotatedAt: new Date() }).where(eq(tenants.id, tenant.id)),
  );
}

export async function tokenSecretRotatedAt(db: Db, tenantId: string): Promise<Date | null> {
  return withTenant(db, tenantId, async (tx) => (await tx.select({ at: tenants.tokenSecretRotatedAt }).from(tenants).where(eq(tenants.id, tenantId)))[0]?.at ?? null);
}
