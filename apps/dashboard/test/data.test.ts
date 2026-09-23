import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Tenancy, rowsOf, type TenantContext } from '@trialguard/core';
import { encryptField, LocalKeyProvider } from '@trialguard/crypto';
import { authUsers, signups, withTenant, type Db } from '@trialguard/db';
import { createPgliteDb } from '@trialguard/db/pglite';
import { getOverview, getScoreHistogram, getSignup, listSignups, maskEmail } from '../lib/queries.ts';
import {
  createOrganisation,
  deleteUserData,
  listKeys,
  rollSecretKey,
  rotateTokenSecret,
  setOutcome,
  tokenSecretRotatedAt,
  updateSettings,
  UserError,
} from '../lib/mutations.ts';
import { hashIdentifier, normaliseEmail } from '@trialguard/linkage';
import { signupIdentifiers } from '@trialguard/db';

let db: Db;
let close: () => Promise<void>;
const kms = new LocalKeyProvider(randomBytes(32));
let tenancy: Tenancy;
let tenant: TenantContext;
let otherTenant: TenantContext;
let orgKeys: Awaited<ReturnType<typeof createOrganisation>>;

async function seed(t: TenantContext, id: string, email: string, score: number, rec: 'allow' | 'verify' | 'restrict', opts: { daysAgo?: number; status?: string; reasons?: object[] } = {}) {
  const created = new Date(Date.now() - (opts.daysAgo ?? 0) * 864e5);
  await withTenant(db, t.id, async (tx) => {
    await tx.insert(signups).values({
      id,
      tenantId: t.id,
      status: (opts.status ?? 'trial_active') as 'trial_active',
      trialEndsAt: new Date(created.getTime() + 14 * 864e5),
      score,
      action: 'allow',
      recommendedAction: rec,
      shadowMode: true,
      reasons: opts.reasons ?? [{ code: 'EMAIL_FREE_PROVIDER', category: 'EMAIL', points: 5, message: 'Email is on a free consumer provider' }],
      linkedSignups: [],
      signals: { display: { email: { domain_class: 'free' } }, categories: { EMAIL: 5 }, gate_applied: false, thresholds: { verify: 50, restrict: 80 } },
      rulesetVersion: '2026-09-23.1',
      emailEnc: encryptField(email, t.dek, `${id}:email`),
      rawPurgeAt: new Date(Date.now() + 90 * 864e5),
      createdAt: created,
    });
    const n = normaliseEmail(email)!;
    await tx.insert(signupIdentifiers).values({ tenantId: t.id, kind: 'email_normalized', hash: hashIdentifier(t.salt, 'email_normalized', n.normalized), signupId: id });
  });
}

beforeAll(async () => {
  ({ db, close } = await createPgliteDb(undefined, 'tg_control'));
  await db.insert(authUsers).values({ id: 'usr_ann', name: 'Ann', email: 'ann@acme.test' });
  orgKeys = await createOrganisation(db, kms, 'usr_ann', 'Acme');
  const other = await createOrganisation(db, kms, 'usr_ann', 'Other');
  tenancy = new Tenancy(db, kms, 0);
  tenant = await tenancy.context(orgKeys.test.tenantId);
  otherTenant = await tenancy.context(other.test.tenantId);

  await seed(tenant, 'sg_A', 'alice+trial2@gmail.com', 92, 'restrict', {
    reasons: [
      { code: 'LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL', category: 'LINKAGE', points: 50, message: 'Normalised email matches a prior trial' },
      { code: 'EMAIL_PLUS_ALIAS', category: 'EMAIL', points: 10, message: 'Email uses plus-addressing' },
    ],
  });
  await seed(tenant, 'sg_B', 'bob@tempmail.io', 60, 'verify', {
    reasons: [{ code: 'EMAIL_DISPOSABLE', category: 'EMAIL', points: 40, message: 'Email domain is a disposable / temporary-mail provider' }],
  });
  await seed(tenant, 'sg_C', 'carol@acme-corp.com', 0, 'allow', { daysAgo: 3 });
  await seed(tenant, 'sg_OLD', 'old@gmail.com', 85, 'restrict', { daysAgo: 45 });
  await seed(otherTenant, 'sg_OTHER', 'alice@gmail.com', 99, 'restrict');
});
afterAll(async () => close());

describe('organisation', () => {
  it('creates live + test tenants, membership and keys for the signed-in user', async () => {
    const rows = rowsOf<{ tenant_id: string }>(await db.execute(sql`select * from tg_tenants_for_user('usr_ann')`));
    expect(rows.map((r) => r.tenant_id)).toEqual(expect.arrayContaining([orgKeys.live.tenantId, orgKeys.test.tenantId]));
    expect(orgKeys.test.secretKey).toMatch(/^tg_sk_test_/);
  });

  it('rejects a blank name with a message the form can show', async () => {
    await expect(createOrganisation(db, kms, 'usr_ann', ' ')).rejects.toBeInstanceOf(UserError);
  });
});

describe('overview', () => {
  it('counts what would have been caught, per day, with top reasons', async () => {
    const o = await getOverview(db, tenant, 30);
    expect(o).toMatchObject({ total: 3, verify: 1, restrict: 1, hasAnySignup: true });
    expect(o.perDay).toHaveLength(30);
    expect(o.perDay.at(-1)).toMatchObject({ restrict: 1, verify: 1 });
    expect(o.topReasons.map((r) => r.code)).toEqual(expect.arrayContaining(['LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL', 'EMAIL_DISPOSABLE']));
    expect(o.accuracy.labelled).toBe(0);
  });

  it('never includes another tenant', async () => {
    expect((await getOverview(db, otherTenant, 30)).total).toBe(1);
  });

  it('builds a score histogram for the threshold preview', async () => {
    const h = await getScoreHistogram(db, tenant, 30);
    expect(h).toHaveLength(101);
    expect([h[92], h[60], h[0], h[85]]).toEqual([1, 1, 1, 0]); // sg_OLD is outside 30 days
  });
});

describe('signups list', () => {
  it('masks emails and shows the top reason', async () => {
    const { rows: list, total } = await listSignups(db, tenant, {});
    expect(total).toBe(3);
    expect(list.find((r) => r.id === 'sg_A')).toMatchObject({ email: 'al***@gmail.com', topReason: { code: 'LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL' } });
    expect(list.every((r) => !r.email?.includes('alice+'))).toBe(true);
  });

  it('filters by action, score, window and finds an email by its normalised hash', async () => {
    expect((await listSignups(db, tenant, { action: 'verify' })).rows.map((r) => r.id)).toEqual(['sg_B']);
    expect((await listSignups(db, tenant, { minScore: 80 })).rows.map((r) => r.id)).toEqual(['sg_A']);
    expect((await listSignups(db, tenant, { days: 90 })).total).toBe(4);
    expect((await listSignups(db, tenant, { q: 'ALICE@googlemail.com' })).rows.map((r) => r.id)).toEqual(['sg_A']);
    expect((await listSignups(db, tenant, { q: 'sg_B' })).rows.map((r) => r.id)).toEqual(['sg_B']);
  });

  it('masking handles odd input', () => {
    expect(maskEmail('a@b.co')).toBe('a***@b.co');
    expect(maskEmail(null)).toBeNull();
  });
});

describe('detail and overrides', () => {
  it('shows the full email on the detail screen only', async () => {
    const d = await getSignup(db, tenant, 'sg_A');
    expect(d).toMatchObject({ email: 'alice+trial2@gmail.com', rawPurged: false, thresholds: { verify: 50, restrict: 80 } });
    expect(await getSignup(db, otherTenant, 'sg_A')).toBeNull();
  });

  it('mark legit records dashboard feedback and feeds the accuracy box', async () => {
    await setOutcome(db, tenant, 'sg_A', 'confirmed_legit');
    const d = await getSignup(db, tenant, 'sg_A');
    expect(d?.status).toBe('confirmed_legit');
    expect(d?.feedback).toMatchObject([{ outcome: 'confirmed_legit', source: 'dashboard' }]);
    const o = await getOverview(db, tenant, 30);
    expect(o.accuracy).toMatchObject({ labelled: 1, falsePositives: 1, precisionAtRestrict: 0 });
    await setOutcome(db, tenant, 'sg_B', 'confirmed_abuse');
    expect((await getOverview(db, tenant, 30)).accuracy).toMatchObject({ labelled: 2, recallAtVerify: 1 });
  });

  it('delete user data by any alias of the email removes every matching signup', async () => {
    await seed(tenant, 'sg_D1', 'dave@gmail.com', 10, 'allow');
    await seed(tenant, 'sg_D2', 'd.a.v.e+x@gmail.com', 10, 'allow');
    expect(await deleteUserData(db, tenant, 'DAVE@googlemail.com')).toBe(2);
    expect(await deleteUserData(db, tenant, 'nobody@gmail.com')).toBe(0);
    await expect(deleteUserData(db, tenant, '')).rejects.toBeInstanceOf(UserError);
  });
});

describe('settings and keys', () => {
  it('saves settings with the same validation and plan gates as the API', async () => {
    const s = await updateSettings(db, tenant, { thresholds: { verify: 40, restrict: 75 }, per_trial_cost: 35, sdk_absent_neutral: true });
    expect(s).toMatchObject({ thresholds: { verify: 40, restrict: 75 }, per_trial_cost: 35, sdk_absent_neutral: true, shadow_mode: true });
    await expect(updateSettings(db, tenant, { thresholds: { verify: 90, restrict: 80 } })).rejects.toBeInstanceOf(UserError);
    expect((await tenancy.context(tenant.id)).settings.per_trial_cost).toBe(35);
  });

  it('rolling the secret key keeps the old one alive for 24 hours', async () => {
    const newKey = await rollSecretKey(db, tenant);
    expect(newKey).toMatch(/^tg_sk_test_/);
    expect(await tenancy.resolveKey(newKey)).not.toBeNull();
    expect(await tenancy.resolveKey(orgKeys.test.secretKey)).not.toBeNull(); // grace period
    const keys = await listKeys(db, tenant.id);
    const secrets = keys.filter((k) => k.kind === 'secret');
    expect(secrets).toHaveLength(2);
    expect(secrets.filter((k) => k.revokesAt)).toHaveLength(1);
    expect(keys.find((k) => k.kind === 'publishable')?.display).toBe(orgKeys.test.publishableKey);
  });

  it('rotating the token secret changes it and records when', async () => {
    const before = tenant.tokenSecret;
    await rotateTokenSecret(db, kms, tenant);
    const after = (await tenancy.context(tenant.id)).tokenSecret;
    expect(after.equals(before)).toBe(false);
    expect(await tokenSecretRotatedAt(db, tenant.id)).toBeInstanceOf(Date);
  });
});
