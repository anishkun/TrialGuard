import { eq, sql } from 'drizzle-orm';
import Stripe from 'stripe';
import { PLAN_FEATURES, rowsOf, type Plan } from '@trialguard/core';
import { billingCustomers, withTenant, type Db } from '@trialguard/db';
import { UserError } from './mutations';

/**
 * Stripe Billing (docs/15-architecture.md §15.9), framework-free like mutations.ts. Checkout for
 * Free → paid, the Customer Portal for cards, invoices and cancellation, and webhooks that set the
 * organisation's plan. Each paid plan is two prices on one subscription: the flat monthly fee and a
 * metered overage price on the evaluations meter, whose tiers carry the plan's included allowance.
 * Scale is sold by contract, so it is not offered here.
 */

export type PaidPlan = 'starter' | 'growth';
export const SELF_SERVE_PLANS: PaidPlan[] = ['starter', 'growth'];

export interface BillingConfig {
  secretKey: string;
  webhookSecret: string;
  prices: Record<PaidPlan, { base: string; usage: string }>;
}

/** All or nothing: a deployment without Stripe (self-hosted, design partners) shows no upgrade flow. */
export function billingConfig(env: Record<string, string | undefined> = process.env): BillingConfig | null {
  const keys = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_STARTER', 'STRIPE_PRICE_STARTER_USAGE', 'STRIPE_PRICE_GROWTH', 'STRIPE_PRICE_GROWTH_USAGE'];
  if (keys.some((k) => !env[k])) return null;
  return {
    secretKey: env.STRIPE_SECRET_KEY!,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET!,
    prices: {
      starter: { base: env.STRIPE_PRICE_STARTER!, usage: env.STRIPE_PRICE_STARTER_USAGE! },
      growth: { base: env.STRIPE_PRICE_GROWTH!, usage: env.STRIPE_PRICE_GROWTH_USAGE! },
    },
  };
}

/** The slice of the Stripe client used here, so tests can pass a fake. */
export interface StripeApi {
  customers: { create(p: Stripe.CustomerCreateParams): Promise<{ id: string }> };
  checkout: { sessions: { create(p: Stripe.Checkout.SessionCreateParams): Promise<{ url: string | null }> } };
  billingPortal: { sessions: { create(p: Stripe.BillingPortal.SessionCreateParams): Promise<{ url: string }> } };
  subscriptions: {
    retrieve(id: string): Promise<Stripe.Subscription>;
    update(id: string, p: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription>;
  };
}

type BillingRow = typeof billingCustomers.$inferSelect;

async function billingRow(db: Db, orgId: string): Promise<BillingRow | undefined> {
  return (await db.select().from(billingCustomers).where(eq(billingCustomers.orgId, orgId)))[0];
}

/** Statuses in which the customer keeps the paid plan. `past_due` keeps it while Stripe retries the card. */
const PAYING = new Set<Stripe.Subscription.Status>(['active', 'trialing', 'past_due']);

export function planForSubscription(sub: Pick<Stripe.Subscription, 'status' | 'items'>, cfg: BillingConfig): Plan | null {
  if (!PAYING.has(sub.status)) return 'free';
  const prices = new Set(sub.items.data.map((i) => i.price.id));
  const plan = SELF_SERVE_PLANS.find((p) => prices.has(cfg.prices[p].base));
  return plan ?? null;
}

// --- Checkout and portal (server actions) --------------------------------------------------------

export async function startCheckout(
  db: Db,
  stripe: StripeApi,
  cfg: BillingConfig,
  input: { orgId: string; orgName: string; email: string; currentPlan: Plan; plan: string; baseUrl: string },
): Promise<string> {
  if (!SELF_SERVE_PLANS.includes(input.plan as PaidPlan)) throw new UserError('Choose Starter or Growth');
  const plan = input.plan as PaidPlan;
  const existing = await billingRow(db, input.orgId);
  if (existing?.stripeSubscriptionId && existing.subscriptionStatus && PAYING.has(existing.subscriptionStatus as Stripe.Subscription.Status)) {
    throw new UserError('You already have a subscription. Change plan below or manage it in the billing portal.');
  }
  let customerId = existing?.stripeCustomerId;
  if (!customerId) {
    customerId = (await stripe.customers.create({ email: input.email, name: input.orgName, metadata: { org_id: input.orgId } })).id;
    await db.insert(billingCustomers).values({ orgId: input.orgId, stripeCustomerId: customerId });
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    client_reference_id: input.orgId,
    line_items: [{ price: cfg.prices[plan].base, quantity: 1 }, { price: cfg.prices[plan].usage }],
    subscription_data: { metadata: { org_id: input.orgId } },
    success_url: `${input.baseUrl}/settings/billing?checkout=success`,
    cancel_url: `${input.baseUrl}/settings/billing`,
  });
  if (!session.url) throw new Error('Stripe returned a checkout session without a URL');
  return session.url;
}

export async function openPortal(db: Db, stripe: StripeApi, orgId: string, returnUrl: string): Promise<string> {
  const row = await billingRow(db, orgId);
  if (!row) throw new UserError('There is no billing account for this organisation yet');
  return (await stripe.billingPortal.sessions.create({ customer: row.stripeCustomerId, return_url: returnUrl })).url;
}

/**
 * Starter → Growth, effective immediately with a prorated charge (pricing §11.4). Both prices are
 * swapped in one update. Downgrades are not offered yet: they must wait for the period end, which
 * needs a subscription schedule; for now customers cancel in the portal or write to support.
 */
export async function upgradeSubscription(db: Db, stripe: StripeApi, cfg: BillingConfig, orgId: string, plan: string): Promise<void> {
  if (plan !== 'growth') throw new UserError('Only upgrades to Growth can be made here');
  const row = await billingRow(db, orgId);
  if (!row?.stripeSubscriptionId) throw new UserError('There is no subscription to upgrade');
  const sub = await stripe.subscriptions.retrieve(row.stripeSubscriptionId);
  if (planForSubscription(sub, cfg) !== 'starter') throw new UserError('Only a Starter subscription can be upgraded here');
  const item = (price: string) => sub.items.data.find((i) => i.price.id === price);
  const base = item(cfg.prices.starter.base);
  const usage = item(cfg.prices.starter.usage);
  if (!base || !usage) throw new Error(`subscription ${sub.id} does not have the expected Starter prices`);
  const updated = await stripe.subscriptions.update(sub.id, {
    items: [
      { id: base.id, price: cfg.prices.growth.base },
      { id: usage.id, price: cfg.prices.growth.usage },
    ],
    proration_behavior: 'always_invoice',
  });
  // The webhook will say the same; applying it now means the page reloads on the new plan.
  await applySubscription(db, cfg, orgId, updated);
}

// --- Webhooks ------------------------------------------------------------------------------------

/** Verify the `Stripe-Signature` header and parse the event. Throws on a bad or stale signature. */
export function verifyWebhook(rawBody: string, signature: string | null, cfg: BillingConfig, toleranceSeconds = 300): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature ?? '', cfg.webhookSecret, toleranceSeconds);
}

const SUBSCRIPTION_EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

export type WebhookOutcome = { applied: Plan; orgId: string } | { ignored: string };

/**
 * Apply a verified Stripe event. Events can arrive late, twice or out of order, so the
 * subscription is re-read from Stripe and its *current* state applied: replaying any event is
 * harmless. An event for a subscription the organisation has since replaced is ignored.
 */
export async function handleStripeEvent(db: Db, stripe: StripeApi, cfg: BillingConfig, event: Stripe.Event): Promise<WebhookOutcome> {
  if (!SUBSCRIPTION_EVENTS.has(event.type)) return { ignored: `event ${event.type}` };
  const object = event.data.object as Stripe.Checkout.Session | Stripe.Subscription;
  const subId = object.object === 'checkout.session' ? idOf(object.subscription) : object.id;
  if (!subId) return { ignored: 'no subscription' };

  const sub = await stripe.subscriptions.retrieve(subId);
  const customerId = idOf(sub.customer)!;
  const orgId = sub.metadata.org_id ?? (await db.select().from(billingCustomers).where(eq(billingCustomers.stripeCustomerId, customerId)))[0]?.orgId;
  if (!orgId) return { ignored: `no organisation for customer ${customerId}` };

  const row = await billingRow(db, orgId);
  if (row?.stripeSubscriptionId && row.stripeSubscriptionId !== sub.id && !PAYING.has(sub.status)) {
    return { ignored: `superseded subscription ${sub.id}` };
  }
  const plan = await applySubscription(db, cfg, orgId, sub);
  return plan ? { applied: plan, orgId } : { ignored: `subscription ${sub.id} has no TrialGuard plan price` };
}

async function applySubscription(db: Db, cfg: BillingConfig, orgId: string, sub: Stripe.Subscription): Promise<Plan | null> {
  const plan = planForSubscription(sub, cfg);
  if (!plan) return null; // not ours to interpret: never downgrade on an unrecognised price
  const values = {
    stripeCustomerId: idOf(sub.customer)!,
    stripeSubscriptionId: sub.id,
    subscriptionStatus: sub.status,
    subscribedAt: new Date(sub.start_date * 1000),
    updatedAt: new Date(),
  };
  await db.transaction(async (tx) => {
    await tx.insert(billingCustomers).values({ orgId, ...values }).onConflictDoUpdate({ target: billingCustomers.orgId, set: values });
    await tx.execute(sql`select tg_set_org_plan(${orgId}, ${plan})`);
  });
  return plan;
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === 'string' ? v : (v?.id ?? null));

// --- Settings screen -------------------------------------------------------------------------------

export interface BillingSummary {
  plan: Plan;
  /** Live evaluations stored this UTC calendar month. */
  usedThisMonth: number;
  /** Free: the hard cap. Paid: the allowance before overage. Scale: by contract. */
  included: number | null;
  hasCustomer: boolean;
  subscriptionStatus: string | null;
}

export const INCLUDED: Record<Plan, number | null> = { free: 2000, starter: 10_000, growth: 50_000, scale: null };

export async function billingSummary(db: Db, orgId: string, plan: Plan, liveTenantId: string): Promise<BillingSummary> {
  const row = await billingRow(db, orgId);
  const [usage] = rowsOf<{ n: number | string | null }>(
    await withTenant(db, liveTenantId, (tx) =>
      tx.execute(sql`select sum(evaluations) as n from usage_daily where day >= date_trunc('month', now() at time zone 'utc')::date`),
    ),
  );
  return {
    plan,
    usedThisMonth: Number(usage?.n ?? 0),
    included: PLAN_FEATURES[plan].evaluationCap ?? INCLUDED[plan],
    hasCustomer: !!row,
    subscriptionStatus: row?.subscriptionStatus ?? null,
  };
}
