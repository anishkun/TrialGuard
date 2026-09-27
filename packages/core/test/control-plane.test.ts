import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { LocalKeyProvider, encryptField } from '@trialguard/crypto';
import { apiKeys, orgMembers, authUsers, signups, withTenant, type Db } from '@trialguard/db';
import { createPgliteDb } from '@trialguard/db/pglite';
import { provisionOrganisation, rowsOf, Tenancy } from '../src/index.ts';

const kms = new LocalKeyProvider(randomBytes(32));

describe('control plane (migration 0002)', () => {
  let control: Db;
  let app: Db;
  let closeAll: () => Promise<void>;

  beforeAll(async () => {
    const c = await createPgliteDb(undefined, 'tg_control');
    control = c.db;
    const a = await createPgliteDb(undefined, 'tg_app');
    app = a.db;
    closeAll = async () => {
      await c.close();
      await a.close();
    };
  });
  afterAll(async () => closeAll());

  it('the dashboard role provisions an organisation under RLS; the API role cannot', async () => {
    const org = await provisionOrganisation(control, kms, { name: 'Acme', plan: 'growth' });
    expect(org.live.secretKey).toMatch(/^tg_sk_live_/);
    await expect(provisionOrganisation(app, kms, { name: 'Evil' })).rejects.toThrow();

    // The publishable key is stored for display; the secret key only as a hash.
    const keys = await withTenant(control, org.live.tenantId, (tx) => tx.select().from(apiKeys));
    expect(keys.find((k) => k.kind === 'publishable')?.display).toBe(org.live.publishableKey);
    expect(keys.find((k) => k.kind === 'secret')?.display).toBeNull();
  });

  it('maps a dashboard user to exactly their tenants', async () => {
    const mine = await provisionOrganisation(control, kms, { name: 'Mine' });
    await provisionOrganisation(control, kms, { name: 'Someone else' });
    await control.insert(authUsers).values({ id: 'usr_1', name: 'Ann', email: 'ann@mine.test' });
    await control.insert(orgMembers).values({ orgId: mine.orgId, userId: 'usr_1' });
    const rows = rowsOf<{ tenant_id: string; mode: string; role: string }>(
      await control.execute(sql`select * from tg_tenants_for_user('usr_1')`),
    );
    expect(rows.map((r) => [r.tenant_id, r.mode, r.role])).toEqual([
      [mine.live.tenantId, 'live', 'owner'],
      [mine.test.tenantId, 'test', 'owner'],
    ]);
    // The API role cannot enumerate users' tenants.
    await expect(app.execute(sql`select * from tg_tenants_for_user('usr_1')`)).rejects.toThrow();
  });

  it('a rolled key keeps working until its grace period ends', async () => {
    const org = await provisionOrganisation(control, kms, { name: 'Roll' });
    const tenancy = new Tenancy(control, kms, 0);
    expect(await tenancy.resolveKey(org.live.secretKey)).not.toBeNull();

    await withTenant(control, org.live.tenantId, (tx) =>
      tx.update(apiKeys).set({ revokedAt: new Date(Date.now() + 3_600_000) }).where(eq(apiKeys.kind, 'secret')),
    );
    expect(await tenancy.resolveKey(org.live.secretKey)).not.toBeNull(); // still in grace

    await withTenant(control, org.live.tenantId, (tx) =>
      tx.update(apiKeys).set({ revokedAt: new Date(Date.now() - 1000) }).where(eq(apiKeys.kind, 'secret')),
    );
    expect(await tenancy.resolveKey(org.live.secretKey)).toBeNull();
  });

  it('the retention purge nulls raw PII across tenants and keeps hashes, score and reasons', async () => {
    const a = await provisionOrganisation(control, kms, { name: 'A' });
    const b = await provisionOrganisation(control, kms, { name: 'B' });
    const dek = randomBytes(32);
    const row = (id: string, tenantId: string, purgeAt: Date) => ({
      id,
      tenantId,
      trialEndsAt: new Date(),
      score: 42,
      action: 'allow' as const,
      recommendedAction: 'verify' as const,
      shadowMode: true,
      reasons: [{ code: 'EMAIL_DISPOSABLE', points: 40 }],
      linkedSignups: [],
      signals: { display: { device: { timezone: 'Europe/Berlin', sdk_present: true } } },
      rulesetVersion: '2026-09-23.1',
      emailEnc: encryptField('x@y.z', dek),
      ipEnc: encryptField('1.2.3.4', dek),
      uaEnc: encryptField('UA', dek),
      rawPurgeAt: purgeAt,
    });
    const past = new Date(Date.now() - 1000);
    await withTenant(control, a.live.tenantId, (tx) => tx.insert(signups).values(row('sg_OLD_A', a.live.tenantId, past)));
    await withTenant(control, b.live.tenantId, (tx) => tx.insert(signups).values(row('sg_OLD_B', b.live.tenantId, past)));
    await withTenant(control, a.live.tenantId, (tx) => tx.insert(signups).values(row('sg_NEW_A', a.live.tenantId, new Date(Date.now() + 864e5))));

    const [{ n }] = rowsOf<{ n: number }>(await control.execute(sql`select tg_purge_expired_raw(100) as n`)) as [{ n: number }];
    expect(n).toBe(2);

    const [oldA] = await withTenant(control, a.live.tenantId, (tx) => tx.select().from(signups).where(eq(signups.id, 'sg_OLD_A')));
    expect(oldA).toMatchObject({ emailEnc: null, ipEnc: null, uaEnc: null, score: 42 });
    expect(oldA!.signals).toEqual({ display: { device: { sdk_present: true } } });
    const [newA] = await withTenant(control, a.live.tenantId, (tx) => tx.select().from(signups).where(eq(signups.id, 'sg_NEW_A')));
    expect(newA!.emailEnc).not.toBeNull();

    // Idempotent: nothing left to purge.
    const [{ n: again }] = rowsOf<{ n: number }>(await control.execute(sql`select tg_purge_expired_raw(100) as n`)) as [{ n: number }];
    expect(again).toBe(0);
  });
});
