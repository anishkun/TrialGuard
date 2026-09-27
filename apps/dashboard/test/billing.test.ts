import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import Stripe from 'stripe';
import { provisionOrganisation, type ProvisionedOrganisation } from '@trialguard/core';
import { LocalKeyProvider } from '@trialguard/crypto';
import { billingCustomers, tenants, usageDaily, withTenant, type Db } from '@trialguard/db';
import { createPgliteDb } from '@trialguard/db/pglite';
import {
  billingConfig,
  billingSummary,
  handleStripeEvent,
  openPortal,
  startCheckout,
  upgradeSubscription,
  verifyWebhook,
  type BillingConfig,
  type StripeApi,
} from '../lib/billing.ts';
import { UserError } from '../lib/mutations.ts';

const cfg: BillingConfig = {
  secretKey: 'sk_test_x',
  webhookSecret: 'whsec_test',
  prices: { starter: { base: 'price_st', usage: 'price_st_u' }, growth: { base: 'price_gr', usage: 'price_gr_u' } },
};

/** An in-memory Stripe: enough of customers, checkout, portal and subscriptions for these flows. */
class FakeStripe implements StripeApi {
  subs = new Map<string, Stripe.Subscription>();
  checkouts: Stripe.Checkout.SessionCreateParams[] = [];
  static n = 0;
  /** The customer the last checkout created. */
  customer = '';
  customers = { create: async () => ({ id: (this.customer = `cus_${++FakeStripe.n}`) }) };
  checkout = {
    sessions: {
      create: async (p: Stripe.Checkout.SessionCreateParams) => (this.checkouts.push(p), { url: `https://checkout.stripe.test/${this.checkouts.length}` }),
    },
  };
  billingPortal = { sessions: { create: async (p: Stripe.BillingPortal.SessionCreateParams) => ({ url: `https://portal.stripe.test/${p.customer}` }) } };
  subscriptions = {
    retrieve: async (id: string) => {
      const s = this.subs.get(id);
      if (!s) throw new Error(`no such subscription ${id}`);
      return structuredClone(s);
    },
    update: async (id: string, p: Stripe.SubscriptionUpdateParams) => {
      const s = this.subs.get(id)!;
      for (const change of p.items ?? []) {
        const item = s.items.data.find((i) => i.id === change.id)!;
        item.price = { id: change.price! } as Stripe.Price;
      }
      return structuredClone(s);
    },
  };

  subscribe(id: string, customer: string, prices: string[], opts: { status?: Stripe.Subscription.Status; orgId?: string } = {}) {
    this.subs.set(id, {
      id,
      object: 'subscription',
      customer,
      status: opts.status ?? 'active',
      start_date: Math.floor(Date.parse('2026-09-20T12:00:00Z') / 1000),
      metadata: opts.orgId ? { org_id: opts.orgId } : {},
      items: { object: 'list', data: prices.map((p, i) => ({ id: `si_${id}_${i}`, price: { id: p } })) },
    } as unknown as Stripe.Subscription);
  }
}

const event = (type: string, object: object): Stripe.Event => ({ id: `evt_${type}`, object: 'event', type, data: { object } }) as unknown as Stripe.Event;

let db: Db;
let close: () => Promise<void>;
const kms = new LocalKeyProvider(randomBytes(32));
let org: ProvisionedOrganisation;
let stripe: FakeStripe;

const plans = async (o: ProvisionedOrganisation) =>
  Promise.all(
    [o.live.tenantId, o.test.tenantId].map(async (id) => (await withTenant(db, id, (tx) => tx.select({ plan: tenants.plan }).from(tenants)))[0]!.plan),
  );
const billingRow = async (orgId: string) => (await db.select().from(billingCustomers).where(eq(billingCustomers.orgId, orgId)))[0];
const checkout = (plan: string, o = org) =>
  startCheckout(db, stripe, cfg, { orgId: o.orgId, orgName: 'Acme', email: 'ann@acme.test', currentPlan: 'free', plan, baseUrl: 'https://app.test' });

beforeAll(async () => {
  ({ db, close } = await createPgliteDb(undefined, 'tg_control'));
});
afterAll(async () => close());
beforeEach(async () => {
  stripe = new FakeStripe();
  org = await provisionOrganisation(db, kms, { name: 'Acme', plan: 'free' });
});

describe('configuration', () => {
  it('is all or nothing', () => {
    const env = {
      STRIPE_SECRET_KEY: 'sk',
      STRIPE_WEBHOOK_SECRET: 'wh',
      STRIPE_PRICE_STARTER: 'a',
      STRIPE_PRICE_STARTER_USAGE: 'b',
      STRIPE_PRICE_GROWTH: 'c',
      STRIPE_PRICE_GROWTH_USAGE: 'd',
    };
    expect(billingConfig(env)?.prices.growth).toEqual({ base: 'c', usage: 'd' });
    expect(billingConfig({ ...env, STRIPE_PRICE_GROWTH_USAGE: undefined })).toBeNull();
    expect(billingConfig({})).toBeNull();
  });
});

describe('checkout and portal', () => {
  it('creates the Stripe customer once and subscribes to the flat and the metered price', async () => {
    expect(await checkout('starter')).toBe('https://checkout.stripe.test/1');
    await checkout('growth');
    const [first, second] = stripe.checkouts;
    expect(first).toMatchObject({
      mode: 'subscription',
      customer: stripe.customer,
      client_reference_id: org.orgId,
      line_items: [{ price: 'price_st', quantity: 1 }, { price: 'price_st_u' }],
      subscription_data: { metadata: { org_id: org.orgId } },
      success_url: 'https://app.test/settings/billing?checkout=success',
    });
    expect(second!.customer).toBe(stripe.customer);
    expect((await billingRow(org.orgId))?.stripeCustomerId).toBe(stripe.customer);
    expect(await openPortal(db, stripe, org.orgId, 'https://app.test/settings/billing')).toBe(`https://portal.stripe.test/${stripe.customer}`);
  });

  it('offers only the self-serve plans, and not a second subscription', async () => {
    await expect(checkout('scale')).rejects.toThrow(UserError);
    await checkout('starter');
    stripe.subscribe('sub_1', stripe.customer, ['price_st', 'price_st_u'], { orgId: org.orgId });
    await handleStripeEvent(db, stripe, cfg, event('customer.subscription.created', { object: 'subscription', id: 'sub_1' }));
    await expect(checkout('growth')).rejects.toThrow(/already have a subscription/);
  });

  it('has no portal before there is a customer', async () => {
    await expect(openPortal(db, stripe, org.orgId, 'x')).rejects.toThrow(UserError);
  });
});

describe('webhooks', () => {
  it('verifies the Stripe signature and enforces timestamp tolerance', () => {
    const payload = JSON.stringify(event('customer.subscription.updated', { object: 'subscription', id: 'sub_1' }));
    const timestamp = Math.floor(Date.now() / 1000);
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: cfg.webhookSecret, timestamp });
    expect(verifyWebhook(payload, header, cfg, 300).type).toBe('customer.subscription.updated');

    const expiredTimestamp = timestamp - 301;
    const expiredHeader = Stripe.webhooks.generateTestHeaderString({ payload, secret: cfg.webhookSecret, timestamp: expiredTimestamp });
    expect(() => verifyWebhook(payload, expiredHeader, cfg, 300)).toThrow();

    expect(() => verifyWebhook(payload, header, { ...cfg, webhookSecret: 'whsec_other' }, 300)).toThrow();
    expect(() => verifyWebhook(payload, null, cfg, 300)).toThrow();
    expect(() => verifyWebhook('invalid json', header, cfg, 300)).toThrow();
  });

  it('a completed checkout sets the plan on both tenants and records the subscription', async () => {
    await checkout('growth');
    stripe.subscribe('sub_1', stripe.customer, ['price_gr', 'price_gr_u'], { orgId: org.orgId });
    const out = await handleStripeEvent(db, stripe, cfg, event('checkout.session.completed', { object: 'checkout.session', subscription: 'sub_1' }));
    expect(out).toEqual({ applied: 'growth', orgId: org.orgId });
    expect(await plans(org)).toEqual(['growth', 'growth']);
    expect(await billingRow(org.orgId)).toMatchObject({
      stripeSubscriptionId: 'sub_1',
      subscriptionStatus: 'active',
      subscribedAt: new Date('2026-09-20T12:00:00Z'),
    });
  });

  it('applies the current state, so a stale or repeated event cannot undo a newer one', async () => {
    await checkout('starter');
    stripe.subscribe('sub_1', stripe.customer, ['price_st', 'price_st_u'], { orgId: org.orgId, status: 'canceled' });
    await handleStripeEvent(db, stripe, cfg, event('customer.subscription.deleted', { object: 'subscription', id: 'sub_1' }));
    expect(await plans(org)).toEqual(['free', 'free']);

    // The customer subscribes again; then the old subscription's deletion is delivered late.
    stripe.subscribe('sub_2', stripe.customer, ['price_gr', 'price_gr_u'], { orgId: org.orgId });
    await handleStripeEvent(db, stripe, cfg, event('customer.subscription.created', { object: 'subscription', id: 'sub_2' }));
    const late = await handleStripeEvent(db, stripe, cfg, event('customer.subscription.deleted', { object: 'subscription', id: 'sub_1' }));
    expect(late).toEqual({ ignored: 'superseded subscription sub_1' });
    expect(await plans(org)).toEqual(['growth', 'growth']);
  });

  it('keeps the plan while a payment is retried, and finds the organisation by customer without metadata', async () => {
    await checkout('starter');
    stripe.subscribe('sub_1', stripe.customer, ['price_st', 'price_st_u'], { status: 'past_due' });
    expect(await handleStripeEvent(db, stripe, cfg, event('customer.subscription.updated', { object: 'subscription', id: 'sub_1' }))).toEqual({
      applied: 'starter',
      orgId: org.orgId,
    });
  });

  it('never changes the plan for a subscription it does not recognise, or for unrelated events', async () => {
    await checkout('starter');
    stripe.subscribe('sub_x', stripe.customer, ['price_something_else'], { orgId: org.orgId });
    expect(await handleStripeEvent(db, stripe, cfg, event('customer.subscription.created', { object: 'subscription', id: 'sub_x' }))).toMatchObject({
      ignored: expect.stringContaining('no TrialGuard plan'),
    });
    expect(await handleStripeEvent(db, stripe, cfg, event('invoice.paid', {}))).toEqual({ ignored: 'event invoice.paid' });
    stripe.subscribe('sub_y', 'cus_unknown', ['price_st']);
    expect(await handleStripeEvent(db, stripe, cfg, event('customer.subscription.created', { object: 'subscription', id: 'sub_y' }))).toMatchObject({
      ignored: expect.stringContaining('no organisation'),
    });
    expect(await plans(org)).toEqual(['free', 'free']);
  });
});

describe('upgrade', () => {
  it('swaps both Starter prices for Growth in one update and applies the plan', async () => {
    await checkout('starter');
    stripe.subscribe('sub_1', stripe.customer, ['price_st', 'price_st_u'], { orgId: org.orgId });
    await handleStripeEvent(db, stripe, cfg, event('customer.subscription.created', { object: 'subscription', id: 'sub_1' }));
    await upgradeSubscription(db, stripe, cfg, org.orgId, 'growth');
    expect(stripe.subs.get('sub_1')!.items.data.map((i) => i.price.id)).toEqual(['price_gr', 'price_gr_u']);
    expect(await plans(org)).toEqual(['growth', 'growth']);
    await expect(upgradeSubscription(db, stripe, cfg, org.orgId, 'growth')).rejects.toThrow(/Only a Starter/);
    await expect(upgradeSubscription(db, stripe, cfg, org.orgId, 'starter')).rejects.toThrow(UserError);
  });
});

describe('summary', () => {
  it("counts this month's live usage only", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 15)).toISOString().slice(0, 10);
    await withTenant(db, org.live.tenantId, (tx) =>
      tx.insert(usageDaily).values([
        { tenantId: org.live.tenantId, day: today, evaluations: 120 },
        { tenantId: org.live.tenantId, day: lastMonth, evaluations: 999 },
      ]),
    );
    await withTenant(db, org.test.tenantId, (tx) => tx.insert(usageDaily).values({ tenantId: org.test.tenantId, day: today, evaluations: 50 }));
    expect(await billingSummary(db, org.orgId, 'free', org.live.tenantId)).toEqual({
      plan: 'free',
      usedThisMonth: 120,
      included: 2000,
      hasCustomer: false,
      subscriptionStatus: null,
    });
    expect((await billingSummary(db, org.orgId, 'growth', org.live.tenantId)).included).toBe(50_000);
  });
});
