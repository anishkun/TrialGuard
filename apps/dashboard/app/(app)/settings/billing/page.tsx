import { CheckoutButton, PortalButton, UpgradeButton } from '@/components/billing-actions';
import { Notice, Section } from '@/components/ui';
import { billingConfig, billingSummary } from '@/lib/billing';
import { requireContext } from '@/lib/context';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Plan and billing' };

const PLAN_NAME = { free: 'Free', starter: 'Starter', growth: 'Growth', scale: 'Scale' } as const;

// docs/11-pricing.md §11.2. Prices are charged by Stripe; these lines only describe them.
const OFFERS = [
  { plan: 'starter', price: '$49 a month', lines: ['10,000 evaluations a month, then $0.006 each', 'Enforcement: verify and restrict', 'Allow-lists, 90-day raw data'] },
  { plan: 'growth', price: '$199 a month', lines: ['50,000 evaluations a month, then $0.005 each', 'Everything in Starter', 'CSV export, raw data up to 180 days'] },
] as const;

export default async function Billing({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const ctx = await requireContext();
  const configured = billingConfig() !== null;
  const summary = await billingSummary(getDb(), ctx.org.id, ctx.tenant.plan, ctx.tenantIds.live);
  const { checkout } = await searchParams;
  const n = new Intl.NumberFormat('en');

  return (
    <div className="grid max-w-3xl gap-10">
      {checkout === 'success' && (
        <Notice tone="ok">Thanks. Your plan changes as soon as Stripe confirms the payment, usually within a few seconds. Reload to see it.</Notice>
      )}
      {summary.subscriptionStatus === 'past_due' && (
        <Notice tone="warn">Your last payment failed. Stripe will retry it; update your card in the billing portal to keep your plan.</Notice>
      )}

      <Section title="Current plan">
        <p className="mb-2 text-lg font-semibold">{PLAN_NAME[summary.plan]}</p>
        <p className="text-sm text-ink-soft">
          {n.format(summary.usedThisMonth)} live evaluations this month (UTC)
          {summary.included !== null && <> of {n.format(summary.included)} {summary.plan === 'free' ? 'allowed' : 'included'}</>}.
        </p>
        {summary.plan === 'free' && (
          <p className="mt-2 max-w-prose text-sm text-ink-soft">
            Past the Free cap, signups are still allowed but not scored, until the month ends or you upgrade. Test keys have their own
            2,000.
          </p>
        )}
        {summary.plan !== 'free' && summary.plan !== 'scale' && summary.hasCustomer && (
          <p className="mt-2 max-w-prose text-sm text-ink-soft">Evaluations over the allowance are billed at the end of the month.</p>
        )}
      </Section>

      {!configured ? (
        <Section title="Change plan">
          <p className="max-w-prose text-sm text-ink-soft">Billing isn’t set up on this deployment. To change plan, write to us.</p>
        </Section>
      ) : summary.plan === 'free' ? (
        <Section title="Upgrade">
          <p className="mb-4 max-w-prose text-sm text-ink-soft">
            Upgrading turns on enforcement: the API can return verify and restrict. Payment is handled by Stripe.
          </p>
          <div className="grid gap-6 sm:grid-cols-2">
            {OFFERS.map((o) => (
              <div key={o.plan} className="grid content-start gap-3">
                <div>
                  <h3 className="font-semibold">{PLAN_NAME[o.plan]}</h3>
                  <p className="text-sm text-ink-soft">{o.price}</p>
                </div>
                <ul className="grid gap-1 text-sm">
                  {o.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
                <CheckoutButton plan={o.plan} label={`Choose ${PLAN_NAME[o.plan]}`} />
              </div>
            ))}
          </div>
        </Section>
      ) : summary.plan === 'starter' && summary.hasCustomer ? (
        <Section title="Change plan">
          <p className="mb-3 max-w-prose text-sm text-ink-soft">
            Growth includes 50,000 evaluations a month for $199. The upgrade takes effect now and the difference for the rest of this
            month is charged straight away. To move to a smaller plan, write to us.
          </p>
          <UpgradeButton />
        </Section>
      ) : (
        <Section title="Change plan">
          <p className="max-w-prose text-sm text-ink-soft">
            {summary.plan === 'scale' ? 'Scale is set by contract. Write to us to change it.' : 'To change plan, write to us.'}
          </p>
        </Section>
      )}

      {configured && summary.hasCustomer && (
        <Section title="Payment and invoices">
          <p className="mb-3 max-w-prose text-sm text-ink-soft">Update your card, download invoices or cancel in the Stripe billing portal.</p>
          <PortalButton />
        </Section>
      )}
    </div>
  );
}
