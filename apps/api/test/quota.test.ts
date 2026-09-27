import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { usageDaily, withTenant } from '@trialguard/db';
import { quotaKey } from '../src/evaluate/quota.ts';
import { CHROME_MAC, createHarness, type Harness } from './harness.ts';

// Free-tier cap (docs/11-pricing.md §11.2): over 2,000 a month → allow, score null, never a 4xx.
let h: Harness;
beforeAll(async () => {
  h = await createHarness({ plan: 'free' });
});
afterAll(async () => h.close());

const DEVICE = '8a1d4c2b-0e3f-4a6b-8c7d-9e0f1a2b3c4d';

async function evaluate(key: string, body: Record<string, unknown>) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/signups/evaluate',
    headers: { authorization: `Bearer ${key}` },
    payload: { ip: '11.4.4.4', user_agent: CHROME_MAC, ...body },
  });
  return { status: res.statusCode, warning: res.headers['trialguard-warning'], body: res.json() };
}

const used = async (tenantId: string) => Number((await h.kv.get(quotaKey(tenantId, new Date(h.clock.now)))) ?? 0);

describe('Free-plan monthly cap', () => {
  it('counts stored evaluations, not dry runs, and scores normally under the cap', async () => {
    const { tenantId, secretKey } = h.org.live;
    const first = await evaluate(secretKey, { email: 'ann@gmail.com' });
    const dry = await evaluate(secretKey, { email: 'ann2@gmail.com', dry_run: true });
    expect(first.status).toBe(200);
    expect(first.body.score).toEqual(expect.any(Number));
    expect(first.body).not.toHaveProperty('quota_exceeded');
    expect(first.warning).toBeUndefined();
    expect(dry.body.score).toEqual(expect.any(Number));
    expect(await used(tenantId)).toBe(1);
    // The billing record of the same usage, per UTC day (reported to Stripe by the worker).
    const rows = await withTenant(h.db, tenantId, (tx) => tx.select().from(usageDaily));
    expect(rows).toEqual([{ tenantId, day: '2026-09-23', evaluations: 1, reportedAt: null }]);
  });

  it('over the cap: 200, allow, score null, warning header, nothing stored', async () => {
    const { tenantId, secretKey } = h.org.live;
    await h.kv.set(quotaKey(tenantId, new Date(h.clock.now)), '2000', 3600);

    const res = await evaluate(secretKey, { email: 'x9f2@tempmail.io', device_id_cookie: DEVICE });
    expect(res.status).toBe(200);
    expect(res.warning).toBe('quota_exceeded');
    expect(res.body).toMatchObject({
      signup_id: null,
      score: null,
      action: 'allow',
      recommended_action: 'allow',
      reasons: [],
      linked_signups: [],
      quota_exceeded: true,
      device_id: DEVICE,
    });
    expect(res.body.ruleset_version).toEqual(expect.any(String));
    expect(await used(tenantId)).toBe(2000);
    const dry = await evaluate(secretKey, { email: 'ann3@gmail.com', dry_run: true });
    expect(dry.body).toMatchObject({ score: null, quota_exceeded: true });
  });

  it('still validates input over the cap', async () => {
    const res = await evaluate(h.org.live.secretKey, { email: 'not-an-email' });
    expect(res.status).toBe(400);
  });

  it('test and live tenants are capped separately', async () => {
    const res = await evaluate(h.org.test.secretKey, { email: 'bea@gmail.com' });
    expect(res.body.score).toEqual(expect.any(Number));
    expect(res.warning).toBeUndefined();
  });

  it('resets with the calendar month (UTC)', async () => {
    h.clock.now = Date.parse('2026-10-01T00:00:01Z');
    const res = await evaluate(h.org.live.secretKey, { email: 'cat@gmail.com' });
    expect(res.body.score).toEqual(expect.any(Number));
    expect(await used(h.org.live.tenantId)).toBe(1);
  });

  it('paid plans are never capped', async () => {
    const { tenantId, secretKey } = h.other.live; // Growth
    await h.kv.set(quotaKey(tenantId, new Date(h.clock.now)), '999999', 3600);
    const res = await evaluate(secretKey, { email: 'dan@gmail.com' });
    expect(res.body.score).toEqual(expect.any(Number));
    expect(res.warning).toBeUndefined();
  });
});
