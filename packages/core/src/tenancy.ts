import { sql, eq } from 'drizzle-orm';
import { hashApiKey, parseApiKey, type KeyKind, type KeyProvider } from '@trialguard/crypto';
import { tenants, withTenant, type Db } from '@trialguard/db';
import { CidrSet } from '@trialguard/linkage';
import { parseSettings, PLAN_FEATURES, type Plan, type TenantSettings } from './settings.ts';

export interface ResolvedKey {
  keyId: string;
  tenantId: string;
  kind: KeyKind;
  mode: 'live' | 'test';
}

export interface TenantContext {
  id: string;
  mode: 'live' | 'test';
  plan: Plan;
  /** Identifier-hashing salt (unwrapped). */
  salt: Buffer;
  /** Data key for raw PII fields (unwrapped). */
  dek: Buffer;
  /** Client-token HMAC secret (unwrapped). */
  tokenSecret: Buffer;
  settings: TenantSettings;
  allowlistIps: CidrSet;
  allowlistDomains: ReadonlySet<string>;
  enforcement: boolean;
}

/** Normalise `db.execute` results across drivers (postgres-js returns an array, PGlite `{ rows }`). */
export function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows: T[] }).rows) as T[];
}

/**
 * Resolves API keys and tenant contexts, caching both in-process for `ttlMs` (revocations and
 * settings changes propagate within that window; the API also invalidates on its own writes).
 * Unwrapped secrets live only in this process's memory.
 */
export class Tenancy {
  private readonly keys = new Map<string, { value: ResolvedKey | null; at: number }>();
  private readonly contexts = new Map<string, { value: Promise<TenantContext>; at: number }>();

  constructor(
    private readonly db: Db,
    private readonly keyProvider: KeyProvider,
    private readonly ttlMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  async resolveKey(presented: string): Promise<ResolvedKey | null> {
    const parsed = parseApiKey(presented);
    if (!parsed) return null;
    const sha = hashApiKey(presented);
    const hit = this.keys.get(sha);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;

    const [row] = rowsOf<{ key_id: string; tenant_id: string; kind: KeyKind; mode: 'live' | 'test' }>(
      await this.db.execute(sql`select * from tg_resolve_api_key(${sha})`),
    );
    const value = row && row.kind === parsed.kind && row.mode === parsed.mode
      ? { keyId: row.key_id, tenantId: row.tenant_id, kind: row.kind, mode: row.mode }
      : null;
    this.keys.set(sha, { value, at: this.now() });
    return value;
  }

  context(tenantId: string): Promise<TenantContext> {
    const hit = this.contexts.get(tenantId);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    const value = this.load(tenantId);
    value.catch(() => this.contexts.delete(tenantId));
    this.contexts.set(tenantId, { value, at: this.now() });
    return value;
  }

  invalidate(tenantId: string): void {
    this.contexts.delete(tenantId);
  }

  private async load(tenantId: string): Promise<TenantContext> {
    const row = await withTenant(this.db, tenantId, async (tx) => (await tx.select().from(tenants).where(eq(tenants.id, tenantId)))[0]);
    if (!row) throw new Error(`tenant ${tenantId} not found`);
    const [salt, dek, tokenSecret] = await Promise.all([
      this.keyProvider.unwrapDataKey(row.saltWrapped),
      this.keyProvider.unwrapDataKey(row.dekWrapped),
      this.keyProvider.unwrapDataKey(row.tokenSecretWrapped),
    ]);
    const settings = parseSettings(row.settings);
    const features = PLAN_FEATURES[row.plan];
    return {
      id: row.id,
      mode: row.mode,
      plan: row.plan,
      salt,
      dek,
      tokenSecret,
      settings,
      // Allow-lists are a paid feature (§11.2); stored lists are ignored on Free.
      allowlistIps: new CidrSet(features.allowlists ? settings.allowlist_ip_ranges : []),
      allowlistDomains: new Set(features.allowlists ? settings.allowlist_email_domains : []),
      enforcement: features.enforcement,
    };
  }
}
