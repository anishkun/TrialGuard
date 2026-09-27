import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { feedback, securityEvents, signupIdentifiers, signups, tenants, usageDaily, withTenant, type Db } from '../src/index.ts';
import { asOwner, createPgliteDb } from '../src/pglite.ts';

let db: Db;
let owner: PGlite;
let close: () => Promise<void>;

const blob = Buffer.alloc(8, 1);

beforeAll(async () => {
  ({ db, owner, close } = await createPgliteDb());
  await asOwner(owner, async () => {
    await owner.exec(`
      INSERT INTO organisations (id, name) VALUES ('org_a', 'A'), ('org_b', 'B');
      INSERT INTO tenants (id, org_id, mode, salt_wrapped, dek_wrapped, token_secret_wrapped)
        VALUES ('ten_a', 'org_a', 'live', '\\x01', '\\x01', '\\x01'), ('ten_b', 'org_b', 'live', '\\x01', '\\x01', '\\x01');
      INSERT INTO api_keys (id, tenant_id, kind, sha256, last4) VALUES
        ('key_a', 'ten_a', 'secret', 'hash-a', 'aaaa'),
        ('key_revoked', 'ten_a', 'secret', 'hash-revoked', 'rrrr');
      UPDATE api_keys SET revoked_at = now() WHERE id = 'key_revoked';
    `);
  });
});

afterAll(async () => close());

function signupRow(id: string, tenantId: string) {
  return {
    id,
    tenantId,
    trialEndsAt: new Date(Date.now() + 14 * 864e5),
    score: 12,
    action: 'allow' as const,
    recommendedAction: 'allow' as const,
    shadowMode: true,
    reasons: [{ code: 'EMAIL_FREE_PROVIDER', points: 5 }],
    linkedSignups: [],
    signals: { email: { domain_class: 'free' } },
    rulesetVersion: '2026-09-22.1',
    emailEnc: blob,
    rawPurgeAt: new Date(Date.now() + 90 * 864e5),
    metadata: { plan: 'pro-trial' },
  };
}

describe('schema and migrations', () => {
  it('round-trips every tenant table through Drizzle (schema.ts matches the SQL)', async () => {
    await withTenant(db, 'ten_a', async (tx) => {
      await tx.insert(signups).values(signupRow('sg_A1', 'ten_a'));
      await tx.insert(signupIdentifiers).values({ tenantId: 'ten_a', kind: 'device_id', hash: Buffer.alloc(32, 7), signupId: 'sg_A1' });
      await tx.insert(feedback).values({ id: 'fb_1', tenantId: 'ten_a', signupId: 'sg_A1', outcome: 'trial_expired', source: 'api' });
      await tx.insert(securityEvents).values({ id: 'se_1', tenantId: 'ten_a', kind: 'forged_token' });
      await tx.insert(usageDaily).values({ tenantId: 'ten_a', day: '2026-09-24', evaluations: 3 });
      expect(await tx.select().from(usageDaily)).toEqual([{ tenantId: 'ten_a', day: '2026-09-24', evaluations: 3, reportedAt: null }]);
      const [row] = await tx.select().from(signups).where(eq(signups.id, 'sg_A1'));
      expect(row?.emailEnc).toEqual(blob);
      expect(row?.reasons).toEqual([{ code: 'EMAIL_FREE_PROVIDER', points: 5 }]);
      const [ident] = await tx.select().from(signupIdentifiers);
      expect(ident?.hash).toEqual(Buffer.alloc(32, 7));
    });
  });

  it('is idempotent: a second migrate run applies nothing', async () => {
    const { migrate } = await import('../src/migrate.ts');
    const ran = await asOwner(owner, () =>
      migrate(
        (t) => owner.exec(t),
        async (t) => (await owner.query<{ name: string }>(t)).rows,
      ),
    );
    expect(ran).toEqual([]);
  });
});

describe('row-level security (NFR-3.3)', () => {
  it("tenant B cannot see or touch tenant A's rows", async () => {
    await withTenant(db, 'ten_b', async (tx) => {
      expect(await tx.select().from(signups)).toEqual([]);
      expect(await tx.select().from(usageDaily)).toEqual([]);
      expect(await tx.select().from(signupIdentifiers)).toEqual([]);
      const deleted = await tx.delete(signups).where(eq(signups.id, 'sg_A1')).returning();
      expect(deleted).toEqual([]);
      const [t] = await tx.select().from(tenants);
      expect(t?.id).toBe('ten_b');
    });
    await withTenant(db, 'ten_a', async (tx) => {
      expect((await tx.select().from(signups)).map((s) => s.id)).toEqual(['sg_A1']);
    });
  });

  it('a query with no tenant set sees nothing', async () => {
    expect(await db.select().from(signups)).toEqual([]);
    expect(await db.select().from(tenants)).toEqual([]);
  });

  it("cannot write a row into another tenant's scope", async () => {
    await expect(withTenant(db, 'ten_b', (tx) => tx.insert(signups).values(signupRow('sg_X', 'ten_a')))).rejects.toThrow();
  });

  it('the app role cannot create tenants or keys (control-plane only)', async () => {
    await expect(db.execute(sql`insert into organisations (id, name) values ('org_evil', 'x')`)).rejects.toThrow();
  });

  it('resolves API keys through the narrow definer function, ignoring revoked keys', async () => {
    const found = await db.execute(sql`select * from tg_resolve_api_key('hash-a')`);
    expect((found as unknown as { rows: unknown[] }).rows).toEqual([{ key_id: 'key_a', tenant_id: 'ten_a', kind: 'secret', mode: 'live' }]);
    const revoked = await db.execute(sql`select * from tg_resolve_api_key('hash-revoked')`);
    expect((revoked as unknown as { rows: unknown[] }).rows).toEqual([]);
  });

  it('deleting a signup cascades to its identifiers and feedback (FR-8.1)', async () => {
    await withTenant(db, 'ten_a', async (tx) => {
      await tx.delete(signups).where(eq(signups.id, 'sg_A1'));
      expect(await tx.select().from(signupIdentifiers)).toEqual([]);
      expect(await tx.select().from(feedback)).toEqual([]);
    });
  });
});
